/** @fileoverview Keep query and document vectors compatible with the active PostgreSQL space. */

import { Result, TaggedError } from "better-result";
import type { SQL } from "bun";

export const space = "bge-small-v1";
export const batchSize = 256;
export const model = "Xenova/bge-small-en-v1.5";
export const revision = "ea104dacec62c0de699686887e3f920caeb4f3e3";
export const dimension = 384;
export const prefix = "Represent this sentence for searching relevant passages: ";
export const weightHash = "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4";
const recipe = "q8/cls/l2/512/exact-utf8/v1";

/** Report a failed indexing precondition without retaining the input. */
export class IndexFailure extends TaggedError("IndexFailure")<{ message: string }> {}

/** Use the same digest as the PostgreSQL document view. */
export function digest(input: string | Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(input).digest("hex");
}
type Space = { model: string; revision: string; dimensions: number; recipe: string };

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
