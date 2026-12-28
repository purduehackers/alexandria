/** @fileoverview Discover configured channels and threads, then reconcile them under one guild lock. */

import { API } from "@discordjs/core/http-only";
import { DiscordAPIError, REST } from "@discordjs/rest";
import { Result, panic } from "better-result";
import type { SQL } from "bun";
import { ChannelType } from "discord-api-types/v10";

import { database } from "../database/connection.ts";
import { discover, discordScope, type Channel, type Scope } from "./channels.ts";
import { createReader } from "./ocr.ts";
import { boundary, compare, recognize, review, scan, stats } from "./review.ts";
import { raster } from "./svg.ts";

async function knownChannels(db: SQL) {
  const rows = await db<{ id: string }[]>`select id::text from organizer.channels
    union select distinct channel_id::text from organizer.messages`;
  return new Set(rows.map((r) => r.id));
}

async function labelsFor(db: SQL, selected: Map<string, Channel>) {
  const labels = JSON.stringify(
    [...selected.values()].map((c) => ({
      id: c.id,
      name: c.name ?? c.id,
      parent_id: c.parent_id && selected.has(c.parent_id) ? c.parent_id : undefined,
    })),
  );
  await db`insert into organizer.channels as c
    select * from jsonb_populate_recordset(null::organizer.channels,${labels}::text::jsonb)
    on conflict(id) do update set name=excluded.name,parent_id=excluded.parent_id
    where (c.name,c.parent_id) is distinct from (excluded.name,excluded.parent_id)`;
}

async function update(api: API, db: SQL, config: Scope) {
  const started = new Date();
  const known = await knownChannels(db);
  const selected = await discover(api, known, config);
  await labelsFor(db, selected);
  console.info("Organizer inventory", {
    selected: selected.size,
    added: [...selected.keys()].filter((id) => !known.has(id)).length,
    outsideInventory: [...known].filter((id) => !selected.has(id)).length,
  });
  const checkpoints = await db<
    { id: string; last: string }[]
  >`select channel_id::text as id,max(id)::text as last
    from organizer.messages group by channel_id`;
  const last = new Map(checkpoints.map((c) => [c.id, c.last]));
  const counts = stats();
  const scope = new Set<string>();
  const cutoff = boundary(started);
  for (const c of selected.values()) {
    if (c.type === ChannelType.GuildForum || c.type === ChannelType.GuildMedia) continue;
    scope.add(c.id);
    const cursor = last.get(c.id) ?? "0";
    const recent = compare(cursor, cutoff) > 0;
    if (!recent && c.last_message_id && compare(c.last_message_id, cursor) <= 0) continue;
    const scanned = await Result.tryPromise(() =>
      scan(api, db, c.id, { after: recent ? cutoff : cursor }, counts),
    );
    if (scanned.isOk()) counts.scanned++;
    else {
      const error = scanned.error.cause;
      if (!(error instanceof DiscordAPIError)) panic("Discord scan failed");
      console.warn("Discord scan failed", error.code);
      counts.failed++;
    }
  }
  await review(api, db, scope, cutoff, counts);
  console.info("Organizer sync", counts);
  if (!counts.failed) await db`update organizer.archive set last_scan=${started}`;
  await recognize(api, db, scope, counts, started.getTime() + 700_000);
  console.info("Organizer OCR", {
    text: counts.ocr,
    empty: counts.empty,
    errors: counts.ocrErrors,
  });
  if (counts.failed || counts.ocrErrors) panic("Incomplete scan");
}

async function sync() {
  const config = discordScope(Bun.env);
  const token = Bun.env.DISCORD_BOT_TOKEN;
  if (!token) panic("Check worker credentials");
  const connection = await database(Bun.env.ORGANIZER_DATABASE_URL, "job");
  if (connection.isErr()) panic("Check database configuration");
  await using pool = connection.value;
  using db = await pool.reserve();
  const [lock] = await db<
    { ok: boolean }[]
  >`select pg_try_advisory_lock(${config.guild}::bigint) as ok`;
  if (!lock?.ok) {
    console.info("Organizer sync already running");
    return;
  }
  const api = new API(new REST({ globalRequestsPerSecond: 15, timeout: 15_000 }).setToken(token));
  await update(api, db, config);
}

if (import.meta.main) {
  const result = await Result.tryPromise(async () => {
    if (Bun.argv[2] === "--probe") {
      const engine = await createReader();
      engine.destroy();
      await raster(
        '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
      );
      console.info("OCR ready.");
      return;
    }
    await sync();
  });
  if (result.isErr()) {
    console.error("Discord sync incomplete.");
    process.exitCode = 1;
  }
}
