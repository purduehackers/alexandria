/** @fileoverview Apply message eligibility before ranking. Keep exact passage paths through selection and load source text only for selected IDs. */
import { space } from "../../embeddings/space.ts";
import type { Lead, Scope } from "./types.ts";

export const laneLimit = 300;

function array(ids: string[]) {
  return "{" + [...new Set(ids)].join(",") + "}";
}

/** All source branches use alias m so the same cutoff covers seeds and every context limit. */
export function eligibility(params: string[], scope?: Scope, lead: Lead = {}) {
  const bind = (value: string) => "$" + params.push(value);
  const terms: string[] = [];
  if (scope) {
    const channels = bind(array(scope.channels));
    const cutoff = bind(scope.cutoff);
    terms.push(
      `m.channel_id IN (SELECT unnest(${channels}::text::bigint[]))`,
      `m.sent_at <= ${cutoff}::timestamptz`,
      `(m.edited_at IS NULL OR m.edited_at <= ${cutoff}::timestamptz)`,
    );
  }
  if (lead.authorOf || lead.channelOf) {
    const allowed = eligibility(params, scope);
    if (lead.authorOf)
      terms.push(
        `m.author_id = (SELECT m.author_id FROM organizer.messages m WHERE m.id=${bind(lead.authorOf)}::bigint AND ${allowed})`,
      );
    if (lead.channelOf)
      terms.push(
        `m.channel_id = (SELECT m.channel_id FROM organizer.messages m WHERE m.id=${bind(lead.channelOf)}::bigint AND ${allowed})`,
      );
  }
  if (lead.channelName)
    terms.push(
      `m.channel_id IN (SELECT id FROM organizer.channels WHERE strpos(lower(name), lower(${bind(lead.channelName)}))>0)`,
    );
  if (lead.authorName) {
    const name = bind(lead.authorName);
    terms.push(
      `(strpos(lower(m.username),lower(${name}))>0 OR strpos(lower(m.display_name),lower(${name}))>0)`,
    );
  }
  if (lead.channel) terms.push(`m.channel_id = ${bind(lead.channel)}::bigint`);
  if (lead.author) terms.push(`m.author_id = ${bind(lead.author)}::bigint`);
  if (lead.mentions) terms.push(`m.mentions @> ARRAY[${bind(lead.mentions)}::bigint]`);
  if (lead.since) terms.push(`m.sent_at >= ${bind(lead.since + "T00:00:00Z")}::timestamptz`);
  if (lead.until) terms.push(`m.sent_at < ${bind(lead.until + "T00:00:00Z")}::timestamptz`);
  return terms.length ? "(" + terms.join(" AND ") + ")" : "TRUE";
}

function chronology(lead: Lead) {
  return lead.sort === "old" ? "m.sent_at, m.id" : "m.sent_at DESC, m.id DESC";
}

/** Keep one winning passage per message, even when many fields match both TIN plans. */
export function lexical(lane: "body" | "field", plans: string[], lead: Lead, scope?: Scope) {
  const params: string[] = [];
  const where = eligibility(params, scope, lead);
  const field = lane === "field";
  const table = field ? "p" : "m";
  const columns = field ? "p.kind, p.field_path AS path" : "'body' AS kind, '' AS path";
  const join = field ? "JOIN organizer.passages p ON p.message_id = m.id" : "";
  const kind = field && lead.kind ? " AND p.kind = $" + params.push(lead.kind) : "";
  const order =
    lead.sort === "old" || lead.sort === "new"
      ? chronology(lead)
      : "priority, score DESC, m.id DESC";
  const searches = plans.map(
    (query, priority) => `
    SELECT m.id, m.sent_at, ${columns}, ${priority} AS priority, tin.score(${table}.ctid) AS score
    FROM organizer.messages m ${join}
    WHERE ${table}.body ==> $${params.push(query)} AND ${where}${kind}`,
  );
  const sql = `
    WITH hits AS (${searches.join(" UNION ALL ")}), best AS (
      SELECT DISTINCT ON (id) * FROM hits ORDER BY id, priority, score DESC, kind, path
    )
    SELECT m.id::text AS id, kind, path FROM best m ORDER BY ${order} LIMIT ${laneLimit}`;
  return { sql, params };
}

/** Match fragments within one original field. Bind percent signs, underscores and punctuation as plain text. */
export function literal(lane: "body" | "field", lead: Lead, scope?: Scope) {
  const params: string[] = [];
  const where = eligibility(params, scope, lead);
  const field = lane === "field";
  const columns = field ? "p.kind, p.field_path AS path" : "'body' AS kind, '' AS path";
  const table = field ? "p" : "m";
  const join = field ? "JOIN organizer.passages p ON p.message_id=m.id" : "";
  const kind = field && lead.kind ? " AND p.kind = $" + params.push(lead.kind) : "";
  const test = (value: string) =>
    "strpos(lower(" + table + ".body), lower($" + params.push(value) + "))>0";
  const terms = (lead.all ?? []).map(test);
  if (lead.any?.length) terms.push("(" + lead.any.map(test).join(" OR ") + ")");
  const order = chronology(lead);
  const sql = `
    WITH hits AS (
      SELECT DISTINCT ON(m.sent_at,m.id) m.id, m.sent_at, ${columns} FROM organizer.messages m ${join}
      WHERE ${where}${kind} AND ${terms.join(" AND ") || "FALSE"}
      ORDER BY ${order}, kind, path LIMIT ${laneLimit}
    ) SELECT m.id::text AS id,kind,path FROM hits m ORDER BY ${order}`;
  return { sql, params };
}

/** Date and identity filters alone must not silently add terms from the original question. */
export function filtered(lead: Lead, scope?: Scope) {
  const params: string[] = [];
  const where = eligibility(params, scope, lead);
  const passage = lead.kind !== "body" ? lead.kind : undefined;
  const join = passage
    ? `
    JOIN (
      SELECT message_id, kind, min(field_path) AS path FROM organizer.passages
      WHERE kind = $${params.push(passage)} GROUP BY message_id, kind
    ) p ON p.message_id = m.id`
    : "";
  const body = lead.kind === "body" ? " AND m.body !~ '^[[:space:]]*$'" : "";
  const columns = passage ? ", p.kind, p.path" : lead.kind ? ", 'body' AS kind, '' AS path" : "";
  const sql = `
    SELECT m.id::text AS id${columns} FROM organizer.messages m ${join}
    WHERE ${where}${body} ORDER BY ${chronology(lead)} LIMIT ${laneLimit}`;
  return { sql, params };
}

/** Limit exact distances by hash. A narrow scope can require a second prefix that excludes ineligible hashes. */
export function dense(vector: string, scope?: Scope, prefix: "global" | "eligible" = "global") {
  const params = [vector, space];
  const where = eligibility(params, scope);
  const eligible =
    prefix === "eligible"
      ? `
    eligible AS MATERIALIZED (
      SELECT d.* FROM alexandria.documents d JOIN organizer.messages m ON m.id = d.message_id
      WHERE ${where}
    ),`
      : "";
  const restriction = eligible ? "AND input_hash IN (SELECT input_hash FROM eligible)" : "";
  const source = eligible ? "eligible" : "alexandria.documents";
  const sql = `
    WITH ${eligible} nearest AS MATERIALIZED (
      SELECT input_hash, embedding <=> $1::text::vector AS distance
      FROM alexandria.embeddings WHERE space = $2 ${restriction}
      ORDER BY distance, input_hash LIMIT ${laneLimit * 8}
    ), best AS (
      SELECT DISTINCT ON (d.message_id) d.message_id, d.kind, d.field_path, n.distance, n.input_hash
      FROM nearest n JOIN ${source} d USING (input_hash)
      ORDER BY d.message_id, n.distance, n.input_hash, d.kind, d.field_path
    )
    SELECT message_id::text AS id, kind, field_path AS path FROM best
    JOIN organizer.messages m ON m.id = best.message_id
    WHERE ${where}
    ORDER BY distance, input_hash, message_id DESC LIMIT ${laneLimit}`;
  return { sql, params };
}

/** Read complete fields from their original source in the caller's order. */
export function records(ids: string[], scope?: Scope) {
  const params = [array(ids)];
  const sql = `
    SELECT m.id::text AS id, m.channel_id::text AS "channelId", coalesce(c.name,'') AS "channelName",
      m.author_id::text AS "authorId", m.username, m.display_name AS "displayName",
      to_json(m.sent_at) #>> '{}' AS "sentAt", to_json(m.edited_at) #>> '{}' AS "editedAt", m.reply_to::text AS "replyTo",
      m.forwarded_from::text AS "forwardedFrom", coalesce(to_json(m.mentions::text[]),'[]'::json) AS mentions,
      m.body, coalesce((SELECT json_agg(json_build_object('kind',kind,'path',field_path,'text',body)
        ORDER BY kind, field_path, body) FROM organizer.passages WHERE message_id=m.id),'[]'::json) AS fields
    FROM unnest($1::text::bigint[]) WITH ORDINALITY AS pick(id, pos)
    JOIN organizer.messages m ON m.id=pick.id LEFT JOIN organizer.channels c ON c.id=m.channel_id
    WHERE ${eligibility(params, scope)} ORDER BY pick.pos`;
  return { sql, params };
}

/** Keep explicit references ahead of incidental neighbors. If seeds overlap, preserve the first equally strong anchor. */
export function context(ids: string[], scope?: Scope) {
  const params = [array(ids)];
  const where = eligibility(params, scope);
  const sql = `
    WITH seeds AS (
      SELECT m.id, m.reply_to, m.forwarded_from, m.channel_id, m.sent_at, pick.pos
      FROM unnest($1::text::bigint[]) WITH ORDINALITY AS pick(id, pos)
      JOIN organizer.messages m ON m.id=pick.id WHERE ${where}
    ), choices AS (
      SELECT s.id AS anchor, s.pos, hit.id, hit.priority, abs(extract(epoch FROM hit.sent_at-s.sent_at)) AS gap
      FROM seeds s CROSS JOIN LATERAL (
        SELECT m.id, m.sent_at, 0 AS priority FROM organizer.messages m
        WHERE m.id IN (s.reply_to, s.forwarded_from) AND ${where}
        UNION ALL (
          SELECT m.id, m.sent_at, 1 FROM organizer.messages m
          WHERE m.reply_to=s.id AND ${where} ORDER BY m.sent_at, m.id LIMIT 8
        )
        UNION ALL (
          SELECT m.id, m.sent_at, 1 FROM organizer.messages m
          WHERE m.forwarded_from=s.id AND ${where} ORDER BY m.sent_at, m.id LIMIT 8
        )
        UNION ALL (
          SELECT m.id, m.sent_at, 2 FROM organizer.messages m
          WHERE m.channel_id=s.channel_id AND (m.sent_at,m.id)<(s.sent_at,s.id)
            AND m.sent_at>=s.sent_at-interval '12 minutes' AND ${where}
          ORDER BY m.sent_at DESC, m.id DESC LIMIT 3
        )
        UNION ALL (
          SELECT m.id, m.sent_at, 2 FROM organizer.messages m
          WHERE m.channel_id=s.channel_id AND (m.sent_at,m.id)>(s.sent_at,s.id)
            AND m.sent_at<=s.sent_at+interval '12 minutes' AND ${where}
          ORDER BY m.sent_at, m.id LIMIT 4
        )
      ) hit WHERE hit.id <> s.id
    ), best AS (
      SELECT DISTINCT ON (id) * FROM choices ORDER BY id, priority, pos, gap
    )
    SELECT b.id::text AS id, b.anchor::text AS anchor,
      CASE WHEN priority=2 THEN 'neighbor' ELSE 'reference' END AS lane
    FROM best b ORDER BY priority, pos, gap, b.id`;
  return { sql, params };
}
