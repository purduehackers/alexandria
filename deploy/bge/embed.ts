import { env, pipeline } from "@huggingface/transformers";
import { endianness } from "node:os";
import { join } from "node:path";
const model = "Xenova/bge-small-en-v1.5";
const revision = "ea104dacec62c0de699686887e3f920caeb4f3e3";
const queryPrefix = "Represent this sentence for searching relevant passages: ";
const cacheDir = join(import.meta.dir, "cache");
const config = {
  "config.json": "fa73f90bf92c8cace1fbcb709626306f2bdbc9ea3e5b5f94b440df9b6aa56350",
  "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "onnx/model_quantized.onnx": "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4",
};
const digest = (s: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
env.allowRemoteModels = false;
env.cacheDir = cacheDir;
const mode = Bun.argv[2];
const dimension = 384;
async function main() {
  if (endianness() !== "LE" || !["probe", "query", "document"].includes(mode))
    throw Error("bad mode");
  for (const [file, expected] of Object.entries(config)) {
    const data = await Bun.file(join(cacheDir, model, revision, file)).bytes();
    if (digest(data) !== expected) throw Error("model cache mismatch");
  }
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
  if (mode === "probe") return receipt;
  const items = await Bun.stdin.json();
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.length > 256 ||
    !items.every((x) => typeof x === "string" && x.trim())
  )
    throw Error("bad input");
  const encoder = await pipeline("feature-extraction", model, {
    dtype: "q8",
    device: "cpu",
    revision,
    local_files_only: true,
    session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
  });
  const cap = encoder.tokenizer.model_max_length;
  if (!Number.isFinite(cap) || cap < 512) throw Error("bad tokenizer");
  if (cap > 512) Object.defineProperty(encoder.tokenizer, "model_max_length", { value: 512 });
  const cache = new Map<string, Float32Array>();
  const matrix = new Float32Array(items.length * dimension);
  for (const [index, text] of items.entries()) {
    let row = cache.get(text);
    if (!row) {
      const encoded = await encoder([receipt.queryPrefix + text], {
        pooling: "cls",
        normalize: true,
      });
      const values = encoded.tolist();
      if (values.length !== 1 || values[0].length !== dimension) throw Error("bad result");
      row = Float32Array.from(values[0]);
      let sum = 0;
      for (const v of row) sum += v * v;
      if (!Number.isFinite(sum) || Math.abs(Math.sqrt(sum) - 1) > 1e-5)
        throw Error("bad embedding");
      cache.set(text, row);
    }
    matrix.set(row, index * dimension);
  }
  const bytes = Buffer.from(matrix.buffer);
  const out = {
    ...receipt,
    rows: items.length,
    distinct: cache.size,
    inputSha256: digest(JSON.stringify(items)),
    sha256: digest(bytes),
    data: bytes.toString("base64"),
  };
  await encoder.dispose();
  return out;
}
try {
  await Bun.write(Bun.stdout, JSON.stringify(await main()) + "\n");
} catch {
  console.error("BGE helper stopped before publishing an output.");
  process.exitCode = 1;
}
