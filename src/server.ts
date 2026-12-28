/** @fileoverview Serve read-only search over authenticated loopback HTTP. */
import { timingSafeEqual } from "node:crypto";

import { Result } from "better-result";

import { settings, type Settings } from "./config.ts";
import { request } from "./search/request.ts";
import { search } from "./search/search.ts";

function reject(status: number, error: string) {
  return Response.json({ error }, { status });
}

/** Reject control characters and empty credentials. */
export function validToken(token: string) {
  return /^[!-~]{1,1024}$/u.test(token);
}

/** Authenticate before reading the body. Never pass import or sync to the engine. */
export async function handle(req: Request, token: string, cfg: Settings) {
  const path = URL.parse(req.url)?.pathname;
  if (path === "/health" && req.method === "GET") return Response.json({ ok: true });
  if (path !== "/search" || req.method !== "POST") return reject(404, "Unknown endpoint");
  const expected = Buffer.from("Bearer " + token),
    actual = Buffer.from(req.headers.get("authorization") ?? "");
  if (!validToken(token) || actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return reject(401, "Bearer token required");
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return reject(415, "Expected application/json");
  const len = req.headers.get("content-length");
  if (!len) return reject(411, "Expected Content-Length");
  if (!/^\d+$/u.test(len) || req.headers.has("transfer-encoding"))
    return reject(400, "Invalid request");
  if (Number(len) > 4096) return reject(413, "Body exceeds 4096 bytes");
  const body = await Result.tryPromise(async () => req.json());
  if (body.isErr()) return reject(400, "Invalid request");
  const query = request.safeParse(body.value);
  if (!query.success) return reject(400, "Invalid query");
  const result = await search(cfg, query.data);
  if (result.isErr()) return reject(502, "Archive search failed");
  return Response.json({ result: result.value }, { headers: { "Cache-Control": "no-store" } });
}
if (import.meta.main) {
  const token = Bun.env.ALEXANDRIA_API_TOKEN ?? "",
    port = Number(Bun.env.ALEXANDRIA_PORT ?? 8787);
  if (!validToken(token) || !Number.isInteger(port) || port < 1 || port > 65_535) {
    console.error("Set ALEXANDRIA_API_TOKEN and a valid port.");
    process.exitCode = 1;
  } else {
    const cfg = await settings();
    const started = Result.try(() =>
      Bun.serve({
        hostname: Bun.env.ALEXANDRIA_BIND === "0.0.0.0" ? "0.0.0.0" : "127.0.0.1",
        port,
        maxRequestBodySize: 4096,
        development: false,
        idleTimeout: 180,
        fetch: (req) => handle(req, token, cfg),
        error: () => reject(500, "Search failed"),
      }),
    );
    if (started.isErr()) {
      console.error("Could not bind the local search API.");
      process.exitCode = 1;
    } else console.info(`Listening on ${started.value.url.href}`);
  }
}
