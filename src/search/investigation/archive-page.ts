/** @fileoverview Keep the hybrid page and recover short discussions that use only one distinctive term from the question. */
import type { SQL } from "bun";

import { display } from "./display.ts";
import { indexTerms, words } from "./features.ts";
import type { Sources } from "./investigate.ts";
import { prioritize } from "./prioritize.ts";
import { collect } from "./retrieve.ts";
import type { Post } from "./types.ts";

const shortList = 32;
const detailBudget = 1800;

/** Only probe terms that recur in a few distinct posts. A common term can swamp the original question. */
function distinctive(question: string, posts: Post[]) {
  const query = words(question);
  if (query.size < 2) return [];
  const { counts } = indexTerms(posts);
  return [...query]
    .map((term) => ({ term, count: counts.get(term) ?? 0 }))
    .filter(({ count }) => count >= 2 && count <= shortList)
    .sort((a, b) => a.count - b.count);
}

/** Keep explicit reads intact. Prevent previous answers and their prompts from becoming independent evidence in discovery. */
export async function archivePage(
  db: SQL,
  { pool, topic }: Sources,
  guild: string,
  botId?: string,
) {
  const { lead, question } = topic;
  const original = (post: Post) =>
    !botId ||
    (post.authorId !== botId &&
      !post.body.trimStart().startsWith("<@" + botId + ">") &&
      !post.body.trimStart().startsWith("<@!" + botId + ">"));
  const candidates = prioritize(pool, topic);
  const ranked =
    lead.open || lead.around ? candidates : candidates.filter((row) => original(row.post));
  const initial = Object.keys(lead).length === 0;
  const budget = lead.open ? 3200 : !initial && ranked.length <= shortList ? detailBudget : 880;
  const first = display(ranked, { guild, budget, seen: [], lead });
  if (!initial) return first.output;

  const [rare] = distinctive(
    question,
    ranked.map((row) => row.post),
  );
  if (!rare) return first.output;
  const exact = await collect(db, question, { text: rare.term, kind: "body" });
  if (exact.posts.length > shortList) return first.output;
  const seen = new Set(first.hits.map((hit) => hit.id));
  const more = prioritize(exact, topic).filter(
    (row) => original(row.post) && !seen.has(row.post.id),
  );
  const extra = display(more, { guild, budget: detailBudget, seen: [], lead });
  if (!extra.hits.length) return first.output;
  return (first.hits.length ? first.output : "") + extra.output;
}
