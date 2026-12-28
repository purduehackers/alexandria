/** @fileoverview Coordinate local and scheduled indexing under one PostgreSQL session lock. */
import { Result } from "better-result";
import type { SQL } from "bun";

import { batchSize, IndexFailure, digest, registry, space } from "./space.ts";

const maxBatches = 8;
type Input = { hash: string; content: string };
type Batch = (items: string[]) => Promise<Result<string[], { message: string }>>;

/** Keep each vector paired with the exact text used for its database key. */
export async function prepare(inputs: Input[], encode: Batch) {
  if (inputs.length > batchSize || inputs.some((row) => digest(row.content) !== row.hash))
    return Result.err(new IndexFailure({ message: "Invalid input batch." }));
  const vectors = await encode(inputs.map((i) => i.content));
  if (vectors.isErr()) return Result.err(new IndexFailure({ message: vectors.error.message }));
  if (vectors.value.length !== inputs.length)
    return Result.err(new IndexFailure({ message: "Incomplete batch." }));
  return Result.ok(inputs.map((item, i) => ({ hash: item.hash, embedding: vectors.value[i] })));
}

/** Reserve one direct session until the final insert. The caller closes the pool after this operation. */
export async function indexMissing(pool: SQL, encode: Batch) {
  const deadline = Date.now() + 650_000;
  using db = await pool.reserve();
  const [lock] = await db`SELECT pg_try_advisory_lock(136201,1) AS acquired`;
  if (!lock?.acquired) return Result.ok("Sync already running.\n");
  try {
    const ready = await registry(db);
    if (ready.isErr()) return ready;
    let inserted = 0;
    for (let batch = 0; batch < maxBatches && Date.now() < deadline; batch++) {
      const inputs = await db<Input[]>`
        SELECT DISTINCT encode(sha256(convert_to(i.content, 'UTF8')), 'hex') AS hash, i.content
        FROM alexandria.inputs i
        WHERE NOT EXISTS (
          SELECT FROM alexandria.embeddings e
          WHERE e.space = ${space} AND e.input_hash = sha256(convert_to(i.content, 'UTF8'))
        )
        LIMIT ${batchSize}`;
      if (!inputs.length) break;
      const rows = await prepare(inputs, encode);
      if (rows.isErr()) return rows;
      const result = await db`
        INSERT INTO alexandria.embeddings (space, input_hash, embedding)
        SELECT ${space}, decode(item.hash, 'hex'), item.embedding::vector
        FROM jsonb_to_recordset(${JSON.stringify(rows.value)}::text::jsonb)
          AS item(hash text, embedding text)
        ON CONFLICT (space, input_hash) DO NOTHING
        RETURNING 1`;
      inserted += result.length;
      if (inputs.length < batchSize) break;
    }
    return Result.ok(`Indexed ${inserted} new inputs.\n`);
  } finally {
    await db`SELECT pg_advisory_unlock(136201,1)`;
  }
}

/** Count distinct current input hashes. Old vectors never count toward coverage. */
export async function status(db: SQL) {
  const ready = await registry(db);
  if (ready.isErr()) return ready;
  const [stats] = await db`
    WITH live AS (SELECT DISTINCT input_hash FROM alexandria.documents)
    SELECT count(*) AS total, count(e.input_hash) AS covered,
           count(*) - count(e.input_hash) AS pending
    FROM live
    LEFT JOIN alexandria.embeddings e ON e.input_hash = live.input_hash AND e.space = ${space}`;
  return Result.ok(
    `${space}  ${stats.covered}/${stats.total} distinct inputs covered  ·  ${stats.pending} pending\n`,
  );
}
