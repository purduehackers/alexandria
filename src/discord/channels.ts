/** @fileoverview Resolve the configured Discord scope before any messages enter the database. */
import { DiscordAPIError } from "@discordjs/rest";
import { Result, panic } from "better-result";
import { ChannelType } from "discord-api-types/v10";

import { id as validId } from "./message.ts";

/** Require an explicit channel scope. Keep identifiers as decimal strings. */
export function discordScope(env: Record<string, string | undefined>) {
  function id(key: string, raw: string) {
    const value = raw.trim();
    if (!validId(value)) panic(`Invalid Discord ID in ${key}`);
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

export type Scope = ReturnType<typeof discordScope>;

export type Channel = {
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
