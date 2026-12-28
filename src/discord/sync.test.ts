import { expect, test } from "bun:test";

import { DiscordAPIError } from "@discordjs/rest";
import { Result } from "better-result";
import { MessageReferenceType, MessageType, type APIMessage } from "discord-api-types/v10";

import { imageUrl } from "./ocr.ts";
import { project, images } from "./projection.ts";
import { advance, boundary, confirmedMissing } from "./review.ts";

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
