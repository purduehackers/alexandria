import { test, expect } from "bun:test";

import { request } from "./search/request.ts";
import { handle, validToken } from "./server.ts";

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
