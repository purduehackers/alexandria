import { expect, test } from "bun:test";

import { decodeRows, identify } from "./reader.ts";
import { rowLimit } from "./select.ts";

test("raw rows without driver metadata retain verified message and passage links", () => {
  const id = "1300000000000000001";
  const original = { id, channel: "200", body: "Room A" };
  for (const name of ["id", "message_id"]) {
    const header = Buffer.from(JSON.stringify([name, "body", "note", "note"]));
    const decoded = decodeRows([
      [header, Buffer.from(id), Buffer.from(original.body), null, Buffer.from("ok")],
      [null, Buffer.from(id), Buffer.from("Room B"), null, null],
    ]);
    if (decoded.isErr()) return expect.unreachable("Expected two rows");
    const { columns, rows, more } = decoded.value;
    expect(columns).toEqual([name, "body", "note", "note"]);
    expect(rows[0]).toEqual([id, original.body, null, "ok"]);
    const page = identify(columns, rows, [original], more);
    expect(page.rows[0]?.source).toEqual({ id, channel: "200" });
    expect(page.rows[1]?.source).toBeUndefined();
  }
});

test("raw pages reject invalid headers and keep the row limit", () => {
  for (const first of [null, Buffer.from("invalid"), Buffer.from("[1]"), Buffer.from("[]")])
    expect(decodeRows([[first, null]]).isErr()).toBe(true);
  const records = Array.from({ length: rowLimit + 1 }, (_, index) => [
    index === 0 ? Buffer.from('["value"]') : null,
    Buffer.from(String(index)),
  ]);
  const decoded = decodeRows(records);
  if (decoded.isErr()) return expect.unreachable("Expected a bounded page");
  expect(decoded.value.rows).toHaveLength(rowLimit);
  expect(decoded.value.more).toBe(true);
  const empty = decodeRows([], ["body"]);
  expect(empty.isOk() && empty.value.columns).toEqual(["body"]);
});
