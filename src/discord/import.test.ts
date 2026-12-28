import { test, expect } from "bun:test";

import { parsePage, preview } from "./import.ts";
import { images, project } from "./projection.ts";
const post = {
  id: "2",
  channel_id: "1",
  type: 19,
  timestamp: "2024-10-27T12:00:00Z",
  author: { id: "9", username: "ada", global_name: "Ada" },
  content: "Café\u001b　💡",
  mentions: [{ id: "5" }],
  embeds: [{ description: "text", url: "https://private" }],
  attachments: [],
  message_reference: { message_id: "8" },
};
const forwarded = {
  ...post,
  type: 0,
  message_reference: { type: 1, message_id: "8" },
  message_snapshots: [
    {
      message: {
        content: "quote",
        embeds: [{ title: "title" }],
        attachments: [{ id: "4", filename: "image.jpg", url: "https://private" }],
      },
    },
  ],
};

test("a reply keeps the author, target and mentions", () => {
  const { row } = project(post);
  expect(row.reply_to).toBe("8");
  expect(row.author_id).toBe("9");
  expect(row.mentions).toEqual(["5"]);
  expect(row.forwarded_from).toBeUndefined();
});
test("forwarded text and image IDs retain their original field paths", () => {
  const page = parsePage([forwarded], "1");
  if (page.isErr()) return expect.unreachable();
  const { row, passages } = project(forwarded);
  expect(row.forwarded_from).toBe("8");
  expect(passages[2]?.field_path).toBe("message_snapshots[0].message.embeds[0].title");
  expect(images(forwarded)[0]).toMatchObject({
    attachment_id: "4",
    field_path: "message_snapshots[0].message.attachments[0]",
  });
  expect(preview(page.value, "1")).toContain(
    "Messages 1 · Linked passages 3 · Attachments 1 · Images 1",
  );
});
test("preview omits signed URLs and terminal controls", () => {
  const page = parsePage([forwarded], "1");
  if (page.isErr()) return expect.unreachable();
  const text = preview(page.value, "1");
  for (const term of ["Café 💡", "Ada (@ada)", "Forwarded from 8", "Forwarded text · quote"])
    expect(text).toContain(term);
  expect(text).not.toContain("private");
  expect(text).not.toContain("\u001b");
});
test("reject cross-channel, duplicate and structurally incomplete imports", () => {
  for (const data of [
    [post, post],
    [{ ...post, channel_id: "3" }],
    [{ ...post, id: "0" }],
    [{}],
    {},
  ])
    expect(parsePage(data, "1").isErr()).toBe(true);
});
