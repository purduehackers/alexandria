/** @fileoverview Exercise account selection and the PostgreSQL boundary using synthetic profiles. */
import { expect, test } from "bun:test";

import { SQL } from "bun";

import { links } from "./links.ts";
import type { Post } from "./types.ts";

const scope = { channels: ["12", "13"], cutoff: "2026-06-05T07:00:00Z" };

function profile(actor: string, username: string, display: string, anchor = "") {
  return { actor, username, display, anchor };
}

const post: Post = {
  id: "41",
  channelId: "12",
  channelName: "instruments",
  authorId: "1",
  username: "bluebell",
  displayName: "Eli Spring",
  sentAt: "2026-06-05T06:00:00Z",
  body: "I go by Aspen. Ask <@!2> (Sage) about calibrating the dial.",
  mentions: ["2"],
  fields: [],
  replyTo: null,
  forwardedFrom: null,
};

function fixture(entries: ReturnType<typeof profile>[]) {
  const statements: { sql: string; params: string[] }[] = [];
  const archive = { generation: "first", entries };
  return Object.assign(new SQL("sqlite://:memory:"), {
    statements,
    archive,
    async unsafe(sql: string, params: string[]) {
      statements.push({ sql, params });
      if (sql.includes("FROM organizer.archive"))
        return [
          {
            generation: archive.generation,
            visible: archive.entries.map((entry) => entry.anchor),
            entries: params[1] === archive.generation ? [] : archive.entries,
          },
        ];
      return [
        { id: "81", lane: "identity", anchor: "41" },
        { id: "91", lane: "author", anchor: "" },
        { id: "83", lane: "identity", anchor: "41" },
      ];
    },
  });
}

test("a shared display name cannot identify an account, even with a channel filter", async () => {
  await using db = fixture([
    profile("1", "bluebell", "Eli Spring"),
    profile("2", "spruce", "Eli Stone"),
  ]);
  expect(
    await links(db, { question: "Who asked Eli?", lead: { channel: "13" }, anchors: [] }, scope),
  ).toEqual([]);
  expect(db.statements).toHaveLength(1);
  expect(db.statements[0]?.params).toContain(scope.cutoff);
  expect(db.statements[0]?.params).not.toContain("13");
});

test("reuse excludes learned names and stops at either a generation or a scope change", async () => {
  await using db = fixture([profile("1", "bluebell", "Eli Spring", "41")]);
  const topic = { question: "Who asked Eli?", lead: {}, anchors: [] };
  await links(db, { ...topic, anchors: [post] }, scope);
  expect(await links(db, { ...topic, question: "Who asked Aspen?" }, scope)).toEqual([]);
  expect(db.statements.at(-1)?.params[1]).toBe("first");
  expect(await links(db, topic, scope)).toHaveLength(3);
  db.archive.generation = "second";
  db.archive.entries.push(profile("2", "raven", "Eli Stone"));
  expect(await links(db, topic, scope)).toEqual([]);
  db.archive.entries.pop();
  expect(await links(db, topic, { ...scope, channels: ["12"] })).toHaveLength(3);
  expect(db.statements.at(-2)?.params[1]).toBe("");
  expect(
    await links(db, topic, { ...scope, channels: ["12"], cutoff: "2026-06-01T00:00:00Z" }),
  ).toHaveLength(3);
  expect(db.statements.at(-2)?.params[1]).toBe("");
});

test("a longer label owns its entire span and a historical spelling follows one account", async () => {
  await using db = fixture([
    profile("1", "bluebell", "Eli Spring"),
    profile("1", "night-flower", "Eli Spring"),
    profile("2", "spring", "Eli Stone"),
  ]);
  await links(db, { question: "Who asked ELI Spring?", lead: {}, anchors: [] });
  const params = db.statements[1]?.params;
  expect(params?.[1]).toBe("{1}");
  expect(params?.[2]).toContain('"bluebell"');
  expect(params?.[2]).toContain('"night flower"');
  expect(params?.[2]).not.toContain('"eli"');
});

test("a native reference survives ambiguous aliases, role tags and out-of-range numbers do not", async () => {
  await using db = fixture([
    profile("1", "bluebell", "Eli Spring"),
    profile("2", "spruce", "Eli Stone"),
  ]);
  await links(db, {
    question: "<@!2> <@&4> <#12> <@9223372036854775808> Eli",
    lead: {},
    anchors: [],
  });
  expect(db.statements[1]?.params[1]).toBe("{2}");
});

test("scope excludes both an unverified anchor and its learned alias", async () => {
  await using db = fixture([profile("1", "bluebell", "Eli Spring")]);
  expect(
    await links(db, { question: "Who asked Aspen?", lead: {}, anchors: [post] }, scope),
  ).toEqual([]);
  expect(db.statements).toHaveLength(1);
});

test("a first-person introduction and a tagged alias belong to different people", async () => {
  await using db = fixture([
    profile("1", "bluebell", "Eli Spring", "41"),
    profile("2", "chinook", "Emery"),
  ]);
  const hits = await links(
    db,
    { question: "Who calibrated the dial?", lead: { text: "Ask Sage" }, anchors: [post] },
    scope,
  );
  const query = db.statements[1];
  expect(query?.params[1]).toBe("{2,1}");
  expect(query?.params[2]).toContain('"aspen"');
  expect(query?.params[2]).toContain('"sage"');
  expect(query?.params[4]).toBe("{41}");
  expect(hits).toEqual([
    { id: "81", lane: "identity", anchor: "41", rank: 1 },
    { id: "91", lane: "author", rank: 1 },
    { id: "83", lane: "identity", anchor: "41", rank: 2 },
  ]);
});

test("all routes constrain the source before selection and bind UTC dates and field kind", async () => {
  await using db = fixture([]);
  await links(
    db,
    {
      question: "Who checked the dial?",
      lead: {
        author: "7",
        mentions: "8",
        channel: "12",
        since: "2026-04-01",
        until: "2026-06-06",
        kind: "ocr",
        text: "dial ] OR (!' ",
      },
      anchors: [],
    },
    scope,
  );
  const query = db.statements[1]!;
  expect(query.params).toContain("2026-04-01T00:00:00Z");
  expect(query.params).toContain("2026-06-06T00:00:00Z");
  expect(query.params).toContain("ocr");
  expect(query.params).toContain(scope.cutoff);
  expect(query.params).toContain("{12,13}");
  expect(query.sql).not.toContain("dial");
  for (const clause of [
    "m.channel_id =",
    "m.author_id =",
    "m.mentions @>",
    "m.sent_at >=",
    "m.sent_at <",
    "m.edited_at <=",
    "f.kind=",
  ])
    expect(query.sql.split(clause).length - 1).toBeGreaterThanOrEqual(4);
  expect(query.sql.indexOf("DISTINCT ON (id)")).toBeLessThan(query.sql.indexOf("LIMIT 300"));
  expect(query.sql).toContain("false AS intro");
});

test("newly observed names cannot override a conflicting profile", async () => {
  await using db = fixture([
    profile("1", "bluebell", "Eli Spring", "41"),
    profile("2", "chinook", "Emery"),
    profile("3", "aspen", "Sage"),
  ]);
  await links(db, { question: "Aspen and Sage", lead: {}, anchors: [post] }, scope);
  expect(db.statements[1]?.params[1]).toBe("{1,2}");
  expect(db.statements[1]?.params[2]).not.toContain('"aspen"');
  expect(db.statements[1]?.params[2]).not.toContain('"sage"');
});

test("a quotation cannot introduce its sender, and a reversed name tag can identify a person", async () => {
  await using db = fixture([profile("1", "bluebell", "Eli Spring", "41")]);
  const cited = {
    ...post,
    mentions: [],
    body: "> My name is Aspen\nSage (<@!2>) checked the dial.",
  };
  await links(db, { question: "What did Sage say?", lead: {}, anchors: [cited] }, scope);
  expect(db.statements[1]?.params[1]).toBe("{2,1}");
  expect(db.statements[1]?.params[2]).not.toContain('"aspen"');
  expect(db.statements[1]?.params[2]).toContain('"sage"');
});

test("a direct read, empty scope or excluded channel cannot start a profile scan", async () => {
  await using db = fixture([]);
  const topic = { question: "Who checked the dial?", lead: {}, anchors: [post] };
  expect(await links(db, { ...topic, lead: { around: "41" } }, scope)).toEqual([]);
  expect(await links(db, { ...topic, lead: { open: "41" } }, scope)).toEqual([]);
  expect(await links(db, { ...topic, lead: { channel: "14" } }, scope)).toEqual([]);
  expect(await links(db, topic, { ...scope, channels: [] })).toEqual([]);
  expect(db.statements).toHaveLength(0);
});

test("large mention lists cannot remove a speaker or exceed the per-query account bound", async () => {
  await using db = fixture([profile("1", "bluebell", "Eli Spring", "41")]);
  const many = {
    ...post,
    body: "The dial",
    mentions: Array.from({ length: 80 }, (_, i) => String(i + 30)),
  };
  await links(db, { question: "Who calibrated the dial?", lead: {}, anchors: [many] }, scope);
  const actors = db.statements[1]?.params[1]?.slice(1, -1).split(",");
  expect(actors).toHaveLength(16);
  expect(actors?.at(0)).toBe("1");
});
