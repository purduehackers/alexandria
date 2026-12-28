/** @fileoverview Rank unshown evidence by original message. A single list can vote only once for a message. */
import { components, indexTerms, words } from "./features.ts";
import type { Field, Match, Pool, Post, Ranked, Topic } from "./types.ts";

function fused(hits: Match[]) {
  const scale = 15;
  const best = new Map<string, number>();
  for (const match of hits) {
    const score = (scale + 1) / (scale + match.rank);
    best.set(match.lane, Math.max(best.get(match.lane) ?? 0, score));
  }
  let total = 0;
  for (const weight of best.values()) total += weight;
  return total;
}

/** A title vector points at the message body. Other fields keep the winning path. */
function parts(post: Post, hits: Match[], { lead }: Topic) {
  const fields = components(post);
  if (lead.path)
    return fields.filter((f) => f.path === lead.path && (!lead.kind || lead.kind === f.kind));
  if (lead.kind) return fields.filter((f) => f.kind === lead.kind);
  if (lead.open || lead.around) return fields;
  const matches = (f: Field) => hits.some((h) => h.kind === f.kind && h.path === f.path);
  return fields.filter((f) => f.kind === "body" || matches(f) || !hits.some((h) => h.kind));
}

function chronological(a: Post, b: Post) {
  return (
    Date.parse(a.sentAt) - Date.parse(b.sentAt) ||
    a.id.length - b.id.length ||
    a.id.localeCompare(b.id)
  );
}

function order(a: Ranked, b: Ranked) {
  return b.score - a.score || chronological(b.post, a.post);
}

/** Retain distinctive terms from the active lead. Discount matches in person and channel labels. */
function topical(rows: Ranked[], topic: Topic) {
  const terms = indexTerms(rows.map((r) => r.post));
  const query = words(topic.lead.text ?? topic.question);
  for (const r of rows) {
    const entry = terms.byId.get(r.post.id)!;
    r.score += 1.4 * terms.coverage(query, entry.content, entry.labels);
  }
}

/** Rank only the current pool. Keep chronological reads and explicit original requests in the order the caller requested. */
export function prioritize(pool: Pool, topic: Topic) {
  const { lead } = topic;
  const index = Map.groupBy(pool.matches, (m) => m.id);
  const rows: Ranked[] = [];
  for (const post of pool.posts) {
    const hits = index.get(post.id);
    if (!hits) continue;
    const fields = parts(post, hits, topic);
    if (fields.length) rows.push({ post, fields, score: fused(hits) });
  }
  if (lead.around || lead.open || lead.sort === "old")
    return rows.sort((a, b) => chronological(a.post, b.post));
  if (lead.sort === "new") return rows.sort((a, b) => chronological(b.post, a.post));
  topical(rows, topic);
  return rows.sort(order);
}
