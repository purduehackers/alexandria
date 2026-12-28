/** @fileoverview Validate the pinned ONNX files before encoding local queries or scheduled batches. */
import { endianness } from "node:os";
import { join } from "node:path";

import { env, pipeline } from "@huggingface/transformers";
import { Result, panic } from "better-result";
import { z } from "zod";

import {
  batchSize,
  model,
  revision,
  dimension,
  digest,
  prefix as queryPrefix,
  weightHash,
} from "./space.ts";

const config = {
  "config.json": "fa73f90bf92c8cace1fbcb709626306f2bdbc9ea3e5b5f94b440df9b6aa56350",
  "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "onnx/model_quantized.onnx": weightHash,
};
env.allowRemoteModels = false;
env.useFSCache = false;

async function modelPath(root: string) {
  if (endianness() !== "LE") panic("unsupported encoding");
  const dir = join(root, "cache", model, revision);
  for (const [file, expected] of Object.entries(config)) {
    const data = await Result.tryPromise(() => Bun.file(join(dir, file)).bytes());
    if (data.isErr() || digest(data.value) !== expected) panic("model cache mismatch");
  }
  return dir;
}

/** Open the verified CPU encoder. Dispose the session after the last batch. */
export async function openEncoder(root: string) {
  const path = await modelPath(root);
  const encoder = await pipeline("feature-extraction", path, {
    dtype: "q8",
    device: "cpu",
    revision,
    local_files_only: true,
    session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
  });
  const cap = encoder.tokenizer.model_max_length;
  if (!Number.isFinite(cap) || cap < 512) {
    await encoder.dispose();
    panic("bad tokenizer");
  }
  if (cap > 512) Object.defineProperty(encoder.tokenizer, "model_max_length", { value: 512 });
  return {
    async encode(text: string, mode: "query" | "document") {
      const input = mode === "query" ? queryPrefix + text : text;
      const encoded = await encoder([input], { pooling: "cls", normalize: true });
      const values = encoded.tolist();
      if (values.length !== 1 || values[0].length !== dimension) panic("bad result");
      const row = Float32Array.from(values[0]);
      let sum = 0;
      for (const v of row) sum += v * v;
      if (!Number.isFinite(sum) || Math.abs(Math.sqrt(sum) - 1) > 1e-5) panic("bad embedding");
      return row;
    },
    dispose: () => encoder.dispose(),
  };
}

/** Use the same validated vector format from a script or a compiled worker. */
export async function encodeInput(root: string, mode: string | undefined) {
  if (mode !== "probe" && mode !== "query" && mode !== "document") panic("bad mode");
  const receipt = {
    model,
    revision,
    dimension,
    mode,
    dtype: "q8",
    pooling: "cls",
    queryPrefix: mode === "query" ? queryPrefix : "",
    device: "cpu",
    bun: Bun.version,
    weightHash: config["onnx/model_quantized.onnx"],
  };
  if (mode === "probe") {
    await modelPath(root);
    return receipt;
  }
  const payload = await Result.tryPromise(() => Bun.stdin.json());
  const batch = z
    .array(z.string().refine((text) => text.trim().length > 0))
    .min(1)
    .max(batchSize)
    .safeParse(payload.isOk() ? payload.value : undefined);
  if (!batch.success) panic("Invalid encoder input");
  const items = batch.data;
  const encoder = await openEncoder(root);
  try {
    const cache = new Map<string, Float32Array>();
    const matrix = new Float32Array(items.length * dimension);
    for (const [i, text] of items.entries()) {
      const row = cache.get(text) ?? (await encoder.encode(text, mode));
      cache.set(text, row);
      matrix.set(row, i * dimension);
    }
    const bytes = Buffer.from(matrix.buffer);
    return {
      ...receipt,
      rows: items.length,
      distinct: cache.size,
      inputSha256: digest(JSON.stringify(items)),
      sha256: digest(bytes),
      data: bytes.toString("base64"),
    };
  } finally {
    await encoder.dispose();
  }
}
if (import.meta.main) {
  const result = await Result.tryPromise(async () =>
    Bun.write(
      Bun.stdout,
      JSON.stringify(await encodeInput(join(import.meta.dir, "../.."), Bun.argv[2])) + "\n",
    ),
  );
  if (result.isErr()) {
    console.error("Encoder failed.");
    process.exitCode = 1;
  }
}
