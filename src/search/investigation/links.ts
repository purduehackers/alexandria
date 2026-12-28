/**
 * @fileoverview Resolve people from scoped author labels and references. Discount repeated
 * hits for each account to give less frequent speakers a chance.
 */
import type { SQL } from "bun";

import { id } from "../../discord/message.ts";
import { filler } from "../keywords.ts";
import { eligibility, laneLimit } from "./queries.ts";
import type { Lead, Match, Post, Scope, Topic } from "./types.ts";

type Profile = { actor: string; username: string; display: string | null };
const tag = /<@!?(\d+)>/gu;
const directories = new WeakMap<SQL, { scope: string; generation: string; entries: Profile[] }>();

function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function plain(text: string) {
  return normalize(text.replace(/https?:\/\/[^\s<>]+|<[@#][^>]*>/giu, " "));
}

/** Reuse only observed profile metadata in the same archive generation and scope. Check each new anchor in the same snapshot. */
async function directory(db: SQL, anchors: Post[], scope?: Scope) {
  const key = JSON.stringify([scope?.channels, scope?.cutoff]);
  const cached = directories.get(db);
  const previous = cached?.scope === key ? cached : undefined;
  const params = ["{" + anchors.map((post) => post.id).join(",") + "}", previous?.generation ?? ""];
  const allowed = eligibility(params, scope);
  const sql = `
    SELECT generation, coalesce((SELECT json_agg(m.id::text) FROM organizer.messages m
      WHERE m.id=ANY($1::text::bigint[]) AND ${allowed}), '[]'::json) AS visible,
      CASE WHEN generation=nullif($2::text,'') THEN '[]'::json ELSE coalesce((
        SELECT json_agg(p) FROM (
          SELECT DISTINCT m.author_id::text AS actor, m.username, m.display_name AS display
          FROM organizer.messages m WHERE ${allowed}
        ) p
      ), '[]'::json) END AS entries
    FROM organizer.archive`;
  const [snapshot] = await db.unsafe<
    {
      generation: string;
      visible: string[];
      entries: Profile[];
    }[]
  >(sql, params);
  if (!snapshot) return { entries: [], seeds: [] };
  const { generation, visible } = snapshot;
  const entries = previous?.generation === generation ? previous.entries : snapshot.entries;
  directories.set(db, { scope: key, generation, entries });
  return { entries, seeds: anchors.filter((post) => visible.includes(post.id)) };
}

/** Keep both claimants when a label changes hands. A search filter cannot resolve ambiguity. */
function profiles({ entries, seeds }: Awaited<ReturnType<typeof directory>>) {
  const owners = new Map<string, Set<string>>();
  function register(actor: string, label: string) {
    const name = normalize(label);
    if (
      !id(actor) ||
      name.length < 3 ||
      name.length > 80 ||
      !/\p{L}/u.test(name) ||
      filler.has(name)
    )
      return;
    const people = owners.get(name) ?? new Set<string>();
    people.add(actor);
    owners.set(name, people);
  }
  for (const row of entries) {
    register(row.actor, row.username);
    const display = normalize(row.display ?? "");
    register(row.actor, display);
    register(row.actor, display.split(" ")[0] ?? "");
  }
  for (const post of seeds) {
    const authored = post.body.replace(/`{3}[\s\S]*?`{3}|`[^`\n]*`|^\s*>.*$/gmu, " ");
    for (const [, name] of authored.matchAll(
      /(?:^|[.!?,\n])\s*(?:my name is|i go by|you can call me|i(?: am|['’]m) known as)\s+@?([\p{L}\p{N}_.-]+)/giu,
    ))
      if (name) register(post.authorId, name);
    for (const [, actor, name] of authored.matchAll(
      /<@!?(\d+)>\s*\(\s*@?([\p{L}\p{N}_.-]+)\s*\)/gu,
    ))
      if (actor && name) register(actor, name);
    for (const [, name, actor] of authored.matchAll(
      /(?:^|\s)@?([\p{L}\p{N}_.-]+)\s*\(\s*<@!?(\d+)>\s*\)/gu,
    ))
      if (actor && name) register(actor, name);
  }
  return { owners, seeds };
}

function people({ question, lead }: Topic, { owners, seeds }: ReturnType<typeof profiles>) {
  const selected = new Map<string, { actor: string; weight: number; anchors: Set<string> }>();
  function add(actor: string, weight: number, post?: Post) {
    if (!id(actor)) return;
    const prior = selected.get(actor);
    const next = prior ?? { actor, weight, anchors: new Set<string>() };
    if (post) next.anchors.add(post.id);
    next.weight = Math.max(next.weight, weight);
    selected.set(actor, next);
  }
  const longest = [...owners].sort(([a], [b]) => b.length - a.length || a.localeCompare(b));
  /** A full name can contain another account's label. Keep even an ambiguous span intact. */
  function read(text: string, weight: number, post?: Post) {
    for (const [, actor] of text.matchAll(tag)) if (actor) add(actor, weight, post);
    let words = " " + plain(text) + " ";
    for (const [name, accounts] of longest) {
      const phrase = " " + name + " ";
      if (!words.includes(phrase)) continue;
      words = words.replaceAll(phrase, " / ");
      if (accounts.size !== 1) continue;
      for (const actor of accounts) add(actor, weight, post);
    }
  }
  if (lead.author) add(lead.author, 6);
  if (lead.mentions) add(lead.mentions, 6);
  read(question, 5);
  if (lead.text) read(lead.text, 5);
  for (const post of seeds) {
    add(post.authorId, 4, post);
    for (const actor of post.mentions) add(actor, 3, post);
    read(post.body, 2, post);
    for (const field of post.fields.slice(0, 3)) read(field.text.slice(0, 600), 1, post);
  }
  return [...selected.values()]
    .sort((a, b) => b.weight - a.weight || a.actor.localeCompare(b.actor))
    .slice(0, 16)
    .map((person) => {
      const labels = [...owners]
        .filter(([, accounts]) => accounts.size === 1 && accounts.has(person.actor))
        .map(([name]) => name)
        .sort()
        .slice(0, 6);
      return { ...person, anchors: [...person.anchors], labels };
    });
}

/** Query terms and exact account names use separate TIN lists. Only letters and numbers can enter a query. */
function queries(topic: Topic, accounts: ReturnType<typeof people>, seeds: Post[]) {
  const names = new Set(
    accounts.flatMap(({ labels }) => labels.flatMap((label) => label.split(" "))),
  );
  const terms = (text: string) =>
    plain(text)
      .split(" ")
      .filter(
        (word) => word.length >= 3 && word.length <= 80 && !filler.has(word) && !names.has(word),
      );
  const words = [...new Set(terms((topic.lead.text ?? "") + " " + topic.question))].slice(0, 16);
  const fallback = seeds.flatMap((post) =>
    terms(post.body)
      .filter((word) => word.length >= 5)
      .slice(0, 2),
  );
  const topicWords = words.length ? words : [...new Set(fallback)];
  const labels = accounts.flatMap((person) => person.labels.map((name) => '"' + name + '"'));
  labels.push('"my name"', '"i go by"', '"call me"', '"known as"', "called");
  return {
    labels: "[" + labels.join(" ") + "]",
    terms: "[" + topicWords.join(" ") + "]",
    pattern: words.length ? " (" + words.join("|") + ") " : "^$",
  };
}

/** A linked field can mention a person. Only the original body can supply a self-introduction. */
function search(
  lead: Lead,
  accounts: ReturnType<typeof people>,
  plans: ReturnType<typeof queries>,
  seeds: Post[],
  scope?: Scope,
) {
  const ids = "{" + [...new Set(accounts.map((person) => person.actor))].join(",") + "}";
  const params = [
    JSON.stringify(accounts),
    ids,
    plans.labels,
    plans.pattern,
    "{" + seeds.map((post) => post.id).join(",") + "}",
  ];
  const allowed = eligibility(params, scope);
  const eligible = eligibility(params, scope, lead);
  const field = lead.kind && lead.kind !== "body";
  const doc = field ? "f" : "m";
  const passage = field ? " JOIN organizer.passages f ON f.message_id=m.id" : "";
  const source = "organizer.messages m" + passage;
  const kind = field && lead.kind ? " AND f.kind=$" + params.push(lead.kind) : "";
  const where = `${eligible} AND m.id <> ALL($5::text::bigint[]) AND ${doc}.body !~ '^[[:space:]]*$'${kind}`;
  const topical =
    plans.terms === "[]"
      ? ""
      : `
      UNION ALL
      SELECT m.id, m.channel_id, m.sent_at, m.author_id AS actor, 'author' AS lane,
        7 + 11 * (1 - 1 / (1 + greatest(tin.score(${doc}.ctid), 0) / 6)) AS value
      FROM ${source} WHERE ${where} AND m.author_id=ANY($2::text::bigint[])
        AND ${doc}.body ==> $${params.push(plans.terms)}`;
  const order =
    lead.sort === "old"
      ? "sent_at, balanced.id"
      : lead.sort === "new"
        ? "sent_at DESC, balanced.id DESC"
        : "score / (1 + 0.3 * ln(position)) DESC, balanced.id DESC";
  const sql = `
    WITH accounts AS MATERIALIZED (
      SELECT * FROM jsonb_to_recordset($1::text::jsonb)
        AS r(actor bigint, weight int, anchors bigint[], labels text[])
    ), people AS MATERIALIZED (
      SELECT r.*, a.id AS anchor, a.channel_id AS channel, a.sent_at AS stamp FROM accounts r
      LEFT JOIN (SELECT m.id, m.channel_id, m.sent_at FROM organizer.messages m
        WHERE ${allowed}) a ON a.id=ANY(r.anchors)
    ), refs AS MATERIALIZED (
      SELECT m.id, m.channel_id, m.sent_at, m.author_id, m.mentions,
        ' ' || regexp_replace(lower(normalize(${doc}.body, NFKC)), '[^[:alnum:]]+', ' ', 'g') || ' ' AS words
      FROM ${source} WHERE ${where} AND ${doc}.body ==> $3
      UNION ALL
      SELECT m.id, m.channel_id, m.sent_at, m.author_id, m.mentions,
        ' ' || regexp_replace(lower(normalize(${doc}.body, NFKC)), '[^[:alnum:]]+', ' ', 'g') || ' '
      FROM ${source} WHERE ${where} AND m.mentions && $2::text::bigint[]
    ), signals AS (
      SELECT r.*, p.actor, coalesce(p.actor=ANY(r.mentions), false) AS tagged,
        EXISTS (SELECT FROM unnest(p.labels) l WHERE strpos(r.words,' ' || l || ' ')>0) AS named,
        ${
          field
            ? "false"
            : `r.author_id=p.actor AND (
          r.words ~ ' (my name is|i go by|you can call me|i (am|m) (called|known as)|i changed my name) '
          OR EXISTS (SELECT FROM unnest(p.labels) l WHERE r.words ~ (' (i am|i m|im) ' || l || ' '))
        )`
        } AS intro
      FROM refs r CROSS JOIN accounts p
    ), evidence AS (
      SELECT id, channel_id, sent_at, actor, 'identity' AS lane,
        CASE WHEN intro THEN 17 WHEN named AND tagged THEN 14 WHEN tagged THEN 8 ELSE 6 END
          + CASE WHEN words ~ $4 THEN 7 ELSE 0 END AS value
      FROM signals WHERE named OR tagged OR intro
      ${topical}
      UNION ALL
      SELECT m.id, m.channel_id, m.sent_at, p.actor, 'author', 3
      FROM people p JOIN organizer.messages m ON m.author_id=p.actor${passage}
      WHERE ${where} AND m.channel_id=p.channel
        AND m.sent_at BETWEEN p.stamp-interval '2 days' AND p.stamp+interval '2 days'
    ), scored AS (
      SELECT e.id, e.sent_at, e.lane, p.actor, p.anchor, e.value+p.weight
        + CASE WHEN e.channel_id=p.channel THEN 2 ELSE 0 END
        + coalesce(4 / (1 + abs(extract(epoch FROM e.sent_at-p.stamp)) / 86400), 0) AS score
      FROM evidence e JOIN people p USING (actor)
    ), best AS (
      SELECT DISTINCT ON (id) * FROM scored ORDER BY id, score DESC, lane, actor, anchor
    ), balanced AS (
      SELECT *, row_number() OVER (PARTITION BY lane, actor ORDER BY score DESC, id DESC) AS position FROM best
    )
    SELECT id::text AS id, lane, coalesce(anchor::text, '') AS anchor FROM balanced
    ORDER BY ${order} LIMIT ${laneLimit}`;
  return { sql, params };
}

/** Scope the profile dictionary before resolving names. Return each original only once, with an independent rank for each lane. */
export async function links(db: SQL, topic: Topic, scope?: Scope): Promise<Match[]> {
  if (topic.lead.around || topic.lead.open || scope?.channels.length === 0) return [];
  if (scope && topic.lead.channel && !scope.channels.includes(topic.lead.channel)) return [];
  const names = profiles(await directory(db, topic.anchors.slice(0, 8), scope));
  const accounts = people(topic, names);
  if (!accounts.length) return [];
  const plans = queries(topic, accounts, names.seeds);
  const { sql, params } = search(topic.lead, accounts, plans, names.seeds, scope);
  const rows = await db.unsafe<Required<Pick<Match, "id" | "lane" | "anchor">>[]>(sql, params);
  const counts = new Map<string, number>();
  return rows.map(({ id, lane, anchor }) => {
    const rank = (counts.get(lane) ?? 0) + 1;
    counts.set(lane, rank);
    return anchor ? { id, lane, anchor, rank } : { id, lane, rank };
  });
}
