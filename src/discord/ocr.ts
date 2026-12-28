import { panic, Result } from "better-result";
import type { APIAttachment } from "discord-api-types/v10";
import { PNG } from "pngjs";
import { createOCREngine, type OCREngine } from "tesseract-wasm";

import english from "../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz" with { type: "file" };
import core from "../../node_modules/tesseract-wasm/dist/tesseract-core.wasm" with { type: "file" };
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

/** Read embedded labels first and use OCR only when needed. */
export async function readImage(engine: OCREngine, a: APIAttachment) {
  const svg = a.content_type?.split(";")[0] === "image/svg+xml" || /\.svg$/i.test(a.filename);
  const download = await Result.tryPromise(() =>
    fetch(svg ? originalSvg(a) : imageUrl(a), {
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }),
  );
  if (download.isErr()) panic("Image unavailable");
  const response = download.value;
  if (!response.ok || Number(response.headers.get("content-length")) > 20_000_000)
    panic("Image unavailable");
  let input = await response.arrayBuffer();
  if (svg) {
    if (input.byteLength !== a.size) panic("SVG size mismatch");
    const xml = new TextDecoder().decode(input);
    const text = labels(xml);
    if (text) return text;
    input = new Uint8Array(await raster(xml)).buffer;
  }
  const image = new Bun.Image(input, { maxPixels: 32_000_000 });
  const png = await image
    .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
    .png()
    .buffer();
  const { width, height, data } = PNG.sync.read(png);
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
