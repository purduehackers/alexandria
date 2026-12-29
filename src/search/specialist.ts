/** @fileoverview Give the organizer specialist the existing retrieval tools and a bounded SQL reader. */
import { Result } from "better-result";
import { z } from "zod";

import { agentBody, reject, RequestFailure } from "../agent-http.ts";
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

export const sqlText = z.string().trim().min(1).max(12_288);
export const semanticText = z.string().trim().min(1).max(400);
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
    value: sqlText,
    semantic: semanticText.optional(),
  }),
]);
export type ArchiveInput = z.input<typeof input>;
export type ArchiveRead = typeof investigate;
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

/** Both transports use the same validation, reader and response limit. */
export async function dispatch(body: unknown, cfg: Settings, run = investigate) {
  const parsed = input.safeParse(body);
  if (!parsed.success) return Result.err(new RequestFailure({ status: 400 }));
  const response = await Result.tryPromise(() => run(parsed.data, cfg));
  if (response.isErr() || response.value.isErr())
    return Result.err(new RequestFailure({ status: 502 }));
  const value = response.value.value;
  return Result.ok(value.length > limit ? value.slice(0, limit - shorter.length) + shorter : value);
}

/** Wack checks the Discord organizer role before it uses this route. */
export async function handleQuery(req: Request, cfg: Settings, run = investigate) {
  const body = await agentBody(req, [cfg.ALEXANDRIA_WACK_TOKEN, cfg.ALEXANDRIA_WACK_V3_TOKEN]);
  if (body.isErr()) return reject(body.error.status);
  const response = await dispatch(body.value, cfg, run);
  if (response.isErr()) return reject(response.error.status);
  return Response.json({ result: response.value }, { headers: { "Cache-Control": "no-store" } });
}
