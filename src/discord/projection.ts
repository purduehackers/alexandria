/** @fileoverview Keep capture and offline imports on the same Discord field paths. */
import { MessageType, MessageReferenceType } from "discord-api-types/v10";

import type { Message } from "./message.ts";

type FileRef = Message["attachments"][number];
type Embed = Message["embeds"][number];
type Snapshot<T> = { message: { attachments?: T[] | undefined } };

/** Link extracted text to the post that carries it. */
export function project(m: Message) {
  const passages: { message_id: string; kind: string; field_path: string; body: string }[] = [];
  function add(path: string, value?: string) {
    if (value?.trim())
      passages.push({
        message_id: m.id,
        kind: path.startsWith("embeds") ? "embed" : "forwarded_snapshot",
        field_path: path,
        body: value,
      });
  }
  function embeds(prefix: string, items: Embed[]) {
    for (const [i, e] of items.entries()) {
      const path = prefix + "embeds[" + i + "].";
      add(path + "title", e.title);
      add(path + "description", e.description);
      add(path + "footer.text", e.footer?.text);
      add(path + "author.name", e.author?.name);
      for (const [j, f] of (e.fields ?? []).entries()) {
        add(path + "fields[" + j + "].name", f.name);
        add(path + "fields[" + j + "].value", f.value);
      }
    }
  }
  embeds("", m.embeds);
  for (const [i, s] of (m.message_snapshots ?? []).entries()) {
    const path = "message_snapshots[" + i + "].message.";
    add(path + "content", s.message.content);
    embeds(path, s.message.embeds ?? []);
  }
  const ref = m.message_reference;
  const row = {
    id: m.id,
    channel_id: m.channel_id,
    sent_at: m.timestamp,
    author_id: m.author.id,
    username: m.author.username,
    display_name: m.author.global_name,
    body: m.content,
    edited_at: m.edited_timestamp,
    reply_to: m.type === MessageType.Reply ? ref?.message_id : undefined,
    forwarded_from: ref?.type === MessageReferenceType.Forward ? ref.message_id : undefined,
    mentions: m.mentions.length ? m.mentions.map((u) => u.id) : undefined,
  };
  return { row, passages };
}

/** Keep the attachment ID and field path stable when the signed download URL changes. */
export function images<T extends FileRef>(m: {
  id: string;
  attachments: T[];
  message_snapshots?: Snapshot<T>[] | undefined;
}) {
  function list(items: T[], prefix = "") {
    return items.flatMap((a, i) => {
      if (
        !a.content_type?.startsWith("image/") &&
        !/\.(?:jpe?g|png|webp|gif|heic|avif|svg)$/i.test(a.filename)
      )
        return [];
      return [
        {
          message_id: m.id,
          field_path: prefix + "attachments[" + i + "]",
          attachment_id: a.id,
          source: a,
        },
      ];
    });
  }
  return [
    ...list(m.attachments),
    ...(m.message_snapshots ?? []).flatMap(({ message }, i) =>
      list(message.attachments ?? [], "message_snapshots[" + i + "].message."),
    ),
  ];
}

/** Both writers store stable attachment keys. Signed URLs stay in the download path. */
export function projectPage(messages: Message[]) {
  const page = messages.map(project);
  const rows = JSON.stringify(page.map((p) => p.row));
  const parts = JSON.stringify(page.flatMap((p) => p.passages));
  const files = JSON.stringify(
    messages.flatMap(images).map(({ message_id, field_path, attachment_id }) => ({
      message_id,
      field_path,
      attachment_id,
    })),
  );
  return { rows, parts, files };
}
