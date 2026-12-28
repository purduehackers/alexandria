/** @fileoverview Check dispatch and provenance with synthetic rows. PostgreSQL owns TIN and vector scoring. */
import { test, expect, spyOn } from "bun:test";

import { SQL } from "bun";

import { context, lexical } from "./queries.ts";
import { collect, neighbors } from "./retrieve.ts";

const scope = { channels: ["11", "12"], cutoff: "2026-09-23T12:00:00Z" };

test("the two TIN plans bind the same message filters before selecting the best passage", () => {
  const { sql, params } = lexical(
    "field",
    ["teal corkboard", "[teal corkboard]"],
    {
      author: "21",
      channel: "11",
      mentions: "41",
      kind: "ocr",
      since: "2026-09-20",
      until: "2026-09-22",
      sort: "old",
    },
    scope,
  );
  expect(params).toEqual([
    "{11,12}",
    scope.cutoff,
    "11",
    "21",
    "41",
    "2026-09-20T00:00:00Z",
    "2026-09-22T00:00:00Z",
    "ocr",
    "teal corkboard",
    "[teal corkboard]",
  ]);
  for (const clause of [
    "m.edited_at <= ",
    "m.mentions @>",
    "m.sent_at >= ",
    "m.sent_at < ",
    "p.kind = ",
    "p.body ==> ",
  ]) {
    expect(sql.split(clause)).toHaveLength(3);
  }
  expect(sql).not.toContain("teal");
  expect(sql).toContain("ORDER BY m.sent_at, m.id LIMIT");
});

test("independent winning fields keep their paths and share one original read", async () => {
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe")
    .mockReturnValueOnce(db`SELECT '10' AS id, 'body' AS kind, '' AS path`)
    .mockReturnValueOnce(db`SELECT '10' AS id, 'ocr' AS kind, 'attachments[1]' AS path`)
    .mockReturnValueOnce(db`SELECT '10' AS id, 'title' AS kind, '' AS path`)
    .mockReturnValueOnce(db`SELECT '10' AS id`);
  const pool = await collect(db, "teal corkboard", {}, "vector");
  expect(pool.matches).toEqual([
    { lane: "body", id: "10", kind: "body", path: "", rank: 1 },
    { lane: "field", id: "10", kind: "ocr", path: "attachments[1]", rank: 1 },
    { lane: "dense", id: "10", kind: "title", path: "", rank: 1 },
  ]);
  expect(reads.mock.calls.at(-1)?.[1]).toEqual(["{10}"]);
  expect(pool.posts).toHaveLength(1);
});

test("filter-only leads bypass both lexical search and the question vector", async () => {
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe").mockReturnValueOnce(db`SELECT '1' AS id WHERE 0`);
  const pool = await collect(db, "teal corkboard", { author: "31", sort: "new" }, "vector");
  expect(pool.matches).toHaveLength(0);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(reads.mock.calls[0]?.[1]).toEqual(["31"]);
  expect(reads.mock.calls[0]?.[0]).toContain("ORDER BY m.sent_at DESC, m.id DESC LIMIT");
});

test("a targeted text lead replaces the initial terms and vector", async () => {
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe").mockReturnValueOnce(db`SELECT '1' AS id WHERE 0`);
  await collect(db, "teal corkboard", { text: "receipt", kind: "body" }, "vector");
  expect(reads).toHaveBeenCalledTimes(1);
  expect(reads.mock.calls[0]?.[1]).toEqual(["receipt"]);
});

test("open does not surface a seed absent from the allowed originals", async () => {
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe").mockReturnValueOnce(db`SELECT '1' AS id WHERE 0`);
  const pool = await collect(db, "teal corkboard", { open: "10" }, undefined, scope);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(pool.matches).toHaveLength(0);
  expect(pool.posts).toHaveLength(0);
});

test("a narrow scope can recover live hashes outside the global prefix", async () => {
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe")
    .mockReturnValueOnce(db`SELECT '1' AS id WHERE 0`)
    .mockReturnValueOnce(db`SELECT '1' AS id, 'body' AS kind, '' AS path`)
    .mockReturnValueOnce(db`SELECT '1' AS id`);
  const pool = await collect(db, "what is it", {}, "vector", scope);
  expect(pool.matches.map((x) => x.id)).toEqual(["1"]);
  expect(reads.mock.calls[1]?.[0]).toContain("input_hash IN (SELECT input_hash FROM eligible)");
  expect(reads.mock.calls.at(-1)?.[1]).toEqual(["{1}", "{11,12}", scope.cutoff]);
});

test("context applies the same cutoff to the anchor, references and both time windows", async () => {
  const { sql, params } = context(["10", "10", "20"], scope);
  expect(params).toEqual(["{10,20}", "{11,12}", scope.cutoff]);
  expect(sql.match(/m\.edited_at <= /gu)).toHaveLength(6);
  await using db = new SQL("sqlite://:memory:");
  using reads = spyOn(db, "unsafe").mockReturnValueOnce(db`
    SELECT '30' AS id, '10' AS anchor, 'reference' AS lane
    UNION ALL SELECT '40','20','neighbor'
    UNION ALL SELECT '50','10','neighbor'`);
  const links = await neighbors(db, ["10", "20"], scope);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(links.map((x) => [x.anchor, x.rank])).toEqual([
    ["10", 1],
    ["20", 1],
    ["10", 2],
  ]);
});
