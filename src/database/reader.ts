/** @fileoverview Resolve citations against original text in the same snapshot as each agent query. */
import { Result } from "better-result";
import type { SQL, TransactionSQL } from "bun";
import { z } from "zod";

import { failure } from "../config.ts";
import { id } from "../discord/message.ts";
import { space, registry } from "../embeddings/space.ts";
import type { Scope } from "../search/investigation/types.ts";
import { compile, rowLimit } from "./select.ts";

type Cell = string | null;
type Original = { id: string; channel: string; body: string };
export type Page = {
  columns: string[];
  rows: { cells: Cell[]; source?: { id: string; channel: string } }[];
  more: boolean;
};

/** Some Bun runtimes omit raw column metadata. Keep duplicate names and exact decimal IDs in projection order. */
export function decodeRows(records: (Buffer | null)[][], names: string[] = []) {
  if (!records.length) return Result.ok({ columns: names, rows: [], more: false });
  const header = Result.try(() => JSON.parse(records[0]?.[0]?.toString("utf8") ?? ""));
  const columns = z.array(z.string()).safeParse(header.isOk() ? header.value : undefined);
  if (!columns.success || records.some((tuple) => tuple.length !== columns.data.length + 1))
    return Result.err(failure("Could not verify the query columns."));
  const rows = records
    .slice(0, rowLimit)
    .map((tuple) => tuple.slice(1).map((cell) => (cell === null ? cell : cell.toString("utf8"))));
  return Result.ok({ columns: columns.data, rows, more: records.length > rowLimit });
}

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

async function read(tx: TransactionSQL, sql: string, vector?: string, scope?: Scope) {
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
  // PostgreSQL supplies the ordered names once. Only the bounded SELECT can supply row values.
  const page = `SELECT CASE WHEN row_number() OVER () = 1
    THEN to_json(ARRAY(SELECT json_object_keys(row_to_json(page.*))))::text END, page.*
    FROM (${sql}) AS page`;
  const result = await tx
    .unsafe<(Buffer | null)[][]>(
      page,
      scope ? ["{" + scope.channels.join(",") + "}", scope.cutoff] : vector ? [vector, space] : [],
    )
    .raw();
  const decoded = decodeRows(
    result,
    result.columns?.slice(1).map((c) => c.name),
  );
  if (decoded.isErr()) return decoded;
  const { columns, rows, more } = decoded.value;
  const key = columns.findIndex((c) => c === "id" || c === "message_id");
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
  return Result.ok(identify(columns, rows, originals, more));
}

/** Use a short read-only transaction per call so no session waits on a model response. */
export async function query(db: SQL, statement: string, vector?: string, scope?: Scope) {
  if (scope && vector) return Result.err(failure("Use scoped semantic retrieval."));
  const parsed = await compile(statement, !!vector, !!scope);
  if (parsed.isErr()) return Result.err(failure(parsed.error.message));
  const attempt = await Result.tryPromise({
    try: () =>
      db.begin("ISOLATION LEVEL REPEATABLE READ, READ ONLY", (tx) =>
        read(tx, parsed.value, vector, scope),
      ),
    catch: () =>
      failure("Query failed. Check column names, joins and types, or narrow the search."),
  });
  return attempt.isErr() ? Result.err(attempt.error) : attempt.value;
}
