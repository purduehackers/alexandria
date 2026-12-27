import type { SQL } from "bun";
import {
  MessageReferenceType,
  MessageType,
  type APIEmbed,
  type APIMessage,
} from "discord-api-types/v10";

import { images } from "./ocr.ts";

export function project(m: APIMessage) {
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
  function embeds(prefix: string, items: APIEmbed[]) {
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

export async function bump(db: SQL) {
  await db`update organizer.archive set generation='sync:'||gen_random_uuid()::text,
    latest_message=coalesce((select sent_at from organizer.messages order by id desc limit 1),latest_message)`;
}

// A page is all-or-nothing. Compare linked text independently because Discord
// can populate a preview long after the post without changing edited_timestamp.
export async function save(db: SQL, messages: APIMessage[]) {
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
  const ids = JSON.stringify(messages.map((m) => m.id));
  return db.begin(async (tx) => {
    const changed = await tx`insert into organizer.messages as m
      select * from jsonb_populate_recordset(null::organizer.messages,${rows}::text::jsonb)
      on conflict(id) do update set body=excluded.body,edited_at=excluded.edited_at,
        mentions=excluded.mentions,reply_to=excluded.reply_to,forwarded_from=excluded.forwarded_from
      where m.channel_id=excluded.channel_id and (m.body,m.edited_at,m.mentions,m.reply_to,m.forwarded_from)
        is distinct from (excluded.body,excluded.edited_at,excluded.mentions,excluded.reply_to,excluded.forwarded_from)
      returning id`;
    const removed = await tx`with src as (
        select * from jsonb_populate_recordset(null::organizer.passages,${parts}::text::jsonb)
      ), stale as (
        delete from organizer.images i where i.message_id in (select jsonb_array_elements_text(${ids}::text::jsonb)::bigint)
        and not exists (select from jsonb_to_recordset(${files}::text::jsonb) as f(message_id bigint,field_path text,attachment_id bigint)
          where (i.message_id,i.field_path,i.attachment_id)=(f.message_id,f.field_path,f.attachment_id))
        returning message_id,field_path
      ) delete from organizer.passages p
        where p.message_id in (select jsonb_array_elements_text(${ids}::text::jsonb)::bigint)
        and ((p.kind in ('embed','forwarded_snapshot') and not exists(select from src where (src.message_id,src.kind,src.field_path,src.body)=(p.message_id,p.kind,p.field_path,p.body)))
          or (p.kind='ocr' and (p.message_id,p.field_path) in (select * from stale))) returning p.message_id`;
    const added = await tx`insert into organizer.passages
      select s.* from jsonb_populate_recordset(null::organizer.passages,${parts}::text::jsonb) s
      where not exists (select from organizer.passages p where p.message_id=s.message_id and (s.kind,s.field_path,s.body)=(p.kind,p.field_path,p.body))
      returning message_id`;
    if (files !== "[]")
      await tx`insert into organizer.images(message_id,field_path,attachment_id)
      select * from jsonb_to_recordset(${files}::text::jsonb) as f(message_id bigint,field_path text,attachment_id bigint)
      on conflict do nothing`;
    if (changed.length || removed.length || added.length) await bump(tx);
    return changed.length;
  });
}

export async function forget(db: SQL, channel: string, id: string) {
  return db.begin(async (tx) => {
    await tx`delete from organizer.passages p using organizer.messages m
      where p.message_id=m.id and m.id=${id} and m.channel_id=${channel}`;
    const deleted =
      await tx`delete from organizer.messages where id=${id} and channel_id=${channel} returning id`;
    if (deleted.length) await bump(tx);
    return deleted.length;
  });
}
