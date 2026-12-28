/** @fileoverview Validate Discord message links and render the context around a seed. */
import { Result } from "better-result";

import { failure } from "../config.ts";
import { clean, id } from "../discord/message.ts";

export type Row = [
  source: string,
  messageId: string,
  channelId: string,
  timestamp: string,
  kind: string,
  text: string,
];
export type Citation = {
  id: string;
  channel: string;
  guild: string;
  time: string;
  kind: string;
  text: string;
  source: string;
};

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

/** Require one seed and preserve direct replies even when they fall outside the time window. */
export function timeline(matches: Citation[], seed: string) {
  const ids = new Set<string>();
  const lines: string[] = [];
  for (const row of matches) {
    if (
      !valid(row) ||
      !["seed", "parent", "before", "after", "reply"].includes(row.source) ||
      ids.has(row.id) ||
      (row.source === "seed") !== (row.id === seed) ||
      !/(Z|[+-]\d\d:\d\d)$/u.test(row.time) ||
      !Number.isFinite(Date.parse(row.time))
    )
      return Result.err(failure("Invalid conversation row."));
    ids.add(row.id);
    lines.push(
      `[${row.source === "seed" ? "▶ SEED" : row.source}] ${row.kind}  ·  ${row.time}\n   ${row.text}\n   ${link(row)}\n`,
    );
  }
  if (!ids.has(seed)) return Result.err(failure("No archived message for that ID."));
  return Result.ok(lines.join("\n"));
}
