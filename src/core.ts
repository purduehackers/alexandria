/** @fileoverview Validate settings and external identifiers before opening a database connection. */
import { Result, TaggedError } from "better-result";
import { SQL } from "bun";
import { z } from "zod";

/** Only display messages written here. Driver diagnostics can contain message text. */
export class Failure extends TaggedError("Alexandria")<{ message: string }> {}

/** Keep private inputs out of errors returned to clients. */
export function failure(message: string) {
  return new Failure({ message });
}

/** Reject noncanonical IDs before they enter a URL or SQL parameter. */
export function id(value: string) {
  return /^[1-9]\d{0,18}$/u.test(value) && (value.length < 19 || value <= "9223372036854775807");
}
export const snowflake = z.string().refine(id);
export const request = z
  .strictObject({
    action: z.enum(["search", "lexical", "discover", "context", "related"]),
    value: z
      .string()
      .trim()
      .min(1)
      .refine((s) => Array.from(s).length <= 400 && !s.includes("\0")),
  })
  .refine((q) => !["context", "related"].includes(q.action) || id(q.value), { path: ["value"] });
export type Query = z.output<typeof request>;
export type Settings = Record<string, string | undefined>;

/** Environment overrides support short-lived credentials without editing worker.env. */
export async function settings(env: Settings = Bun.env) {
  const file = Bun.file(env.ALEXANDRIA_CONFIG ?? `${env.HOME}/.config/alexandria/worker.env`);
  const raw = await Result.tryPromise(() => file.text());
  const cfg: Settings = {};
  if (raw.isOk())
    for (const line of raw.value.split(/\r?\n/u)) {
      const pair = /^(ALEXANDRIA_\w+)=(.*)$/u.exec(line.trim());
      if (pair?.[1]) cfg[pair[1]] = (pair[2] ?? "").trim().replace(/^(["'])(.*)\1$/u, "$2");
    }
  for (const [key, value] of Object.entries(env))
    if (key.startsWith("ALEXANDRIA_") && value !== undefined) cfg[key] = value;
  return cfg;
}

/** Require a verified database connection, also for a private CA. */
export async function database(cfg: Settings) {
  const url = URL.parse(cfg.ALEXANDRIA_DATABASE_URL ?? "");
  if (
    !url ||
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    return Result.err(failure("Set ALEXANDRIA_DATABASE_URL with sslmode=verify-full."));
  const ca = Bun.env.PGSSLROOTCERT ?? url.searchParams.get("sslrootcert");
  url.searchParams.delete("sslrootcert");
  return Result.tryPromise({
    try: async () =>
      new SQL(url.href, {
        max: 3,
        connection: {
          TimeZone: "America/Indiana/Indianapolis",
          statement_timeout: 60000,
          application_name: "alexandria",
        },
        connectionTimeout: 12,
        idleTimeout: 10,
        tls: {
          serverName: url.hostname,
          rejectUnauthorized: true,
          ca: ca && ca !== "system" ? await Bun.file(ca).text() : undefined,
        },
      }),
    catch: () => failure("Check PostgreSQL TLS and configuration."),
  });
}

/** Strip formatting controls and fold whitespace before terminal display. */
export function clean(text: string) {
  return text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim() || "…";
}
