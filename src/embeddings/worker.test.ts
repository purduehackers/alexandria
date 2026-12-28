import { expect, test } from "bun:test";

import { Result } from "better-result";

import { prepare } from "./indexing.ts";
import { checkSpace, digest, dimension, model, revision } from "./space.ts";
import { run } from "./worker.ts";

test("rejects a connection without verified TLS", async () => {
  expect((await run("postgresql://localhost/db?sslmode=disable")).isErr()).toBe(true);
});

test("refuses to mix a different recipe into existing vectors", () => {
  const spec = { model, revision, dimensions: dimension, recipe: "q8/cls/l2/512/exact-utf8/v1" };
  expect(checkSpace(spec).isOk()).toBe(true);
  for (const change of [
    { model: "other" },
    { revision: "unknown" },
    { dimensions: 512 },
    { recipe: "other" },
  ]) {
    expect(checkSpace({ ...spec, ...change }).isErr()).toBe(true);
  }
  expect(checkSpace().isErr()).toBe(true);
});

test("binds each output to the exact input and rejects corrupted or incomplete batches", async () => {
  const texts = [" first", "channel\n👋"];
  const inputs = texts.map((content) => ({ hash: digest(content), content }));
  const encode = async (batch: string[]) => {
    expect(batch).toEqual(texts);
    return Result.ok(["[1]", "[2]"]);
  };
  const rows = await prepare(inputs, encode);
  expect(rows.isOk() && rows.value).toEqual([
    { hash: digest(" first"), embedding: "[1]" },
    { hash: digest("channel\n👋"), embedding: "[2]" },
  ]);
  expect((await prepare([{ hash: digest("x"), content: "y" }], encode)).isErr()).toBe(true);
  expect((await prepare(Array(257).fill(inputs[0]), encode)).isErr()).toBe(true);
  expect((await prepare(inputs, async () => Result.ok([]))).isErr()).toBe(true);
});
