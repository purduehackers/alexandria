import { test, expect } from "bun:test";

import { evaluate } from "./benchmark.ts";

test("the first K distinct sources count per query", () => {
  const result = evaluate("a\t1\na\t2\nb\t1\nc\t3\n", "a\t1\na\t1\nb\t1\na\t2\n", 2);
  if (result.isErr()) return expect.unreachable();
  expect(result.value).toMatchObject({ found: 3, expected: 4, total: 3, complete: 2, empty: 1 });
});

test("an empty run still counts every reference", () => {
  const result = evaluate("a\t1\na\t2", "", 1);
  if (result.isErr()) return expect.unreachable();
  expect(result.value).toMatchObject({ expected: 2, complete: 0, empty: 1 });
});

test("unanswerable queries cannot earn completeness credit", () => {
  const result = evaluate("a\t-\nb\t-", "a\t1", 1);
  if (result.isErr()) return expect.unreachable();
  expect(result.value).toMatchObject({ expected: 0, total: 0, extra: 1 });
  expect(result.value.output).toContain("n/a (0/0)");
});

test("reject contradictory judgments and malformed rows even beyond K", () => {
  for (const gold of ["", "a\t1\na\t1", "a\t1\na\t-", "a\t-\na\t1", "a\t\t2"])
    expect(evaluate(gold, "", 1).isErr()).toBe(true);
  for (const tail of ["a\t-", "b\t1", "a\t2\t3", "a\t"])
    expect(evaluate("a\t1", "a\t1\n" + tail, 1).isErr()).toBe(true);
  expect(evaluate("a\t1", "", 0).isErr()).toBe(true);
});
