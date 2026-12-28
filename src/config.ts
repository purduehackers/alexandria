import { Result, TaggedError } from "better-result";

/** Only display messages written here. Driver diagnostics can contain message text. */
export class Failure extends TaggedError("Alexandria")<{ message: string }> {}

/** Keep private inputs out of errors returned to clients. */
export function failure(message: string) {
  return new Failure({ message });
}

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
