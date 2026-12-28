/** @fileoverview Give the organizer specialist the existing retrieval tools and a bounded SQL reader. */
import { timingSafeEqual } from "node:crypto";

import { Result } from "better-result";
import { z } from "zod";

import { failure, type Settings } from "../config.ts";
import { database } from "../database/connection.ts";
import { query, type Page } from "../database/reader.ts";
import { id, snowflake } from "../discord/message.ts";
import { encodeQuery } from "../embeddings/client.ts";
import { registry } from "../embeddings/space.ts";
import { archivePage } from "./investigation/archive-page.ts";
import { investigate as sources } from "./investigation/investigate.ts";
import { lead, question } from "./investigation/lead.ts";
import { request } from "./request.ts";
import { search } from "./search.ts";

const input = z.union([
  request,
  z.strictObject({
    action: z.literal("investigate"),
    value: question,
    lead: lead.default({}),
    botId: snowflake.optional(),
  }),
  z.strictObject({
    action: z.literal("sql"),
    value: z.string().trim().min(1).max(12_288),
    semantic: z.string().trim().min(1).max(400).optional(),
  }),
]);
type Input = z.output<typeof input>;
const limit = 24_000;
const shorter = "\nSome results omitted. Narrow the query.";

/** Keep whole rows and build links only for text that the database reader verified. */
export function renderPage(page: Page, guild: string) {
  let result = JSON.stringify(["source", ...page.columns]);
  if (result.length > limit - shorter.length) return "Select fewer columns.";
  let omitted = page.more;
  for (const { source, cells } of page.rows) {
    const url = source
      ? `https://discord.com/channels/${guild}/${source.channel}/${source.id}`
      : "";
    const line = "\n" + JSON.stringify([url, ...cells]);
    if (result.length + line.length > limit - shorter.length) {
      omitted = true;
    } else result += line;
  }
  return omitted ? result + shorter : result;
}

function embed(text: string) {
  return encodeQuery(process.cwd(), text);
}

/** Do not fall back to the capture or indexing credentials. */
async function investigate(q: Input, cfg: Settings) {
  const url = cfg.ALEXANDRIA_READER_DATABASE_URL;
  const guild = cfg.ALEXANDRIA_GUILD_ID ?? "";
  if (!url || !id(guild)) return Result.err(failure("Reader unavailable."));
  if (q.action === "investigate") {
    const initial = Object.keys(q.lead).length === 0;
    const encoding = initial ? await embed(q.value) : undefined;
    if (encoding && encoding.isErr()) return Result.err(encoding.error);
    const vector = encoding?.isOk() ? encoding.value[0] : undefined;
    const connection = await database(url);
    if (connection.isErr()) return connection;
    await using reader = connection.value;
    return reader.begin("ISOLATION LEVEL REPEATABLE READ READ ONLY", async (tx) => {
      if (initial) {
        const ready = await registry(tx);
        if (ready.isErr()) return Result.err(failure("Embedding space unavailable."));
      }
      const found = await sources(tx, q.value, q.lead, undefined, vector);
      return Result.ok(await archivePage(tx, found, guild, q.botId));
    });
  }
  if (q.action !== "sql")
    return search({ ALEXANDRIA_DATABASE_URL: url, ALEXANDRIA_GUILD_ID: guild }, q, embed);
  const encoded = q.semantic ? await embed(q.semantic) : undefined;
  if (encoded && encoded.isErr()) return Result.err(encoded.error);
  const pool = await database(url, "agent");
  if (pool.isErr()) return pool;
  await using db = pool.value;
  const response = await query(db, q.value, encoded?.isOk() ? encoded.value[0] : undefined);
  if (response.isErr()) return Result.ok(response.error.message);
  return Result.ok(renderPage(response.value, guild));
}

function reject(status: number) {
  return new Response(undefined, { status, headers: { "Cache-Control": "no-store" } });
}

/** Authenticate the server before parsing input or opening a database connection. */
export async function handleQuery(req: Request, cfg: Settings, run = investigate) {
  if (req.method !== "POST") return reject(405);
  const supplied = Buffer.from(req.headers.get("authorization") ?? "");
  let configured = false;
  let authorized = false;
  for (const token of [cfg.ALEXANDRIA_WACK_TOKEN, cfg.ALEXANDRIA_WACK_V3_TOKEN]) {
    if (!token || !/^[!-~]{32,1024}$/u.test(token)) continue;
    configured = true;
    const expected = Buffer.from("Bearer " + token);
    if (expected.length === supplied.length && timingSafeEqual(expected, supplied))
      authorized = true;
  }
  if (!configured) return reject(503);
  if (!authorized) return reject(401);
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return reject(415);
  const length = req.headers.get("content-length") ?? "";
  if (!/^\d+$/u.test(length) || Number(length) > 32_768 || req.headers.has("transfer-encoding"))
    return reject(413);
  const raw = await Result.tryPromise(() => req.text());
  if (raw.isErr() || Buffer.byteLength(raw.value) !== Number(length)) return reject(400);
  const json = Result.try(() => JSON.parse(raw.value));
  if (json.isErr()) return reject(400);
  const parsed = input.safeParse(json.value);
  if (!parsed.success) return reject(400);
  const response = await Result.tryPromise(() => run(parsed.data, cfg));
  if (response.isErr() || response.value.isErr()) return reject(502);
  const value = response.value.value;
  const result = value.length > limit ? value.slice(0, limit - shorter.length) + shorter : value;
  return Response.json({ result }, { headers: { "Cache-Control": "no-store" } });
}
