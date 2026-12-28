/** @fileoverview Coordinate local and scheduled indexing under one PostgreSQL session lock. */
import { Result, TaggedError } from "better-result";
import type { SQL } from "bun";

export const space = "bge-small-v1";
export const model = "Xenova/bge-small-en-v1.5";
export const revision = "ea104dacec62c0de699686887e3f920caeb4f3e3";
export const dimension = 384;
export const prefix = "Represent this sentence for searching relevant passages: ";
export const weightHash = "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4";
const recipe = "q8/cls/l2/512/exact-utf8/v1";
const batchSize = 256;

/** Report a failed indexing precondition without retaining the input. */
export class IndexFailure extends TaggedError("IndexFailure")<{ message: string }> {}
/** Use the same digest as the PostgreSQL document view. */
export function digest(input: string | Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(input).digest("hex");
}
type Space = { model: string; revision: string; dimensions: number; recipe: string };
type Input = { hash: string; content: string };
type Batch = (items: string[]) => Promise<Result<string[], { message: string }>>;
/** Reject an incompatible encoder even if its vectors have the correct dimensions. */
export function checkSpace(row?: Space) {
  return row?.model === model &&
    row.revision === revision &&
    row.dimensions === dimension &&
    row.recipe === recipe
    ? Result.ok()
    : Result.err(new IndexFailure({ message: "Unexpected embedding space." }));
}
/** Check the active recipe for queries and writes. */
export async function registry(db: SQL) {
  const [row] = await db<
    Space[]
  >`SELECT model,revision,dimensions,recipe FROM alexandria.spaces WHERE id=${space}`;
  return checkSpace(row);
}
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
    for (let batch = 0; batch < 8 && Date.now() < deadline; batch++) {
      const inputs = await db<Input[]>`
 SELECT DISTINCT encode(sha256(convert_to(i.content,'UTF8')), 'hex') AS hash, i.content
 FROM alexandria.inputs i WHERE NOT EXISTS (
 SELECT FROM alexandria.embeddings e WHERE e.space=${space}
 AND e.input_hash=sha256(convert_to(i.content,'UTF8'))
 ) LIMIT ${batchSize}`;
      if (!inputs.length) break;
      const rows = await prepare(inputs, encode);
      if (rows.isErr()) return rows;
      const result = await db`
 INSERT INTO alexandria.embeddings (space,input_hash,embedding)
 SELECT ${space},decode(item.hash,'hex'),item.embedding::vector
 FROM jsonb_to_recordset(${JSON.stringify(rows.value)}::text::jsonb) AS item(hash text,embedding text)
 ON CONFLICT (space,input_hash) DO NOTHING RETURNING 1`;
      inserted += result.length;
      if (inputs.length < batchSize) break;
    }
    return Result.ok(`Indexed ${inserted} new inputs.\n`);
  } finally {
    await db`SELECT pg_advisory_unlock(136201,1)`;
  }
}
