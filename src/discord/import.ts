/** @fileoverview Validate a single Discord REST page and apply only new records or strictly newer edits. */
import { Result } from "better-result";
import type { SQL } from "bun";
import { z } from "zod";

import { failure } from "../config.ts";
import { CHANNEL, CHANGED, CLEAN, IMAGES, PASSAGES } from "./import-sql.ts";
import { id, snowflake, clean } from "./message.ts";
import { images, project } from "./projection.ts";

const file = z.object({ id: snowflake, filename: z.string(), content_type: z.string().optional() });
const embed = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  footer: z.object({ text: z.string() }).optional(),
  author: z.object({ name: z.string() }).optional(),
  fields: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
});
const message = z.object({
  id: snowflake,
  channel_id: snowflake,
  timestamp: z.string(),
  type: z.number(),
  author: z.object({ id: snowflake, username: z.string(), global_name: z.string().nullish() }),
  content: z.string(),
  edited_timestamp: z.string().nullish(),
  mentions: z.array(z.object({ id: snowflake })),
  message_reference: z
    .object({ message_id: snowflake.optional(), type: z.number().optional() })
    .optional(),
  message_snapshots: z
    .array(
      z.object({
        message: z.object({
          content: z.string().optional(),
          embeds: z.array(embed).optional(),
          attachments: z.array(file).optional(),
        }),
      }),
    )
    .optional(),
  embeds: z.array(embed),
  attachments: z.array(file),
});
type Message = z.output<typeof message>;
/** Reject mixed channels and duplicate IDs before writing to the database. */
export function parsePage(data: unknown, channel: string) {
  const parsed = z.array(message).safeParse(data);
  if (!id(channel) || !parsed.success)
    return Result.err(failure("Expected a Discord message page and channel ID."));
  const ids = new Set<string>();
  for (const m of parsed.data) {
    if (m.channel_id !== channel || ids.has(m.id))
      return Result.err(failure("Mismatched channel or duplicate message."));
    ids.add(m.id);
  }
  return Result.ok(parsed.data);
}

function label(path: string) {
  if (path.endsWith(".content")) return "Forwarded text";
  const prefix = path.startsWith("embeds") ? "Embed" : "Forwarded embed";
  const suffix = path.split(".").at(-1);
  return (
    prefix +
    " " +
    (suffix === "text"
      ? "footer"
      : suffix === "name" && path.endsWith("author.name")
        ? "author"
        : suffix === "name"
          ? "field"
          : suffix)
  );
}

/** Inspect offline sources without displaying download URLs. */
export function preview(messages: Message[], channel: string) {
  const lines: string[] = [];
  let linked = 0,
    total = 0,
    imageCount = 0;
  for (const m of messages) {
    const { row, passages } = project(m);
    const attachments =
      m.attachments.length +
      (m.message_snapshots ?? []).reduce((n, s) => n + (s.message.attachments?.length ?? 0), 0);
    total += attachments;
    linked += passages.length;
    imageCount += images(m).length;
    const handle = "@" + clean(row.username);
    const display = row.display_name?.trim() ? `${clean(row.display_name)} (${handle})` : handle;
    lines.push(`\n${display} · ${clean(row.sent_at)} · Message ${row.id}`);
    if (row.edited_at) lines.push("  Edited " + clean(row.edited_at));
    if (row.reply_to) lines.push("  Reply to " + row.reply_to);
    if (row.forwarded_from) lines.push("  Forwarded from " + row.forwarded_from);
    if (row.body.trim()) lines.push("  " + clean(row.body));
    for (const p of passages) lines.push(`  ${label(p.field_path)} · ${clean(p.body)}`);
    if (attachments) lines.push("  Attachments " + attachments);
  }
  return (
    [
      `Channel ${channel}`,
      `Messages ${messages.length} · Linked passages ${linked} · Attachments ${total} · Images ${imageCount}`,
      ...lines,
    ].join("\n") + "\n"
  );
}

/** Load the accepted edits and their derived records in the same transaction. */
export async function ingest(db: SQL, messages: Message[], channel: string, name: string) {
  if (!name.trim()) return Result.err(failure("Provide a channel name."));
  const page = messages.map(project);
  const files = JSON.stringify(
    messages.flatMap((m) =>
      images(m).map(({ message_id, field_path, attachment_id }) => ({
        message_id,
        field_path,
        attachment_id,
      })),
    ),
  );
  const count = await db.begin(async (tx) => {
    const labels = await tx.unsafe(CHANNEL, [channel, name]);
    const changed = await tx.unsafe<{ id: string }[]>(CHANGED, [
      JSON.stringify(page.map((p) => p.row)),
    ]);
    if (changed.length) {
      const ids = JSON.stringify(changed.map((m) => m.id));
      await tx.unsafe(CLEAN, [ids, files]);
      await tx.unsafe(PASSAGES, [JSON.stringify(page.flatMap((p) => p.passages)), ids]);
      await tx.unsafe(IMAGES, [files, ids]);
    }
    if (changed.length || labels.length)
      await tx`UPDATE organizer.archive SET generation='import:'||gen_random_uuid()::text, latest_message=greatest(latest_message,(SELECT max(sent_at) FROM organizer.messages))`;
    return changed.length;
  });
  return Result.ok(`Imported ${count} of ${messages.length} messages into channel ${channel}.\n`);
}
