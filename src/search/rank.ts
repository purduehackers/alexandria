/** @fileoverview Combine independent lexical and semantic ranks by Discord message ID. */
import { valid, link, type Citation, type Row } from "./citations.ts";

export const candidateLimit = 100;
export const resultLimit = 12;
const rankOffset = 60;
const sources = ["body", "field", "dense"];
type Hit = Citation & { ranks: Map<string, { rank: number; kind: string }>; score: number };

/** Fill remaining places with broader matches and retain the first passage for each ID. */
export function append(matches: Row[], seen: Map<string, Row>) {
  for (const row of matches) {
    if (seen.size >= candidateLimit) break;
    if (!seen.has(row[1])) seen.set(row[1], row);
  }
}

/** Each ranking contributes once per original. Ties favor newer Discord IDs. */
export function fuse(matches: Citation[]) {
  const byMessage = new Map<string, Hit>();
  const positions = new Map<string, number>();
  for (const c of matches) {
    if (!valid(c) || !sources.includes(c.source)) continue;
    const rank = (positions.get(c.source) ?? 0) + 1;
    positions.set(c.source, rank);
    const hit = byMessage.get(c.id) ?? { ...c, ranks: new Map(), score: 0 };
    if (hit.ranks.has(c.source)) continue;
    hit.ranks.set(c.source, { rank, kind: c.kind });
    hit.score += 1 / (rankOffset + rank);
    byMessage.set(c.id, hit);
  }
  return [...byMessage.values()]
    .sort((a, b) => b.score - a.score || b.id.length - a.id.length || b.id.localeCompare(a.id))
    .slice(0, resultLimit);
}

/** Include the component ranks so readers can trace each match. */
export function render(hits: Hit[]) {
  if (!hits.length) return "No matching messages.\n";
  return hits
    .map((c, i) => {
      const via = sources.flatMap((source) => {
        const pos = c.ranks.get(source);
        return pos ? [`${source} #${pos.rank}${source === pos.kind ? "" : ` (${pos.kind})`}`] : [];
      });
      return `${i + 1}. ${c.time.slice(0, 10)}  ·  ${via.join(", ")}\n   ${c.text}\n   ${link(c)}\n`;
    })
    .join("\n");
}
