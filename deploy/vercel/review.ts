import type { API } from "@discordjs/core/http-only";
import { DiscordAPIError } from "@discordjs/rest";
import type { SQL } from "bun";
import { RESTJSONErrorCodes } from "discord-api-types/v10";

import { createReader, images, readImage } from "./ocr.ts";
import { bump, forget, save } from "./store.ts";

// Snowflakes are stored as signed PostgreSQL bigint values.
export const maxId = 2n ** 63n - 1n;

export function advance(after: string, page: { id: string }[]) {
  const max = page.reduce((id, m) => (BigInt(m.id) > BigInt(id) ? m.id : id), after);
  if (max === after && page.length) throw new Error("Stalled message cursor");
  return max;
}

export function confirmedMissing(error: unknown) {
  return (
    error instanceof DiscordAPIError &&
    error.status === 404 &&
    error.code === RESTJSONErrorCodes.UnknownMessage
  );
}

async function exact(api: API, channel: string, id: string) {
  try {
    return await api.channels.getMessage(channel, id);
  } catch (error) {
    if (!confirmedMissing(error)) throw error;
    return undefined;
  }
}

export function boundary(started: Date) {
  return String((BigInt(started.getTime() - 7 * 86_400_000) - 1_420_070_400_000n) << 22n);
}

export function stats() {
  return {
    scanned: 0,
    changed: 0,
    deleted: 0,
    failed: 0,
    reviewed: 0,
    ocr: 0,
    empty: 0,
    ocrErrors: 0,
  };
}
type Stats = ReturnType<typeof stats>;

// Discord may return [] for missing history permission. Only a second, single-message
// lookup reporting Unknown Message can remove an original and its derived passages.
export async function scan(
  api: API,
  db: SQL,
  channel: string,
  range: { after: string; through?: string },
  counts: Stats,
) {
  let { after, through } = range;
  for (;;) {
    const page = await api.channels.getMessages(channel, { limit: 100, after });
    const high = advance(after, page);
    const end =
      page.length === 100 && (!through || BigInt(high) < BigInt(through))
        ? high
        : (through ?? String(maxId));
    const expected = await db<{ id: string }[]>`select id::text from organizer.messages
      where channel_id=${channel} and id>${after} and id<=${end}`;
    const live = new Set(page.map((m) => m.id));
    const found = page.filter((m) => BigInt(m.id) <= BigInt(end));
    for (const { id } of expected) {
      if (live.has(id)) continue;
      const current = await exact(api, channel, id);
      if (current) found.push(current);
      else counts.deleted += await forget(db, channel, id);
    }
    if (found.length) counts.changed += await save(db, found);
    if (page.length < 100 || (through && BigInt(high) >= BigInt(through))) return;
    after = high;
  }
}

// Revisit one bounded slice of older messages each hour, including quiet threads.
export async function review(api: API, db: SQL, scope: Set<string>, cutoff: string, counts: Stats) {
  const ids = JSON.stringify([...scope]);
  const older = await db<
    { channel: string; id: string }[]
  >`select m.channel_id::text as channel,m.id::text as id
    from organizer.messages m cross join organizer.archive a
    where (m.channel_id,m.id)>(a.review_channel,a.review_message) and m.id<=${cutoff}
    and m.channel_id in (select jsonb_array_elements_text(${ids}::text::jsonb)::bigint)
    order by m.channel_id,m.id limit 12000`;
  let offset = 0;
  while (offset < older.length && counts.reviewed < 120) {
    const first = older[offset];
    if (!first) break;
    let tail = first;
    const limit = offset + 100;
    while (offset < limit && older[offset]?.channel === first.channel) {
      tail = older[offset++] ?? tail;
    }
    try {
      await scan(
        api,
        db,
        first.channel,
        { after: String(BigInt(first.id) - 1n), through: tail.id },
        counts,
      );
    } catch (error) {
      if (!(error instanceof DiscordAPIError)) throw error;
      counts.failed++;
      console.warn("History check failed", first.channel, error.code);
    }
    counts.reviewed++;
  }
  const last = offset === older.length && offset < 12_000 ? undefined : older[offset - 1];
  await db`update organizer.archive set review_channel=${last?.channel ?? "0"},review_message=${last?.id ?? "0"}`;
}

export async function recognize(
  api: API,
  db: SQL,
  scope: Set<string>,
  counts: Stats,
  deadline: number,
) {
  const ids = JSON.stringify([...scope]);
  const jobs = await db<
    { id: string; channel: string }[]
  >`select i.message_id::text as id,m.channel_id::text as channel
    from organizer.images i join organizer.messages m on m.id=i.message_id
    where not i.done and i.attempts<3 and m.channel_id in (select jsonb_array_elements_text(${ids}::text::jsonb)::bigint)
    group by i.message_id,m.channel_id order by min(i.attempts),i.message_id desc limit 60`;
  if (!jobs.length) return;
  const engine = await createReader();
  try {
    for (const { channel, id } of jobs) {
      if (Date.now() >= deadline) break;
      const m = await exact(api, channel, id);
      if (!m) {
        counts.deleted += await forget(db, channel, id);
        continue;
      }
      counts.changed += await save(db, [m]);
      const pending = await db<{ field_path: string }[]>`select field_path from organizer.images
        where message_id=${id} and not done and attempts<3`;
      for (const { field_path, source } of images(m)) {
        if (Date.now() >= deadline) return;
        if (!pending.some((p) => p.field_path === field_path)) continue;
        let text: string;
        try {
          text = await readImage(engine, source);
        } catch {
          counts.ocrErrors++;
          await db`update organizer.images set attempts=attempts+1 where message_id=${id}
            and field_path=${field_path} and attachment_id=${source.id}`;
          continue;
        }
        await db.begin(async (tx) => {
          const current = await tx`update organizer.images set done=true where message_id=${id}
            and field_path=${field_path} and attachment_id=${source.id} and not done returning message_id`;
          if (!current.length) return;
          if (!text) {
            counts.empty++;
            return;
          }
          await tx`insert into organizer.passages(message_id,kind,field_path,body)
            values (${id},'ocr',${field_path},${text})`;
          await bump(tx);
          counts.ocr++;
        });
      }
    }
  } finally {
    engine.destroy();
  }
}
