/** @fileoverview Resolve citations against original text in the same snapshot as each agent query. */
import { Result } from "better-result";
import type { SQL, TransactionSQL } from "bun";

import { failure } from "../config.ts";
import { id } from "../discord/message.ts";
import { space, registry } from "../embeddings/space.ts";
import { compile, rowLimit } from "./select.ts";

type Cell = string | null;
type Original = { id: string; channel: string; body: string };
export type Page = {
  columns: string[];
  rows: { cells: Cell[]; source?: { id: string; channel: string } }[];
  more: boolean;
};

/** A projected ID alone can be an arbitrary expression. Require an exact original body on that row. */
export function identify(
  columns: string[],
  rows: Cell[][],
  originals: Original[],
  more: boolean,
): Page {
  const key = columns.findIndex((c) => c === "id" || c === "message_id");
  const text = columns.indexOf("body");
  return {
    columns,
    more,
    rows: rows.map((cells) => {
      const post = originals.find(
        (o) => o.id === cells[key] && o.body === cells[text] && o.body.trim(),
      );
      if (!post) return { cells };
      return { cells, source: { id: post.id, channel: post.channel } };
    }),
  };
}

async function read(tx: TransactionSQL, sql: string, vector?: string) {
  await tx.unsafe("SET LOCAL search_path TO pg_catalog");
  await tx.unsafe(
    vector ? "SET LOCAL statement_timeout = '50s'" : "SET LOCAL statement_timeout = '12s'",
  );
  await tx.unsafe("SET LOCAL TIME ZONE 'UTC'");
  await tx.unsafe("SET LOCAL standard_conforming_strings = on");
  if (vector) {
    const checked = await registry(tx);
    if (checked.isErr()) return Result.err(failure("Embedding space unavailable. Use keywords."));
  }
  const result = await tx.unsafe<(Buffer | null)[][]>(sql, vector ? [vector, space] : []).raw();
  const columns = result.columns?.map((c) => c.name) ?? [];
  const key = columns.findIndex((c) => c === "id" || c === "message_id");
  const rows = result
    .slice(0, rowLimit)
    .map((record) => record.map((cell) => (cell === null ? cell : cell.toString("utf8"))));
  const ids = rows.map((record) => record[key] ?? "").filter(id);
  const originals = ids.length
    ? await tx.unsafe<Original[]>(
        `
 SELECT m.id::text, m.channel_id::text AS channel,m.body FROM organizer.messages m
 WHERE m.id=ANY($1::text::bigint[])
 UNION ALL SELECT m.id::text,m.channel_id::text,p.body FROM organizer.messages m
 JOIN organizer.passages p ON p.message_id=m.id WHERE m.id=ANY($1::text::bigint[])`,
        ["{" + ids.join(",") + "}"],
      )
    : [];
  return Result.ok(identify(columns, rows, originals, result.length > rowLimit));
}

/** Use a short read-only transaction per call so no session waits on a model response. */
export async function query(db: SQL, statement: string, vector?: string) {
  const parsed = await compile(statement, !!vector);
  if (parsed.isErr()) return Result.err(failure(parsed.error.message));
  const attempt = await Result.tryPromise({
    try: () =>
      db.begin("ISOLATION LEVEL REPEATABLE READ, READ ONLY", (tx) =>
        read(tx, parsed.value, vector),
      ),
    catch: () =>
      failure("Query failed. Check column names, joins and types, or narrow the search."),
  });
  return attempt.isErr() ? Result.err(attempt.error) : attempt.value;
}
