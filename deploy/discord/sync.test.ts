import { expect, mock, spyOn, test } from "bun:test";

import { DiscordAPIError } from "@discordjs/rest";
import { Result, panic } from "better-result";
import { MessageReferenceType, MessageType, type APIMessage } from "discord-api-types/v10";

import { createReader, imageUrl, readImage } from "./ocr.ts";
import { project, images } from "./projection.ts";
import { advance, boundary, confirmedMissing } from "./review.ts";
import { labels, originalSvg, raster } from "./svg.ts";
import { discover, discordScope, inScope } from "./sync.ts";

test("advance uses the largest snowflake even when a page arrives in reverse order", () => {
  const base = 10n ** 18n;
  const page = [{ id: String(base + 1n) }, { id: String(base) }];
  expect(advance(String(base - 1n), page)).toBe(String(base + 1n));
  expect(advance(String(base - 1n), page.reverse())).toBe(String(base + 1n));
  expect(advance("8", [])).toBe("8");
  expect(() => advance("9", [{ id: "9" }])).toThrow("Stalled message cursor");
});

function sample(): APIMessage {
  const author = {
    id: "3",
    username: "alice",
    global_name: "Alice",
    discriminator: "0",
    avatar: "avatar",
  };
  const common = {
    attachments: [],
    timestamp: "2026-12-01T00:00:00Z",
    edited_timestamp: "2026-12-02T00:00:00Z",
    type: MessageType.Default,
    mentions: [{ ...author, id: "4" }],
    mention_roles: [],
  };
  return {
    ...common,
    author,
    tts: false,
    pinned: false,
    mention_everyone: false,
    id: "9007199254740993",
    channel_id: "2",
    content: "my comment",
    embeds: [{ title: "linked page", fields: [{ name: "name", value: "body" }] }],
    message_reference: { type: MessageReferenceType.Forward, message_id: "5", channel_id: "6" },
    message_snapshots: [
      { message: { ...common, content: "quoted text", embeds: [{ description: "quoted link" }] } },
    ],
  };
}

test("forwarded text and embeds stay separate from what the poster wrote", () => {
  const { row, passages } = project(sample());
  expect(row.body).toBe("my comment");
  expect(row.mentions).toEqual(["4"]);
  expect(row.forwarded_from).toBe("5");
  expect(row.reply_to).toBeUndefined();
  expect(passages.map((p) => [p.kind, p.field_path, p.body])).toEqual([
    ["embed", "embeds[0].title", "linked page"],
    ["embed", "embeds[0].fields[0].name", "name"],
    ["embed", "embeds[0].fields[0].value", "body"],
    ["forwarded_snapshot", "message_snapshots[0].message.content", "quoted text"],
    ["forwarded_snapshot", "message_snapshots[0].message.embeds[0].description", "quoted link"],
  ]);
});

test("a reply points to the original without ingesting it again", () => {
  const m = sample();
  m.type = MessageType.Reply;
  m.message_reference = { message_id: "8", channel_id: "2" };
  m.message_snapshots = [];
  m.mentions = [];
  const { row } = project(m);
  expect(row.reply_to).toBe("8");
  expect(row.forwarded_from).toBeUndefined();
  expect(row.mentions).toBeUndefined();
});

test("only a direct Discord unknown-message error confirms a deletion", () => {
  const error = (status: number, code: number) =>
    new DiscordAPIError({ code, message: "test" }, code, status, "GET", "https://discord.com", {});
  expect(confirmedMissing(error(404, 10_008))).toBe(true);
  expect(confirmedMissing(error(403, 50_001))).toBe(false);
  expect(confirmedMissing(error(404, 10_003))).toBe(false);
  expect(confirmedMissing(error(429, 10_008))).toBe(false);
  expect(confirmedMissing(new Error("timeout"))).toBe(false);
});

test("the rolling cutoff is seven days before the run, using Discord snowflakes", () => {
  const value = boundary(new Date("2026-12-25T05:01:02.345Z"));
  const cutoff = Result.try(() => Number(BigInt(value) >> 22n) + 1_420_070_400_000);
  expect(cutoff.isOk() && cutoff.value).toBe(Date.parse("2026-12-18T05:01:02.345Z"));
});

test("image identity follows the actual attachment and its original field", () => {
  const msg = sample();
  const a = {
    id: "123",
    filename: "scan.png",
    size: 512,
    url: "",
    proxy_url: "https://media.discordapp.net/attachments/1/123/scan.png?ex=123",
  };
  msg.attachments = [{ ...a, filename: "note.txt" }, a];
  for (const { message } of msg.message_snapshots ?? [])
    message.attachments = [{ ...a, id: "234" }];
  expect(images(msg).map((i) => [i.attachment_id, i.field_path])).toEqual([
    ["123", "attachments[1]"],
    ["234", "message_snapshots[0].message.attachments[0]"],
  ]);
  expect(imageUrl(a).searchParams.get("ex")).toBe("123");
  expect(() => imageUrl({ ...a, id: "2" })).toThrow();
  expect(() =>
    imageUrl({ ...a, proxy_url: "https://example.org/attachments/1/123/a.png" }),
  ).toThrow();
});
test("OCR reads a drawing without embedded text using bundled English data", async () => {
  // Draw HELLO with strokes so the fixture needs neither local fonts nor Discord.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="160">
    <rect width="500" height="160" fill="white"/>
    <path fill="none" stroke="black" stroke-width="12" d="
      M50 30v100M50 80h60M110 30v100
      M200 35h-60v90h60 M140 80h55
      M230 30v95h60 M315 30v95h60
      M420 35h10Q455 35 455 60v40Q455 125 430 125h-10Q395 125 395 100V60Q395 35 420 35Z"/>
  </svg>`;
  const engine = await createReader();
  const download = spyOn(globalThis, "fetch").mockResolvedValue(new Response(svg));
  try {
    expect(
      await readImage(engine, {
        id: "2",
        filename: "drawing.svg",
        size: svg.length,
        url: "https://cdn.discordapp.com/attachments/1/2/drawing.svg",
        proxy_url: "",
      }),
    ).toBe("HELLO");
  } finally {
    download.mockRestore();
    engine.destroy();
  }
}, 30_000);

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

test("SVG labels exclude scripts and decorative metadata", async () => {
  expect(
    labels(
      "<svg><style>.a{}</style><defs><text>hidden</text></defs><text>A &amp; <tspan>B</tspan></text><text>C</text><script>ignored</script></svg>",
    ),
  ).toBe("A & B\nC");
  expect(() => labels("<!DOCTYPE svg><svg/>")).toThrow();
  const a = {
    id: "123",
    filename: "draw.svg",
    size: 300,
    url: "https://cdn.discordapp.com/attachments/1/123/draw.svg",
    proxy_url: "",
  };
  expect(originalSvg(a).hostname).toBe("cdn.discordapp.com");
  expect(() => originalSvg({ ...a, id: "456" })).toThrow();
  expect(() => originalSvg({ ...a, url: "https://example.com/attachments/1/123/a.svg" })).toThrow();
  const bytes = await raster(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><path d="M1 1L99 2L99 80Z"/></svg>',
  );
  expect(Array.from(bytes.slice(0, 4))).toEqual([137, 80, 78, 71]);
});

test("legacy SVG 1.1 labels and large viewports fit the same conversion", async () => {
  expect(
    labels(
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg><text>Caption</text></svg>',
    ),
  ).toBe("Caption");
  const bytes = await raster(
    '<svg xmlns="http://www.w3.org/2000/svg" width="3671" height="4282"><path d="M1 1L99 2L99 80Z"/></svg>',
  );
  expect(new DataView(bytes.buffer, bytes.byteOffset).getUint32(20)).toBe(2048);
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
