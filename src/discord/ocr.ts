/** @fileoverview Read Discord images and keep private attachment details out of worker diagnostics. */
import { panic, Result } from "better-result";
import type { APIAttachment } from "discord-api-types/v10";
import { PNG } from "pngjs";
import { createOCREngine, type OCREngine } from "tesseract-wasm";

import english from "../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz" with { type: "file" };
import core from "../../node_modules/tesseract-wasm/dist/tesseract-core.wasm" with { type: "file" };
import { failure } from "../config.ts";
import { originalSvg, labels, raster } from "./svg.ts";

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

/** Limit downloads to the expected Discord media attachment. */
export function imageUrl(a: APIAttachment) {
  const url = URL.parse(a.proxy_url);
  if (!url) panic("Invalid attachment URL");
  if (
    url.origin !== "https://media.discordapp.net" ||
    !url.pathname.startsWith("/attachments/") ||
    url.pathname.split("/")[3] !== a.id
  )
    panic("Unexpected attachment location");
  url.searchParams.set("format", "webp");
  url.searchParams.set("quality", "lossless");
  return url;
}

/** Return only fixed failure labels. Network and decoder errors can contain private URLs. */
export async function readImage(engine: OCREngine, a: APIAttachment) {
  const svg = a.content_type?.split(";")[0] === "image/svg+xml" || /\.svg$/i.test(a.filename);
  const url = Result.try(() => (svg ? originalSvg(a) : imageUrl(a)));
  if (url.isErr()) return Result.err(failure("source"));
  const download = await Result.tryPromise(() =>
    fetch(url.value, { redirect: "error", signal: AbortSignal.timeout(15_000) }),
  );
  if (download.isErr()) return Result.err(failure("network"));
  const response = download.value;
  if (!response.ok) return Result.err(failure(`http-${response.status}`));
  if (Number(response.headers.get("content-length")) > 20_000_000)
    return Result.err(failure("size"));
  const data = await Result.tryPromise(() => response.arrayBuffer());
  if (data.isErr()) return Result.err(failure("download"));
  let input = data.value;
  if (input.byteLength > 20_000_000 || (svg && input.byteLength !== a.size))
    return Result.err(failure("size"));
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
  const png = await image
    .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
    .png()
    .buffer();
  return PNG.sync.read(png);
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
