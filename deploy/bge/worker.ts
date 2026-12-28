/** @fileoverview Run a bounded indexing pass without sending private text to an inference provider. */
import { Result } from "better-result";
import { SQL } from "bun";

import { openEncoder } from "./embed.ts";
import { indexMissing, IndexFailure } from "./index.ts";

/** Use a dedicated session with the same database lock as the manual command. */
export async function run(connection: string) {
  const url = URL.parse(connection);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    return Result.err(new IndexFailure({ message: "Expected direct TLS connection." }));
  url.searchParams.delete("sslrootcert");
  await using pool = new SQL(url.href, {
    max: 1,
    connectionTimeout: 12,
    idleTimeout: 0,
    tls: { rejectUnauthorized: true, serverName: url.hostname },
  });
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
