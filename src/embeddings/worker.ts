/** @fileoverview Run a bounded indexing pass without sending private text to an inference provider. */
import { Result } from "better-result";

import { database } from "../database/connection.ts";
import { encodeInput, openEncoder } from "./encoder.ts";
import { indexMissing } from "./indexing.ts";

/** Use a dedicated session with the same database lock as the manual command. */
export async function run(connection: string) {
  const connectionResult = await database(connection, "job");
  if (connectionResult.isErr()) return connectionResult;
  await using pool = connectionResult.value;
  let encoder: Awaited<ReturnType<typeof openEncoder>> | undefined;
  try {
    return await indexMissing(pool, async (items) => {
      encoder ??= await openEncoder(process.cwd());
      const rows: string[] = [];
      for (const text of items) {
        const vector = await encoder.encode(text, "document");
        rows.push(JSON.stringify(Array.from(vector)));
      }
      return Result.ok(rows);
    });
  } finally {
    await encoder?.dispose();
  }
}

if (import.meta.main) {
  const result = await Result.tryPromise(async () => {
    if (Bun.argv[2] === "--query")
      return Result.ok(JSON.stringify(await encodeInput(process.cwd(), "query")));
    if (Bun.argv[2] === "--probe") {
      const encoder = await openEncoder(process.cwd());
      try {
        await encoder.encode("Alexandria", "document");
      } finally {
        await encoder.dispose();
      }
      return Result.ok("Encoder ready.");
    }
    return run(Bun.env.ALEXANDRIA_DATABASE_URL ?? "");
  });
  if (result.isErr() || result.value.isErr()) {
    console.error("Embedding sync incomplete.");
    process.exitCode = 1;
  } else console.info(result.value.value.trim());
}
