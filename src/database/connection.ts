import { Result } from "better-result";
import { SQL } from "bun";

import { failure, type Settings } from "../config.ts";

/** Require a verified database connection, also for a private CA. */
export async function database(
  connection: string | undefined,
  mode: "request" | "job" | "agent" = "request",
) {
  const url = URL.parse(connection ?? "");
  if (
    !url ||
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    return Result.err(failure("Use a direct PostgreSQL URL with sslmode=verify-full."));
  const ca = Bun.env.PGSSLROOTCERT ?? url.searchParams.get("sslrootcert");
  url.searchParams.delete("sslrootcert");
  return Result.tryPromise({
    try: async () =>
      new SQL(url.href, {
        max: mode === "job" ? 1 : 3,
        prepare: mode !== "agent",
        connection:
          mode === "job"
            ? { application_name: "alexandria-worker" }
            : {
                TimeZone: "America/Indiana/Indianapolis",
                statement_timeout: 60_000,
                application_name: "alexandria",
              },
        connectionTimeout: 12,
        // A vector scan can produce no traffic until it completes. Let the statement limit fire first.
        idleTimeout: mode === "job" ? 0 : 65,
        tls: {
          serverName: url.hostname,
          rejectUnauthorized: true,
          ca: ca && ca !== "system" ? await Bun.file(ca).text() : undefined,
        },
      }),
    catch: () => failure("Check PostgreSQL TLS and configuration."),
  });
}

/** End the connection pool even on timeout. Do not expose raw query diagnostics. */
export async function withDatabase(
  cfg: Settings,
  run: (db: SQL) => Promise<Result<string, { message: string }>>,
) {
  const pool = await database(cfg.ALEXANDRIA_DATABASE_URL);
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
