/** @fileoverview Retrieve original messages for one lead. Only the ordered, budgeted page goes to the investigator. */
import type { SQL } from "bun";

import { display } from "./display.ts";
import { expand, merge } from "./expand.ts";
import { prioritize } from "./prioritize.ts";
import { collect, originals } from "./retrieve.ts";
import type { Lead, Pool, Scope, Topic } from "./types.ts";

export type Sources = { pool: Pool; topic: Topic };
type History = { seen: string[]; calls: number };

/** Keep full-question semantic retrieval on the first call. An explicit lead controls later searches. */
export async function investigate(
  db: SQL,
  question: string,
  lead: Lead,
  scope?: Scope,
  vector?: string,
): Promise<Sources> {
  const anchors = await originals(db, lead.anchors ?? [], scope);
  const topic = { question, lead, anchors };
  const empty: Pool = { posts: [], matches: [] };
  if (lead.anchors && !anchors.length) return { pool: empty, topic };
  const base =
    lead.anchors && !lead.text ? empty : await collect(db, question, lead, vector, scope);
  if (!anchors.length && Object.keys(lead).length) return { pool: base, topic };
  const extra = await expand(db, base, topic, scope);
  return { pool: merge([base, extra.conversation, extra.people, extra.feedback]), topic };
}

/** Use small pages while the question is broad. Allow more room for a requested full original. */
export function page({ pool, topic }: Sources, guild: string, history: History) {
  const ranked = prioritize(pool, topic);
  const budget = topic.lead.open ? 3200 : history.calls < 2 ? 880 : 1750;
  return display(ranked, { guild, budget, seen: history.seen, lead: topic.lead });
}
