/** @fileoverview Discover configured channels and threads, then reconcile them under one guild lock. */

import { API } from "@discordjs/core/http-only";
import { DiscordAPIError, REST } from "@discordjs/rest";
import { Result, panic } from "better-result";
import { SQL } from "bun";
import { ChannelType } from "discord-api-types/v10";

import { createReader } from "./ocr.ts";
import { boundary, maxId, compare, recognize, review, scan, stats } from "./review.ts";
import { raster } from "./svg.ts";

/** Require an explicit channel scope. Keep identifiers as decimal strings. */
export function discordScope(env: Record<string, string | undefined>) {
  function id(key: string, raw: string) {
    const value = raw.trim();
    if (!/^[1-9]\d{0,18}$/.test(value) || compare(value, maxId) > 0)
      panic(`Invalid Discord ID in ${key}`);
    return value;
  }
  function list(key: string) {
    const raw = env[key]?.trim();
    return new Set(raw ? raw.split(",").map((value) => id(key, value)) : []);
  }
  const guild = id("DISCORD_GUILD_ID", env.DISCORD_GUILD_ID ?? "");
  const categories = list("DISCORD_CATEGORY_IDS");
  const channels = list("DISCORD_CHANNEL_IDS");
  if (!categories.size && !channels.size) panic("Set DISCORD_CATEGORY_IDS or DISCORD_CHANNEL_IDS");
  const archive = env.DISCORD_ARCHIVE_CATEGORY_ID?.trim();
  const overflow = archive ? id("DISCORD_ARCHIVE_CATEGORY_ID", archive) : undefined;
  if (overflow && categories.has(overflow))
    panic("Archive overflow cannot also be a full category");
  return { guild, categories, channels, overflow };
}

type Scope = ReturnType<typeof discordScope>;

type Channel = {
  id: string;
  type: ChannelType;
  parent_id?: string | null;
  name?: string | null;
  last_message_id?: string | null;
  thread_metadata?: { archive_timestamp: string };
};

type ThreadQuery = { limit: number; before?: string };
type ThreadPage = { threads: Channel[]; has_more?: boolean };
type DiscoveryAPI = {
  guilds: {
    getChannels(guild: string): Promise<Channel[]>;
    getActiveThreads(guild: string): Promise<ThreadPage>;
  };
  channels: {
    getArchivedThreads(
      id: string,
      kind: "public" | "private",
      query: ThreadQuery,
    ): Promise<ThreadPage>;
    getJoinedPrivateArchivedThreads(id: string, query: ThreadQuery): Promise<ThreadPage>;
  };
};

async function archived(api: DiscoveryAPI, parent: string, kind: "public" | "private" | "joined") {
  const result: Channel[] = [];
  let before: string | undefined;
  for (;;) {
    const query = { limit: 100, ...(before && { before }) };
    const page =
      kind === "joined"
        ? await api.channels.getJoinedPrivateArchivedThreads(parent, query)
        : await api.channels.getArchivedThreads(parent, kind, query);
    result.push(...page.threads);
    if (!page.has_more) return result;
    const tail = result.at(-1);
    const next = kind === "joined" ? tail?.id : tail?.thread_metadata?.archive_timestamp;
    if (!next || next === before) panic("Stalled thread cursor");
    before = next;
  }
}

async function threads(api: DiscoveryAPI, parent: Channel) {
  const { type, id } = parent;
  if (type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice) return [];
  const all = await archived(api, id, "public");
  if (type === ChannelType.GuildText) {
    const restricted = await Result.tryPromise(() => archived(api, id, "private"));
    if (restricted.isOk()) all.push(...restricted.value);
    else {
      const error = restricted.error.cause;
      if (!(error instanceof DiscordAPIError && error.status === 403))
        panic("Cannot read archived threads");
      all.push(...(await archived(api, id, "joined")));
    }
  }
  return all;
}

/** Follow known parents into the overflow category without adding unrelated siblings. */
export function inScope(c: Channel, known: ReadonlySet<string>, scope: Scope) {
  return (
    scope.categories.has(c.parent_id ?? "") ||
    (scope.overflow !== undefined && c.parent_id === scope.overflow && known.has(c.id))
  );
}

async function knownChannels(db: SQL) {
  const rows = await db<{ id: string }[]>`select id::text from organizer.channels
    union select distinct channel_id::text from organizer.messages`;
  return new Set(rows.map((r) => r.id));
}

/** Include active and archived threads for categories, and only the named standalone feeds. */
export async function discover(api: DiscoveryAPI, known: ReadonlySet<string>, scope: Scope) {
  const { guild, categories } = scope;
  const channels: Channel[] = await api.guilds.getChannels(guild);
  if (
    channels.filter((c) => c.type === ChannelType.GuildCategory && categories.has(c.id)).length !==
    categories.size
  )
    panic("Missing configured category");
  const parents = channels.filter((c) => inScope(c, known, scope));
  const selected = new Map(parents.map((c) => [c.id, c]));
  const active = await api.guilds.getActiveThreads(guild);
  for (const t of active.threads) {
    if ("parent_id" in t && selected.has(t.parent_id ?? "")) selected.set(t.id, t);
  }
  for (let i = 0; i < parents.length; i += 4) {
    const pages = await Promise.all(parents.slice(i, i + 4).map((c) => threads(api, c)));
    for (const t of pages.flat()) if (selected.has(t.parent_id ?? "")) selected.set(t.id, t);
  }
  // Add standalone feeds after thread discovery. Only categories opt into threads.
  for (const id of scope.channels) {
    const feed = channels.find((c) => c.id === id);
    if (feed && feed.type !== ChannelType.GuildCategory) selected.set(feed.id, feed);
    else console.warn("Configured channel unavailable", id);
  }
  return selected;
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
  const url = URL.parse(Bun.env.ORGANIZER_DATABASE_URL ?? "");
  if (
    !token ||
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    panic("Check worker credentials");
  url.searchParams.delete("sslrootcert");
  await using pool = new SQL(url.href, {
    max: 1,
    connectionTimeout: 12,
    idleTimeout: 0,
    tls: { rejectUnauthorized: true, serverName: url.hostname },
  });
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
