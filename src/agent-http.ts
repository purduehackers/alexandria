/** @fileoverview Authenticate each agent transport before parsing a bounded JSON request. */
import { timingSafeEqual } from "node:crypto";

import { Result, TaggedError } from "better-result";

/** Keep internal errors and archive content out of HTTP error responses. */
export class RequestFailure extends TaggedError("RequestFailure")<{ status: number }> {}

function invalid(status: number) {
  return Result.err(new RequestFailure({ status }));
}

/** Private queries and authentication failures must bypass caches. */
export function reject(status: number) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (status === 405) headers.set("Allow", "POST");
  if (status === 401) headers.set("WWW-Authenticate", "Bearer");
  return new Response(undefined, { status, headers });
}

/**
 * Each endpoint supplies only the credentials that belong to its clients.
 * @see ../AGENTS.md#archive-access
 */
export async function agentBody(req: Request, credentials: (string | undefined)[]) {
  if (req.method !== "POST") return invalid(405);
  const supplied = Buffer.from(req.headers.get("authorization") ?? "");
  let configured = false;
  let authorized = false;
  for (const token of credentials) {
    if (!token || !/^[!-~]{32,1024}$/u.test(token)) continue;
    configured = true;
    const expected = Buffer.from("Bearer " + token);
    if (expected.length === supplied.length && timingSafeEqual(expected, supplied))
      authorized = true;
  }
  if (!configured) return invalid(503);
  if (!authorized) return invalid(401);
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return invalid(415);
  const length = req.headers.get("content-length") ?? "";
  if (!/^\d+$/u.test(length) || Number(length) > 32_768 || req.headers.has("transfer-encoding"))
    return invalid(413);
  const raw = await Result.tryPromise(() => req.text());
  if (raw.isErr() || Buffer.byteLength(raw.value) !== Number(length)) return invalid(400);
  const json = Result.try(() => JSON.parse(raw.value));
  if (json.isErr()) return invalid(400);
  return Result.ok<unknown>(json.value);
}
