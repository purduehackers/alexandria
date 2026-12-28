/** @fileoverview Run independent retrieval lists and read cited originals from PlanetScale. */
import { Result } from "better-result";
import type { SQL } from "bun";

import { registry, space } from "../deploy/bge/index.ts";
import { type Query, type Settings, database, failure, id } from "./core.ts";
import { Discovery } from "./discovery.ts";
import { encode } from "./encoder.ts";
import { BODY, FIELD, SEED, DENSE, CONTEXT } from "./queries.ts";
import {
  type Row,
  type Citation,
  valid,
  append,
  citation,
  fuse,
  link,
  plans,
  render,
} from "./rank.ts";

async function keywords(db: SQL, sql: string, queries: string[]) {
  const seen = new Map<string, Row>();
  for (const plan of queries) {
    const rows = await db.unsafe<Row[]>(sql, [plan, 100]).values();
    append(rows, seen);
    if (seen.size === 100) break;
  }
  return [...seen.values()];
}
async function dense(db: SQL, vector: string, seed = "0") {
  const fetchRows = (n: number) => db.unsafe<Row[]>(DENSE, [vector, space, n, seed, 100]).values();
  const rows = await fetchRows(200);
  return rows.length === 100 ? rows : await fetchRows(0);
}

/** Require one seed and preserve direct replies even when they fall outside the time window. */
export function timeline(rows: Citation[], seed: string) {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const row of rows) {
    if (
      !valid(row) ||
      !["seed", "parent", "before", "after", "reply"].includes(row.source) ||
      seen.has(row.id) ||
      (row.source === "seed") !== (row.id === seed) ||
      !/(Z|[+-]\d\d:\d\d)$/u.test(row.time) ||
      !Number.isFinite(Date.parse(row.time))
    )
      return Result.err(failure("Invalid conversation row."));
    seen.add(row.id);
    lines.push(
      `[${row.source === "seed" ? "▶ SEED" : row.source}] ${row.kind}  ·  ${row.time}\n   ${row.text}\n   ${link(row)}\n`,
    );
  }
  if (!seen.has(seed)) return Result.err(failure("No archived message for that ID."));
  return Result.ok(lines.join("\n"));
}

async function ranked(db: SQL, cfg: Settings, guild: string, text: string, hybrid: boolean) {
  const queries = plans(text);
  if (!queries.length && !hybrid)
    return Result.err(failure("Include a keyword or quote a phrase."));
  const semantic = async () => {
    if (!hybrid) return Result.ok<Row[]>([]);
    const encoded = await encode(cfg, [text], "query");
    if (encoded.isErr()) return encoded;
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
async function execute(db: SQL, cfg: Settings, { action, value }: Query) {
  const guild = cfg.ALEXANDRIA_GUILD_ID ?? "";
  if (!id(guild)) return Result.err(failure("Set ALEXANDRIA_GUILD_ID."));
  if (action === "context") {
    const rows = await db.unsafe<Row[]>(CONTEXT, [value]).values();
    return timeline(
      rows.map((row) => citation(row, guild)),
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
      const hits = await ranked(db, cfg, guild, q, state.searches.length === 0);
      if (hits.isErr()) return hits;
      state.record(hits.value);
    }
    return Result.ok(state.report());
  }
  const hits = await ranked(db, cfg, guild, value, action === "search");
  return hits.isErr() ? hits : Result.ok(render(hits.value));
}
/** End the connection pool even on timeout. Do not expose raw query diagnostics. */
export async function withDatabase(
  cfg: Settings,
  run: (db: SQL) => Promise<Result<string, { message: string }>>,
) {
  const pool = await database(cfg);
  if (pool.isErr()) return pool;
  const result = await Result.tryPromise({
    try: async () => {
      await using db = pool.value;
      return await run(db);
    },
    catch: () => failure("Database operation failed. Check TLS, permissions and migrations."),
  });
  return result.isErr() ? result : result.value;
}
/** The CLI and loopback API use the same search path. */
export function search(cfg: Settings, q: Query) {
  return withDatabase(cfg, (db) => execute(db, cfg, q));
}

/** Count distinct current input hashes. Old vectors never count toward coverage. */
export async function status(db: SQL) {
  const ready = await registry(db);
  if (ready.isErr()) return ready;
  const [stats] = await db`WITH live AS (SELECT DISTINCT input_hash FROM alexandria.documents)
 SELECT count(*) AS total,count(e.input_hash) AS covered,count(*)-count(e.input_hash) AS pending
 FROM live LEFT JOIN alexandria.embeddings e ON e.input_hash=live.input_hash AND e.space=${space}`;
  return Result.ok(
    `${space}  ${stats.covered}/${stats.total} distinct inputs covered  ·  ${stats.pending} pending\n`,
  );
}
