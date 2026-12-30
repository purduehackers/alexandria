/** @fileoverview Read Discord images and keep private attachment details out of worker diagnostics. */
import { panic, Result } from "better-result";
import type { APIAttachment } from "discord-api-types/v10";
import { PNG } from "pngjs";
import { createOCREngine, type OCREngine } from "tesseract-wasm";

import english from "../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz" with { type: "file" };
import core from "../../node_modules/tesseract-wasm/dist/tesseract-core.wasm" with { type: "file" };
import { failure, type Failure } from "../config.ts";
import { labels, raster } from "./svg.ts";

/** Load the bundled English OCR model without external requests. */
export async function createReader() {
  const reader = await Result.tryPromise(async () => {
    const wasmBinary = await Bun.file(new URL(core, import.meta.url)).bytes();
    const engine = await createOCREngine({ wasmBinary });
    engine.loadModel(Bun.gunzipSync(await Bun.file(new URL(english, import.meta.url)).bytes()));
    return engine;
  });
  if (reader.isErr()) panic("Cannot load OCR assets");
  return reader.value;
}

const maxBytes = 20_000_000;

/** Verify the attachment identity on the media proxy and the original CDN. */
export function imageUrl(a: APIAttachment, source: "proxy" | "original" = "proxy") {
  const original = source === "original";
  const url = URL.parse(original ? a.url : a.proxy_url);
  if (!url) panic("Invalid attachment URL");
  const path = url.pathname.split("/");
  if (
    url.origin !== (original ? "https://cdn.discordapp.com" : "https://media.discordapp.net") ||
    path.length !== 5 ||
    path[1] !== "attachments" ||
    path[3] !== a.id ||
    url.username ||
    url.password
  )
    panic("Unexpected attachment location");
  if (!original) {
    url.searchParams.set("format", "webp");
    url.searchParams.set("quality", "lossless");
  }
  return url;
}

async function download(
  a: APIAttachment,
  source: "proxy" | "original",
  limit: number,
): Promise<Result<ArrayBuffer, Failure>> {
  if (source === "original" && a.size > limit) return Result.err(failure("size"));
  const url = Result.try(() => imageUrl(a, source));
  if (url.isErr()) return Result.err(failure("source"));
  const fetched = await Result.tryPromise(() =>
    fetch(url.value, { redirect: "error", signal: AbortSignal.timeout(15_000) }),
  );
  if (fetched.isErr()) return Result.err(failure("network"));
  const response = fetched.value;
  // Discord can refuse a WebP conversion even when the original image is readable.
  if (source === "proxy" && response.status === 415) return download(a, "original", limit);
  if (!response.ok) return Result.err(failure(`${source}-http-${response.status}`));
  if (Number(response.headers.get("content-length")) > limit) return Result.err(failure("size"));
  const data = await Result.tryPromise(() => response.arrayBuffer());
  if (data.isErr()) return Result.err(failure("download"));
  if (data.value.byteLength > limit || (source === "original" && data.value.byteLength !== a.size))
    return Result.err(failure("size"));
  return Result.ok(data.value);
}

/** Return only fixed failure labels. Network and decoder errors can contain private URLs. */
export async function readImage(engine: OCREngine, a: APIAttachment) {
  const svg = a.content_type?.split(";")[0] === "image/svg+xml" || /\.svg$/i.test(a.filename);
  const file = svg
    ? await download(a, "original", 8_000_000)
    : await download(a, "proxy", maxBytes);
  if (file.isErr()) return file;
  let input = file.value;
  if (svg) {
    const xml = new TextDecoder().decode(input);
    const text = Result.try(() => labels(xml));
    if (text.isErr()) return Result.err(failure("svg-parse"));
    if (text.value) return Result.ok(text.value);
    const rendered = await Result.tryPromise(() => raster(xml));
    if (rendered.isErr()) return Result.err(failure("svg-render"));
    input = new Uint8Array(rendered.value).buffer;
  }
  const pixels = await Result.tryPromise(() => decode(input));
  if (pixels.isErr()) return Result.err(failure("decode"));
  return Result.try({ try: () => recognize(engine, pixels.value), catch: () => failure("ocr") });
}

async function decode(input: ArrayBuffer) {
  const image = new Bun.Image(input, { maxPixels: 32_000_000 });
  const { width, height } = await image.metadata();
  const side = Math.min(2048, 2 * Math.max(width, height));
  const png = await image.resize(side, side, { fit: "inside" }).png().buffer();
  const pixels = PNG.sync.read(png);
  const { data } = pixels;
  // Composite transparent text over white, then put dark-mode screenshots on a light ground.
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const ink = (data[i] ?? 0) * 0.299 + (data[i + 1] ?? 0) * 0.587 + (data[i + 2] ?? 0) * 0.114;
    const gray = Math.round(255 - ((255 - ink) * (data[i + 3] ?? 255)) / 255);
    data.fill(gray, i, i + 3);
    data[i + 3] = 255;
    sum += gray;
  }
  if (sum < 128 * pixels.width * pixels.height)
    for (let i = 0; i < data.length; i += 4) data.fill(255 - (data[i] ?? 0), i, i + 3);
  return pixels;
}

function recognize(engine: OCREngine, { width, height, data }: PNG) {
  engine.loadImage({ width, height, data: new Uint8ClampedArray(data) });
  try {
    return engine
      .getTextBoxes("line")
      .filter((line) => line.confidence >= 0.55)
      .map((line) => line.text.trim())
      .join("\n")
      .trim();
  } finally {
    engine.clearImage();
  }
}
