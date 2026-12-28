/** @fileoverview Combine independent lexical and semantic ranks by Discord message ID. */
import { clean, id } from "../discord/message.ts";

export const filler = new Set(
  "a an and are as at be by can could did do does for from get had has have how i in is it its last me my of on or our please should so that the their they this to us was we were what when where which who why will with would you your".split(
    " ",
  ),
);
function tokens(text: string, quoted: boolean) {
  const words: string[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = Array.from(match[0]).slice(0, 80).join("").toLowerCase();
    if (
      !quoted &&
      word === "s" &&
      /['’]/u.test(text[match.index - 1] ?? "") &&
      text[match.index + 1] !== "_"
    )
      continue;
    words.push(word);
  }
  return words;
}
/** Rebuild TIN syntax from words. Keep deliberate phrase and repetition constraints. */
export function plans(text: string) {
  const phrases: string[] = [];
  const rest = text.replace(/"([^"]*)"/gu, (_, part: string) => {
    const phrase = tokens(part, true).join(" ");
    if (phrase) phrases.push(`"${phrase}"`);
    return " ";
  });
  const terms = [...new Set(tokens(rest, false).filter((word) => !filler.has(word)))].slice(0, 16);
  if (phrases.length) return [[...phrases, ...terms].join(" ")];
  const anchor = terms.join(" ");
  return terms.length < 2 ? terms : [anchor, `[${anchor}]`];
}
export type Row = [string, string, string, string, string, string];
export type Citation = {
  id: string;
  channel: string;
  guild: string;
  time: string;
  kind: string;
  text: string;
  source: string;
};
const sources = ["body", "field", "dense"];
type Hit = Citation & { ranks: Map<string, { rank: number; kind: string }>; score: number };

/** Ignore rows with invalid provenance, including dates that roll over to another month. */
export function valid(c: Citation) {
  const day = c.time.split("T")[0] ?? "";
  const time = Date.parse(day);
  return (
    id(c.id) &&
    id(c.channel) &&
    id(c.guild) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
    Number.isFinite(time) &&
    new Date(time).toISOString().startsWith(day) &&
    Boolean(c.text.trim() && c.kind)
  );
}

/** Keep the matching excerpt and build the original Discord link from canonical IDs. */
export function link(c: Citation) {
  return `https://discord.com/channels/${c.guild}/${c.channel}/${c.id}`;
}

/** SQL returns six text columns. Preserve snowflakes as strings across the network. */
export function citation(row: Row, guild: string): Citation {
  const [source, message, channel, time, kind, text] = row;
  return { source, id: message, channel, guild, time, kind: clean(kind), text: clean(text) };
}

/** Fill remaining places with broader matches and retain the first passage for each ID. */
export function append(rows: Row[], seen: Map<string, Row>) {
  for (const row of rows) {
    if (seen.size >= 100) break;
    if (!seen.has(row[1])) seen.set(row[1], row);
  }
}

/** Each ranking contributes once per original. Sort tied IDs newest first without precision loss. */
export function fuse(rows: Citation[]) {
  const hits = new Map<string, Hit>(),
    positions = new Map<string, number>();
  for (const c of rows) {
    if (!valid(c) || !sources.includes(c.source)) continue;
    const rank = (positions.get(c.source) ?? 0) + 1;
    positions.set(c.source, rank);
    const hit = hits.get(c.id) ?? { ...c, ranks: new Map(), score: 0 };
    if (!hit.ranks.has(c.source)) hit.ranks.set(c.source, { rank, kind: c.kind });
    hits.set(c.id, hit);
  }
  for (const hit of hits.values())
    for (const key of sources) {
      const position = hit.ranks.get(key);
      if (position) hit.score += 1 / (60 + position.rank);
    }
  return [...hits.values()]
    .sort((a, b) => b.score - a.score || b.id.length - a.id.length || b.id.localeCompare(a.id))
    .slice(0, 12);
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
