import { expect, test } from "bun:test";

import { Result } from "better-result";

import { identify } from "../database/reader.ts";
import { compile } from "../database/select.ts";
import { handleQuery, renderPage } from "./specialist.ts";

const token = "s".repeat(40);
const credentials = { ALEXANDRIA_WACK_TOKEN: token };
const sample = { action: "investigate", value: "Who proposed the workshop?" };
function send(input: unknown, key = token) {
  const body = JSON.stringify(input);
  return new Request("https://test.invalid/api/query", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)),
      authorization: "Bearer " + key,
    },
  });
}

test("authenticate before parsing content and keep worker credentials out of the reader", async () => {
  const req = send(sample, "x".repeat(40));
  expect((await handleQuery(req, credentials)).status).toBe(401);
  expect(req.bodyUsed).toBe(false);
  expect((await handleQuery(send(sample), {})).status).toBe(503);
  expect(
    (
      await handleQuery(send(sample), {
        ...credentials,
        ALEXANDRIA_DATABASE_URL: "postgres://example.test",
      })
    ).status,
  ).toBe(502);
  expect(
    (await handleQuery(send({ ...sample, lead: { open: "1", author: "2" } }), credentials)).status,
  ).toBe(400);
  expect((await handleQuery(send({ ...sample, token }), credentials)).status).toBe(400);
  expect(
    (await handleQuery(send({ ...sample, value: "x".repeat(33_000) }), credentials)).status,
  ).toBe(413);
});

test("each Wack deployment can authenticate and retire its credential independently", async () => {
  const next = "v".repeat(48);
  const current = { ALEXANDRIA_WACK_V3_TOKEN: next };
  const both = { ...credentials, ...current };
  const read = async () => Result.ok("synthetic");
  for (const key of [token, next])
    expect((await handleQuery(send(sample, key), both, read)).status).toBe(200);
  expect((await handleQuery(send(sample, next), current, read)).status).toBe(200);
  expect((await handleQuery(send(sample), current, read)).status).toBe(401);
  expect((await handleQuery(send(sample, next), credentials, read)).status).toBe(401);
  for (const key of ["", "short", "a ".repeat(24), "a".repeat(1025), "x".repeat(48)]) {
    const req = send(sample, key);
    expect((await handleQuery(req, both, read)).status).toBe(401);
    expect(req.bodyUsed).toBe(false);
  }
});

test("a malformed deployment credential grants no access and leaves the other active", async () => {
  const read = async () => Result.ok("synthetic");
  for (const key of ["", "short", "a a".repeat(16), "a".repeat(1025)]) {
    const invalid = { ALEXANDRIA_WACK_V3_TOKEN: key };
    const both = { ...credentials, ...invalid };
    expect((await handleQuery(send(sample, key), invalid, read)).status).toBe(503);
    expect((await handleQuery(send(sample, key), both, read)).status).toBe(401);
    expect((await handleQuery(send(sample), both, read)).status).toBe(200);
  }
});

test("the API accepts compact, anchored, OCR, keyword and vector requests without caching", async () => {
  for (const input of [
    sample,
    { ...sample, botId: "123", lead: { anchors: ["15", "16"], text: "workshop" } },
    { ...sample, lead: { kind: "ocr", all: ["Café"] } },
    { action: "lexical", value: "fixture" },
    { action: "sql", value: "SELECT * FROM nearest", semantic: "workshop" },
  ]) {
    const res = await handleQuery(send(input), credentials, async () => Result.ok("synthetic"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const data = await Result.tryPromise(() => res.json());
    expect(data.isOk() && data.value).toEqual({ result: "synthetic" });
  }
});

test("only exact original text with the corresponding ID receives its canonical source", () => {
  const page = identify(
    ["id", "body"],
    [
      ["12", "proposal"],
      ["12", "edited"],
      ["13", "proposal"],
      ["12", ""],
    ],
    [{ id: "12", channel: "200", body: "proposal" }],
    false,
  );
  const output = renderPage(page, "100");
  expect(output.match(/https:\/\/discord.com\/channels\/100\/200\/12/gu)).toHaveLength(1);
  expect(page.rows.slice(1).every((row) => !row.source)).toBe(true);
  const large = renderPage(
    { columns: ["body"], rows: [{ cells: ["x".repeat(25_000)] }], more: false },
    "100",
  );
  expect(large).toContain("omitted");
  expect(large.length).toBeLessThanOrEqual(24_000);
});

test("scope accepts unqualified TIN and CTEs and binds nearest only with a query embedding", async () => {
  const text =
    "WITH hits AS (SELECT id,body FROM organizer.messages WHERE body ==> 'supply' ORDER BY tin.score(ctid) DESC LIMIT 3) SELECT * FROM hits";
  expect((await compile(text)).isOk()).toBe(true);
  expect((await compile("SELECT * FROM nearest")).isErr()).toBe(true);
  expect((await compile("SELECT * FROM nearest", true)).isOk()).toBe(true);
  expect(
    (
      await compile(
        "SELECT m.id,m.body FROM messages m JOIN channels c ON m.channel_id=c.id WHERE c.name='café'",
      )
    ).isOk(),
  ).toBe(true);
});

test("reject writes, chained statements, unsupported calls, scope escapes and invalid syntax", async () => {
  for (const sql of [
    "UPDATE messages SET body='bad'",
    "SELECT 1; DELETE FROM channels",
    "SELECT * INTO copy FROM messages",
    "WITH a AS (DELETE FROM messages RETURNING *) SELECT * FROM a",
    "SELECT * FROM messages FOR UPDATE",
    "SELECT * FROM pg_catalog.pg_class",
    "SELECT * FROM organizer.archive",
    "SELECT * FROM alexandria.embeddings",
    "SELECT * FROM (SELECT * FROM pg_roles) p",
    "SELECT * FROM messages UNION SELECT * FROM pg_roles",
    "SELECT pg_sleep(1)",
    "SELECT current_setting('role')",
    "SELECT 1::regclass",
    "WITH RECURSIVE a AS (SELECT 1) SELECT * FROM a",
    "SELECT '\0'",
    "SELECT ".repeat(2000),
  ])
    expect((await compile(sql)).isErr()).toBe(true);
});
