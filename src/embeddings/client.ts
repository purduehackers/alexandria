/** @fileoverview Send only texts to the configured encoder and validate the returned vector receipt. */
import { resolve } from "node:path";

import { Result } from "better-result";
import { z } from "zod";

import { failure, type Settings } from "../config.ts";
import {
  batchSize,
  model,
  revision,
  dimension as size,
  prefix,
  digest,
  weightHash,
} from "./space.ts";

const receipt = z.object({
  model: z.literal(model),
  revision: z.literal(revision),
  dimension: z.literal(size),
  device: z.literal("cpu"),
  weightHash: z.literal(weightHash),
  dtype: z.literal("q8"),
  pooling: z.literal("cls"),
  rows: z.number(),
  mode: z.string(),
  queryPrefix: z.string(),
  data: z.string(),
  sha256: z.string(),
  inputSha256: z.string(),
});
type Mode = "query" | "document";

/** The child has no database or API secrets. SSH requires shell quoting on the remote side. */
export function command(cfg: Settings, mode: Mode) {
  const runtime = cfg.ALEXANDRIA_RUNTIME,
    encoder = cfg.ALEXANDRIA_ENCODER,
    host = cfg.ALEXANDRIA_HOST;
  if (!runtime || !encoder)
    return Result.err(failure("Set ALEXANDRIA_RUNTIME and ALEXANDRIA_ENCODER."));
  const argv = [runtime, "--no-env-file", encoder, mode];
  const quote = (s: string) => "'" + s.replaceAll("'", "'\"'\"'") + "'";
  const cmd = host
    ? [
        "/usr/bin/ssh",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=12",
        "--",
        host,
        argv.map(quote).join(" "),
      ]
    : argv;
  const { PATH, HOME, SSH_AUTH_SOCK, TMPDIR } = Bun.env;
  return Result.ok({ cmd, env: { PATH, HOME, SSH_AUTH_SOCK, TMPDIR } });
}

/** Refuse corrupt outputs before a vector enters a search or insert. */
export function vectors(input: string[], mode: Mode, payload: unknown) {
  const parsed = receipt.safeParse(payload);
  const invalid = Result.err(failure("Encoder contract mismatch."));
  if (!parsed.success) return invalid;
  const r = parsed.data;
  if (
    r.mode !== mode ||
    r.rows !== input.length ||
    r.queryPrefix !== (mode === "query" ? prefix : "") ||
    r.inputSha256 !== digest(JSON.stringify(input)) ||
    r.data.length !== ((input.length * size * 4) / 3) * 4
  )
    return invalid;
  const bytes = Buffer.from(r.data, "base64");
  if (bytes.length !== input.length * size * 4 || digest(bytes) !== r.sha256) return invalid;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const output: string[] = [];
  for (let row = 0; row < input.length; row++) {
    const values = Array.from({ length: size }, (_, i) =>
      view.getFloat32((row * size + i) * 4, true),
    );
    const norm = Math.hypot(...values);
    if (!Number.isFinite(norm) || Math.abs(norm - 1) > 1e-5) return invalid;
    output.push(JSON.stringify(values));
  }
  return Result.ok(output);
}

/** Bound encoder input, process time, and the number of expected output rows. */
export async function encode(cfg: Settings, items: string[], mode: Mode) {
  if (!items.length || items.length > batchSize || items.some((s) => !s.trim()))
    return Result.err(failure("Invalid encoder input."));
  const args = command(cfg, mode);
  if (args.isErr()) return args;
  return exchange(args.value, items, mode, 150_000);
}

/** Keep the query encoder isolated from the HTTP runtime and all database credentials. */
export function encodeQuery(root: string, text: string) {
  return exchange(
    { cmd: [resolve(root, "bin/embeddings"), "--query"], cwd: root, env: {} },
    [text],
    "query",
    15_000,
  );
}

async function exchange(
  args: { cmd: string[]; env: Settings; cwd?: string },
  items: string[],
  mode: Mode,
  timeout: number,
) {
  const run = await Result.tryPromise({
    try: async () => {
      const child = Bun.spawn({
        ...args,
        stdin: new Blob([JSON.stringify(items)]),
        stdout: "pipe",
        stderr: "ignore",
        timeout,
      });
      const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
      return { code, output };
    },
    catch: () => failure("Encoder I/O failed."),
  });
  if (run.isErr()) return run;
  if (run.value.code !== 0)
    return Result.err(
      failure(
        run.value.code === 255 ? "Check SSH connectivity to encoder host." : "Encoder failed.",
      ),
    );
  const raw = Result.try(() => JSON.parse(run.value.output));
  if (raw.isErr()) return Result.err(failure("Malformed encoder response."));
  return vectors(items, mode, raw.value);
}
