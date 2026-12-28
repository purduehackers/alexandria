/** @fileoverview Look for supporting originals beyond direct matches. Use the same starting pool for each independent search. */
import type { SQL } from "bun";

import { indexTerms, supportingTerms, words } from "./features.ts";
import { links } from "./links.ts";
import { prioritize } from "./prioritize.ts";
import { collect, neighbors, originals } from "./retrieve.ts";
import type { Lane, Lead, Match, Pool, Post, Scope, Topic } from "./types.ts";

function fromMatches(source: Map<string, Post>, matches: Match[]): Pool {
  const ids = new Set(matches.map((m) => m.id));
  const records: Post[] = [];
  for (const id of ids) {
    const post = source.get(id);
    if (post) records.push(post);
  }
  return { posts: records, matches: matches.filter((m) => source.has(m.id)) };
}

/** The latest read of an original wins. Repeated matches in one list keep their best rank in the scorer. */
export function merge(pools: Pool[]) {
  const source = new Map(pools.flatMap((p) => p.posts.map((m) => [m.id, m] as const)));
  return fromMatches(
    source,
    pools.flatMap((p) => p.matches),
  );
}

function pivot(base: Pool, topic: Topic) {
  const rows = prioritize(base, topic);
  const starters = rows.slice(0, 100).map((r) => r.post);
  const dense = base.matches
    .filter((m) => m.lane === "dense")
    .slice(0, 100)
    .map((m) => m.id);
  const seeds = topic.anchors.length ? topic.anchors : starters.slice(0, 8);
  const ordered = topic.anchors.length
    ? topic.anchors.map((p) => p.id)
    : [...starters.map((p) => p.id), ...dense];
  return { seeds, ids: [...new Set(ordered)] };
}

/** Keep a distinctive term from the question in every automatic rewrite to limit drift. */
export function rewrites(base: Pool, topic: Topic) {
  const { anchors, question, lead } = topic;
  const context = new Map([...base.posts, ...anchors].map((m) => [m.id, m]));
  const index = indexTerms([...context.values()]);
  const query = words(lead.text ?? question);
  const repeated = supportingTerms(anchors, query, index);
  const anchor = [...query]
    .filter((t) => index.weights.has(t))
    .sort((a, b) => (index.weights.get(b) ?? 0) - (index.weights.get(a) ?? 0))[0];
  if (!anchor || !repeated.length) return [];
  return repeated.slice(0, 2).map((term) => anchor + " " + term);
}

function mix(pools: Pool[], lane: Lane) {
  const matches = pools.flatMap((p) => p.matches).sort((a, b) => a.rank - b.rank);
  return {
    posts: pools.flatMap((p) => p.posts),
    matches: matches.map((m, i) => ({ ...m, lane, rank: i + 1 })),
  };
}

/** Search body and image text for terms supported by several distinct lead messages. */
async function again(db: SQL, base: Pool, topic: Topic, scope?: Scope) {
  const queries = rewrites(base, topic);
  const lists = await Promise.all(
    queries.map((text) => collect(db, topic.question, { ...topic.lead, text }, undefined, scope)),
  );
  return merge([mix(lists, "feedback")]);
}

function constrained(lead: Lead) {
  return !!(
    lead.author ||
    lead.authorOf ||
    lead.channelOf ||
    lead.authorName ||
    lead.channelName ||
    lead.mentions ||
    lead.channel ||
    lead.since ||
    lead.until ||
    lead.kind ||
    lead.open ||
    lead.around ||
    lead.sort
  );
}

/** Follow up to eight selected originals. A generic search also checks the neighborhoods of highly ranked posts. */
export async function expand(db: SQL, base: Pool, topic: Topic, scope?: Scope) {
  const { seeds, ids } = pivot(base, topic);
  const from = { ...topic, anchors: seeds };
  const [near, actors, feedback] = await Promise.all([
    constrained(topic.lead) ? [] : neighbors(db, ids, scope),
    topic.lead.anchors ? links(db, from, scope) : [],
    topic.lead.anchors ? again(db, base, from, scope) : { posts: [], matches: [] },
  ]);
  const source = new Map(base.posts.map((p) => [p.id, p]));
  const missing = [
    ...new Set([...near, ...actors].map((m) => m.id).filter((id) => !source.has(id))),
  ];
  for (const p of await originals(db, missing, scope)) source.set(p.id, p);
  return { conversation: fromMatches(source, near), people: fromMatches(source, actors), feedback };
}
