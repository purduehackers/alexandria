/** @fileoverview Derive query weights from a candidate pool. Keep attachment terms with their original message. */
import { filler } from "../keywords.ts";
import type { Field, Post } from "./types.ts";

const ignored = new Set(
  "also actually anyone could hey im just know like need now okay really right said some thing think want yeah yes".split(
    " ",
  ),
);

/** Ignore links and mention identifiers. A repeated host or protocol rarely describes the subject. */
export function words(text: string) {
  const plain = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/https?:\/\/[^\s<>]+|<[@#][^>]*>/gu, " ");
  return new Set(
    (plain.match(/[\p{L}\p{N}]{2,60}/gu) ?? []).filter(
      (term) => !filler.has(term) && !ignored.has(term) && !/^\d{8,}$/u.test(term),
    ),
  );
}

/** Preserve the type and origin even when an embed repeats the body. */
export function components(post: Post) {
  const fields: Field[] = [];
  if (post.body.trim()) fields.push({ kind: "body", path: "", text: post.body });
  return fields.concat(post.fields.filter((f) => f.text.trim()));
}

function terms(post: Post) {
  const content = words([post.body, ...post.fields.map((f) => f.text)].join(" "));
  const labels = words([post.username, post.displayName, post.channelName].join(" "));
  return { content, labels };
}

/** Count distinct original messages. Copied fields in a single message must not multiply their influence. */
export function indexTerms(sources: Post[]) {
  const byId = new Map(sources.map((post) => [post.id, terms(post)]));
  const counts = new Map<string, number>();
  for (const { content, labels } of byId.values())
    for (const term of new Set([...content, ...labels]))
      counts.set(term, (counts.get(term) ?? 0) + 1);
  const weights = new Map<string, number>();
  for (const [term, count] of counts) weights.set(term, Math.log1p((sources.length + 1) / count));
  function coverage(keys: Set<string>, content: Set<string>, labels?: Set<string>) {
    let total = 0,
      hit = 0;
    for (const term of keys) {
      const weight = weights.get(term);
      if (!weight) continue;
      total += weight;
      if (content.has(term)) hit += weight;
      else if (labels?.has(term)) hit += 0.45 * weight;
    }
    return total ? hit / total : 0;
  }
  return { byId, counts, weights, coverage };
}

type Index = ReturnType<typeof indexTerms>;
/** Term votes require distinct witnesses. Keep one vote across identical copies, including forwarded content. */
export function supportingTerms(sources: Post[], question: Set<string>, index: Index) {
  const votes = new Map<string, number>(),
    distinct = new Set<string>();
  for (const post of sources) {
    const content = index.byId.get(post.id)?.content;
    if (!content?.size) continue;
    const body = [...content].join(" ");
    if (distinct.has(body)) continue;
    distinct.add(body);
    for (const term of content)
      if (!question.has(term) && term.length >= 3) votes.set(term, (votes.get(term) ?? 0) + 1);
  }
  const weight = (term: string, count: number) => count * (index.weights.get(term) ?? 0);
  return [...votes]
    .filter(([, n]) => n >= 2)
    .sort(([a, n], [b, m]) => weight(b, m) - weight(a, n) || a.localeCompare(b))
    .slice(0, 8)
    .map(([term]) => term);
}
