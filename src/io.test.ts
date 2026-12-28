import { test, expect } from "bun:test";

import { dimension, digest, model, revision, weightHash, prefix } from "../deploy/bge/index.ts";
import { images, project } from "../deploy/discord/projection.ts";
import { evaluate } from "./benchmark.ts";
import { database, request } from "./core.ts";
import { command, encode, vectors } from "./encoder.ts";
import { parsePage, preview } from "./import.ts";
import { handle, validToken } from "./server.ts";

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
test("the API accepts only the five read operations", () => {
  for (const action of ["search", "discover", "lexical", "context", "related"])
    expect(request.safeParse({ action, value: "12" }).success).toBe(true);
  for (const action of ["preview", "import", "sync", "status", "context", "related"])
    expect(request.safeParse({ action, value: "abc" }).success).toBe(false);
  expect(request.safeParse({ action: "search", value: "12", file: "input" }).success).toBe(false);
});
async function postStatus(extra: Record<string, string>, body = "{}") {
  const req = new Request("http://localhost/search", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test",
      "content-length": String(Buffer.byteLength(body)),
      ...extra,
    },
  });
  return (await handle(req, "test", {})).status;
}
test("server authenticates requests before parsing JSON", async () => {
  expect(validToken("")).toBe(false);
  expect(validToken("hello\nworld")).toBe(false);
  for (const authorization of ["", "Bearer fail", "Bearer test, Bearer test"])
    expect(await postStatus({ authorization }, "{")).toBe(401);
  expect(await postStatus({}, "{")).toBe(400);
  expect(await postStatus({}, '{"action":"sync","value":"x"}')).toBe(400);
});
test("reject oversized, ambiguous or non-JSON requests", async () => {
  expect(await postStatus({ "content-length": "4097" })).toBe(413);
  expect(await postStatus({ "transfer-encoding": "chunked" })).toBe(400);
  expect(await postStatus({ "content-type": "text/plain" })).toBe(415);
  expect(await postStatus({ "content-length": "1,2" })).toBe(400);
});
test("database setup rejects URLs with unverified TLS", async () => {
  expect(
    (await database({ ALEXANDRIA_DATABASE_URL: "postgres://localhost/x?sslmode=disable" })).isErr(),
  ).toBe(true);
});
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
