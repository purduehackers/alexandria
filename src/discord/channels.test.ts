import { expect, mock, test } from "bun:test";

import { DiscordAPIError } from "@discordjs/rest";
import { panic } from "better-result";

import { discover, discordScope, inScope } from "./channels.ts";

test("configuration requires an explicit guild and scope, with valid database IDs", () => {
  const guild = { DISCORD_GUILD_ID: "1" };
  expect(() => discordScope({ DISCORD_CATEGORY_IDS: "2" })).toThrow("DISCORD_GUILD_ID");
  expect(() => discordScope(guild)).toThrow("DISCORD_CATEGORY_IDS");
  for (const bad of ["0", "02", "2,", "x", String(2n ** 63n)]) {
    expect(() => discordScope({ ...guild, DISCORD_CHANNEL_IDS: bad })).toThrow(
      "DISCORD_CHANNEL_IDS",
    );
  }
  expect(() =>
    discordScope({ ...guild, DISCORD_CATEGORY_IDS: "3", DISCORD_ARCHIVE_CATEGORY_ID: "3" }),
  ).toThrow("Archive overflow");
  const config = discordScope({ ...guild, DISCORD_CATEGORY_IDS: "2, 3, 2" });
  expect([...config.categories]).toEqual(["2", "3"]);
  expect(inScope({ type: 0, id: "9" }, new Set(["9"]), config)).toBe(false);
});

test("follow known parents into archive overflow without including siblings", () => {
  const config = discordScope({
    DISCORD_GUILD_ID: "1",
    DISCORD_CATEGORY_IDS: "2",
    DISCORD_ARCHIVE_CATEGORY_ID: "3",
  });
  const known = new Set(["4"]);
  const channel = { type: 0, id: "4", parent_id: "3" };
  expect(inScope(channel, known, config)).toBe(true);
  expect(inScope({ ...channel, id: "5" }, known, config)).toBe(false);
  expect(inScope({ ...channel, parent_id: "6" }, known, config)).toBe(false);
  expect(inScope({ ...channel, id: "7", parent_id: "2" }, known, config)).toBe(true);
});

test("standalone feeds exclude their siblings and discussion threads", async () => {
  const config = discordScope({ DISCORD_GUILD_ID: "1", DISCORD_CHANNEL_IDS: "3,5" });
  const feed = { id: "3", type: 5, parent_id: "2" };
  const unexpected = async () => {
    return panic("Unexpected thread lookup");
  };
  const api = {
    guilds: {
      getChannels: async (guild: string) => {
        expect(guild).toBe("1");
        return [feed, { ...feed, id: "4" }, { ...feed, id: "5", type: 0 }];
      },
      getActiveThreads: async () => ({ threads: [{ id: "6", type: 11, parent_id: feed.id }] }),
    },
    channels: { getArchivedThreads: unexpected, getJoinedPrivateArchivedThreads: unexpected },
  };
  const selected = await discover(api, new Set(), config);
  expect([...selected.keys()]).toEqual(["3", "5"]);
});

test("categories include active and archived threads, with joined-only fallback", async () => {
  const config = discordScope({ DISCORD_GUILD_ID: "1", DISCORD_CATEGORY_IDS: "2" });
  const parent = { id: "3", type: 0, parent_id: "2" };
  const api = {
    guilds: {
      getChannels: async () => [{ id: "2", type: 4 }, parent],
      getActiveThreads: async () => ({ threads: [{ id: "4", type: 11, parent_id: "3" }] }),
    },
    channels: {
      getArchivedThreads: async (id: string, kind: string, query: { before?: string }) => {
        expect(id).toBe(parent.id);
        if (kind === "private")
          return mock<() => Promise<never>>().mockRejectedValue(
            new DiscordAPIError(
              { code: 50_001, message: "test" },
              50_001,
              403,
              "GET",
              "https://discord.com",
              {},
            ),
          )();
        if (query.before) {
          expect(query.before).toBe("2026-01-01T00:00:00Z");
          return { threads: [{ id: "6", type: 11, parent_id: "3" }], has_more: false };
        }
        return {
          threads: [
            {
              id: "5",
              type: 11,
              parent_id: "3",
              thread_metadata: { archive_timestamp: "2026-01-01T00:00:00Z" },
            },
          ],
          has_more: true,
        };
      },
      getJoinedPrivateArchivedThreads: async () => ({
        threads: [{ id: "7", type: 11, parent_id: "3" }],
        has_more: false,
      }),
    },
  };
  expect([...(await discover(api, new Set(), config)).keys()]).toEqual(["3", "4", "5", "6", "7"]);
  const absent = discordScope({ DISCORD_GUILD_ID: "1", DISCORD_CATEGORY_IDS: "8" });
  await expect(discover(api, new Set(), absent)).rejects.toThrow("Missing configured category");
});
