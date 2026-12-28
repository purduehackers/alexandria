/** @fileoverview Run independent retrieval lists and read cited originals from PlanetScale. */
import { Result } from "better-result";
import type { SQL } from "bun";

import { type Settings, type Failure, failure } from "../config.ts";
import { withDatabase } from "../database/connection.ts";
import { id } from "../discord/message.ts";
import { encode } from "../embeddings/client.ts";
import { registry, space } from "../embeddings/space.ts";
import { citation, timeline, type Row } from "./citations.ts";
import { Discovery } from "./discovery.ts";
import { plans } from "./keywords.ts";
import { BODY, FIELD, SEED, DENSE, CONTEXT } from "./queries.ts";
import { append, fuse, render, candidateLimit } from "./rank.ts";
import { type Query } from "./request.ts";

async function keywords(db: SQL, sql: string, queries: string[]) {
  const seen = new Map<string, Row>();
  for (const plan of queries) {
    const rows = await db.unsafe<Row[]>(sql, [plan, candidateLimit]).values();
    append(rows, seen);
    if (seen.size === candidateLimit) break;
  }
  return [...seen.values()];
}

async function dense(db: SQL, vector: string, seed = "0") {
  const fetchRows = (n: number) =>
    db.unsafe<Row[]>(DENSE, [vector, space, n, seed, candidateLimit]).values();
  const rows = await fetchRows(candidateLimit * 2);
  return rows.length === candidateLimit ? rows : await fetchRows(0);
}

type Embed = (text: string) => Promise<Result<string[], Failure>>;

async function ranked(db: SQL, embed: Embed, guild: string, text: string, hybrid: boolean) {
  const queries = plans(text);
  if (!queries.length && !hybrid)
    return Result.err(failure("Include a keyword or quote a phrase."));
  const semantic = async () => {
    if (!hybrid) return Result.ok<Row[]>([]);
    const encoded = await embed(text);
    if (encoded.isErr()) return Result.err(encoded.error);
    return Result.ok(await dense(db, encoded.value[0]!));
  };
  const [body, field, near] = await Promise.all([
    keywords(db, BODY, queries),
    keywords(db, FIELD, queries),
    semantic(),
  ]);
  if (near.isErr()) return near;
  return Result.ok(fuse([...body, ...field, ...near.value].map((row) => citation(row, guild))));
}

async function execute(db: SQL, cfg: Settings, { action, value }: Query, embed: Embed) {
  const guild = cfg.ALEXANDRIA_GUILD_ID ?? "";
  if (!id(guild)) return Result.err(failure("Set ALEXANDRIA_GUILD_ID."));
  if (action === "context") {
    const context = await db.unsafe<Row[]>(CONTEXT, [value]).values();
    return timeline(
      context.map((row) => citation(row, guild)),
      value,
    );
  }
  if (action !== "lexical") {
    const ready = await registry(db);
    if (ready.isErr()) return ready;
  }
  if (action === "related") {
    const [row] = await db.unsafe<[string][]>(SEED, [value, space]).values();
    if (!row?.[0]) return Result.err(failure("No indexed message body for that ID."));
    return Result.ok(
      render(fuse((await dense(db, row[0], value)).map((item) => citation(item, guild)))),
    );
  }
  if (action === "discover") {
    const state = new Discovery(value);
    for (let q = state.next(); q; q = state.next()) {
      const hits = await ranked(db, embed, guild, q, state.searches.length === 0);
      if (hits.isErr()) return hits;
      state.record(hits.value);
    }
    return Result.ok(state.report());
  }
  const hits = await ranked(db, embed, guild, value, action === "search");
  return hits.isErr() ? hits : Result.ok(render(hits.value));
}

/** Vercel supplies its bundled encoder. The CLI and local API retain their configured encoder. */
export function search(
  cfg: Settings,
  q: Query,
  embed: Embed = (text) => encode(cfg, [text], "query"),
) {
  return withDatabase(cfg, (db) => execute(db, cfg, q, embed));
}
