import { test, expect } from "bun:test";

import { command, encode, vectors } from "./client.ts";
import { dimension, digest, model, revision, weightHash, prefix } from "./space.ts";

const items = ["café\n😊"];

function payload(value: number) {
  const bytes = Buffer.alloc(dimension * 4);
  bytes.writeFloatLE(value, 0);
  return {
    model,
    revision,
    dimension,
    weightHash,
    device: "cpu",
    dtype: "q8",
    pooling: "cls",
    rows: 1,
    mode: "query",
    queryPrefix: prefix,
    inputSha256: digest(JSON.stringify(items)),
    data: bytes.toString("base64"),
    sha256: digest(bytes),
  };
}

test("vector receipts bind exact input, dimensions, weights, mode and bytes", () => {
  const good = payload(1);
  expect(vectors(items, "query", good).isOk()).toBe(true);
  expect(vectors(["cafe"], "query", good).isErr()).toBe(true);
  expect(vectors(items, "document", good).isErr()).toBe(true);
  for (const patch of [
    { revision: "other" },
    { weightHash: "wrong" },
    { dimension: 768 },
    { rows: 2 },
    { queryPrefix: "" },
    { data: "" },
    { sha256: "broken" },
  ])
    expect(vectors(items, "query", { ...good, ...patch }).isErr()).toBe(true);
});

test("reject nonfinite or unnormalized vectors even when the digest matches", () => {
  for (const value of [NaN, Infinity, 0, 0.5])
    expect(vectors(items, "query", payload(value)).isErr()).toBe(true);
});

test("local and SSH encoders isolate environment and escape paths", () => {
  const cfg = {
    ALEXANDRIA_RUNTIME: "/bin/bun",
    ALEXANDRIA_ENCODER: "/a b/c'd.ts",
    ALEXANDRIA_DATABASE_URL: "private",
  };
  const local = command(cfg, "document"),
    remote = command({ ...cfg, ALEXANDRIA_HOST: "me@work" }, "query");
  if (local.isErr() || remote.isErr()) return expect.unreachable();
  expect(local.value.cmd).toEqual([
    "/bin/bun",
    "--no-env-file",
    cfg.ALEXANDRIA_ENCODER,
    "document",
  ]);
  expect(remote.value.cmd.at(-1)).toContain("'" + "/a b/c'\"'\"'d.ts'");
  expect(remote.value.env).not.toHaveProperty("ALEXANDRIA_DATABASE_URL");
});

test("invalid batches fail before starting the encoder", async () => {
  for (const inputs of [[], [" "], Array<string>(257).fill("x")])
    expect((await encode({}, inputs, "document")).isErr()).toBe(true);
});
