/** @fileoverview Keep independent search ranks for the backend. Read a shared original once, even when several lists cite it. */
import type { SQL } from "bun";

import { plans } from "../keywords.ts";
import { context, dense, filtered, laneLimit, lexical, literal, records } from "./queries.ts";
import type { Lane, Lead, Match, Pool, Post, Scope } from "./types.ts";

/** Missing or out-of-scope IDs produce no record. Preserve the first occurrence of each ID. */
export async function originals(db: SQL, ids: string[], scope?: Scope): Promise<Post[]> {
  if (!ids.length) return [];
  const { sql, params } = records(ids, scope);
  return await db.unsafe<Post[]>(sql, params);
}

/** Keep links distinct from nearby turns and identify the original anchor for every match. */
export async function neighbors(db: SQL, ids: string[], scope?: Scope): Promise<Match[]> {
  if (!ids.length) return [];
  const { sql, params } = context(ids, scope);
  const results = await db.unsafe<Omit<Match, "rank">[]>(sql, params);
  const positions = new Map<Lane, number>();
  return results.map((row) => {
    const rank = (positions.get(row.lane) ?? 0) + 1;
    positions.set(row.lane, rank);
    return { ...row, rank };
  });
}

async function ranked(db: SQL, lane: Lane, { sql, params }: ReturnType<typeof lexical>) {
  const results = await db.unsafe<Omit<Match, "rank" | "lane">[]>(sql, params);
  return results.map((row, i) => ({ ...row, lane, rank: i + 1 }));
}

/** A full list proves that no hash outside this prefix can outrank a selected result. */
async function semantic(db: SQL, vector: string, scope?: Scope) {
  const results = await ranked(db, "dense", dense(vector, scope));
  if (!scope || results.length === laneLimit) return results;
  return ranked(db, "dense", dense(vector, scope, "eligible"));
}

async function fragments(db: SQL, lead: Lead, scope?: Scope) {
  const exact = [];
  if (!lead.kind || lead.kind === "body")
    exact.push(ranked(db, "body", literal("body", lead, scope)));
  if (lead.kind !== "body") exact.push(ranked(db, "field", literal("field", lead, scope)));
  return (await Promise.all(exact)).flat();
}

async function candidates(
  db: SQL,
  question: string,
  lead: Lead,
  vector?: string,
  scope?: Scope,
): Promise<Match[]> {
  if (scope && !scope.channels.length) return [];
  const seed = lead.open ?? lead.around;
  if (seed) {
    const related = lead.around ? await neighbors(db, [seed], scope) : [];
    return [{ id: seed, lane: "seed", rank: 1 }, ...related];
  }
  if (lead.all || lead.any) return fragments(db, lead, scope);
  const filters = Object.keys(lead).some((key) => !["text", "anchors"].includes(key));
  if (!lead.text && filters) return ranked(db, "latest", filtered(lead, scope));
  const terms = plans(lead.text ?? question);
  const lists = [];
  if (terms.length && (!lead.kind || lead.kind === "body"))
    lists.push(ranked(db, "body", lexical("body", terms, lead, scope)));
  if (terms.length && lead.kind !== "body")
    lists.push(ranked(db, "field", lexical("field", terms, lead, scope)));
  if (vector && !lead.text && !filters) lists.push(semantic(db, vector, scope));
  return (await Promise.all(lists)).flat();
}

/** Pass a compatible whole-question vector only for the initial unfiltered search. Let the caller choose follow-up anchors. */
export async function collect(
  db: SQL,
  question: string,
  lead: Lead,
  vector?: string,
  scope?: Scope,
): Promise<Pool> {
  const hits = await candidates(db, question, lead, vector, scope);
  const posts = await originals(
    db,
    hits.map((match) => match.id),
    scope,
  );
  const found = new Set(posts.map((source) => source.id));
  return { posts, matches: hits.filter((match) => found.has(match.id)) };
}
