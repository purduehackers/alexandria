/** @fileoverview Reconcile Discord pages without treating inaccessible channels as deleted records. */

import type { API } from "@discordjs/core/http-only";
import { DiscordAPIError } from "@discordjs/rest";
import { Result, panic } from "better-result";
import type { SQL } from "bun";
import { RESTJSONErrorCodes } from "discord-api-types/v10";

import { createReader, readImage } from "./ocr.ts";
import { images } from "./projection.ts";
import { bump, forget, save } from "./store.ts";

export const maxId = "9223372036854775807";

/** Compare positive canonical decimal IDs without losing bits to floating point. */
export function compare(a: string, b: string) {
  return a.length - b.length || a.localeCompare(b);
}

/** Reject a stalled cursor before it can repeat a page. */
export function advance(after: string, page: { id: string }[]) {
  const max = page.reduce((id, m) => (compare(m.id, id) > 0 ? m.id : id), after);
  if (max === after && page.length) panic("Stalled message cursor");
  return max;
}

/** Only Discord error 10008 on an individual lookup confirms deletion. */
export function confirmedMissing(error: unknown) {
  return (
    error instanceof DiscordAPIError &&
    error.status === 404 &&
    error.code === RESTJSONErrorCodes.UnknownMessage
  );
}

async function exact(api: API, channel: string, id: string) {
  const lookup = await Result.tryPromise(() => api.channels.getMessage(channel, id));
  if (lookup.isOk()) return Result.ok(lookup.value);
  if (confirmedMissing(lookup.error.cause)) return Result.ok(undefined);
  if (lookup.error.cause instanceof DiscordAPIError) return Result.err(lookup.error.cause);
  panic("Cannot verify message");
}

/** Compute the seven-day Discord snowflake cutoff. */
export function boundary(started: Date) {
  const cutoff = Result.try(() =>
    String((BigInt(started.getTime() - 7 * 86_400_000) - 1_420_070_400_000n) << 22n),
  );
  if (cutoff.isErr()) panic("Invalid clock");
  return cutoff.value;
}

/** Count partial results separately from confirmed changes. */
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

/** Check missing messages individually. Discord can return an empty page when history permissions change. */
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
      page.length === 100 && (!through || compare(high, through) < 0)
        ? high
        : (through ?? String(maxId));
    const expected = await db<{ id: string }[]>`select id::text from organizer.messages
      where channel_id=${channel} and id>${after} and id<=${end}`;
    const live = new Set(page.map((m) => m.id));
    const found = page.filter((m) => compare(m.id, end) <= 0);
    for (const { id } of expected) {
      if (live.has(id)) continue;
      const verified = await exact(api, channel, id);
      if (verified.isErr()) {
        counts.failed++;
        console.warn("Cannot verify message", verified.error.code);
        continue;
      }
      const current = verified.value;
      if (current) found.push(current);
      else counts.deleted += await forget(db, channel, id);
    }
    if (found.length) counts.changed += await save(db, found);
    if (page.length < 100 || (through && compare(high, through) >= 0)) return;
    after = high;
  }
}

/** Revisit a bounded slice of older messages, including quiet threads. */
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
    const checked = await Result.tryPromise(async () =>
      scan(
        api,
        db,
        first.channel,
        { after: String(BigInt(first.id) - 1n), through: tail.id },
        counts,
      ),
    );
    if (checked.isErr()) {
      const error = checked.error.cause;
      if (!(error instanceof DiscordAPIError)) panic("History check failed");
      counts.failed++;
      console.warn("History check failed", error.code);
    }
    counts.reviewed++;
  }
  const last = offset === older.length && offset < 12_000 ? undefined : older[offset - 1];
  await db`update organizer.archive set review_channel=${last?.channel ?? "0"},review_message=${last?.id ?? "0"}`;
}

/** Refresh attachment URLs and commit the text only if the image identity still matches. */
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
  const failures = new Map<string, number>();
  function recordFailure(reason: string) {
    counts.ocrErrors++;
    failures.set(reason, (failures.get(reason) ?? 0) + 1);
  }
  const engine = await createReader();
  try {
    for (const { channel, id } of jobs) {
      if (Date.now() >= deadline) break;
      const verified = await exact(api, channel, id);
      if (verified.isErr()) {
        recordFailure(`discord-${verified.error.code}`);
        continue;
      }
      const m = verified.value;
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
        const recognized = await readImage(engine, source);
        if (recognized.isErr()) {
          recordFailure(recognized.error.message);
          await db`update organizer.images set attempts=attempts+1 where message_id=${id}
            and field_path=${field_path} and attachment_id=${source.id}`;
          continue;
        }
        const text = recognized.value;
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
    if (failures.size) console.info("Image failures", Object.fromEntries(failures));
    engine.destroy();
  }
}
