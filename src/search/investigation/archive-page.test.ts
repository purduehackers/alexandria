/** @fileoverview Exercise the stateless archive response without connecting to Discord or PostgreSQL. */
import { expect, test, spyOn } from "bun:test";

import { SQL } from "bun";

import { archivePage } from "./archive-page.ts";
import { cost } from "./display.ts";
import type { Post, Lead } from "./types.ts";

function post(id: string, body: string, authorId = "42"): Post {
  return {
    id,
    body,
    authorId,
    channelId: "123",
    channelName: "shop",
    username: "tester",
    displayName: "Test",
    sentAt: "2025-04-05T05:00:00Z",
    replyTo: null,
    forwardedFrom: null,
    fields: [],
    mentions: [],
  };
}

function sources(posts: Post[], lead: Lead = {}) {
  return {
    topic: { question: "Which cobalt fixture works?", lead, anchors: [] },
    pool: {
      posts,
      matches: posts.map(({ id }, i) => ({ id, rank: i + 1, lane: "body" as const })),
    },
  };
}

test("recover a firsthand report outside the first pool and omit the requesting bot's earlier exchanges", async () => {
  await using db = new SQL("sqlite://:memory:");
  const data = [
    post("1", "Old answer", "90"),
    post("2", "<@90> request"),
    post("3", "cobalt fixture proposed"),
    post("4", "cobalt fixture arrived"),
    post("5", "fixture delivered"),
  ];
  const recovered = post("6", "cobalt held for two weeks");
  const original = data[2]!;
  const records = [original, recovered, ...data.slice(0, 2)];
  const hits = records.map(({ id }) => ({ id, kind: "body", path: "" }));
  const calls: unknown[] = [];
  const reader = Object.assign(db, {
    async unsafe(_sql: string, params: string[]) {
      calls.push(params);
      return calls.length === 1 ? hits : records;
    },
  });
  const answer = await archivePage(reader, sources(data), "100", "90");
  expect(calls[0]).toEqual(["cobalt"]);
  expect(answer).toContain(recovered.body);
  expect(answer.match(/\[3\]/gu)).toHaveLength(1);
  expect(answer).not.toContain("Old answer");
  expect(answer).not.toContain("<@90>");
  expect(cost(answer)).toBeLessThanOrEqual(2680);
});

test("explicit reads keep the original, and constrained lookups never run a second search", async () => {
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe");
  const data = [
    post("1", "Old answer", "90"),
    post("2", "cobalt fixture proposed"),
    post("3", "cobalt fixture released"),
  ];
  const opened = await archivePage(db, sources(data.slice(0, 1), { open: "1" }), "100", "90");
  expect(opened).toContain("Old answer");
  expect(opened).toContain("https://discord.com/channels/100/123/1");
  const filtered = await archivePage(db, sources(data, { text: "cobalt" }), "100", "90");
  expect(filtered).not.toContain("Old answer");
  expect(filtered).toContain("released");
  expect(reads).not.toHaveBeenCalled();
});
