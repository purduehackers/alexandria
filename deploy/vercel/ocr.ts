import type { APIAttachment, APIMessage } from "discord-api-types/v10";
import { PNG } from "pngjs";
import { createOCREngine, type OCREngine } from "tesseract-wasm";

import english from "./node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz" with { type: "file" };
import core from "./node_modules/tesseract-wasm/dist/tesseract-core.wasm" with { type: "file" };
import { originalSvg, labels, raster } from "./svg.ts";

export function images(m: APIMessage) {
  function list(items: APIAttachment[], prefix = "") {
    return items.flatMap((a, i) => {
      if (
        !a.content_type?.startsWith("image/") &&
        !/\.(?:jpe?g|png|webp|gif|heic|avif|svg)$/i.test(a.filename)
      )
        return [];
      return [
        {
          message_id: m.id,
          field_path: prefix + "attachments[" + i + "]",
          attachment_id: a.id,
          source: a,
        },
      ];
    });
  }
  return [
    ...list(m.attachments),
    ...(m.message_snapshots ?? []).flatMap(({ message }, i) =>
      list(message.attachments ?? [], "message_snapshots[" + i + "].message."),
    ),
  ];
}

export async function createReader() {
  const wasmBinary = await Bun.file(new URL(core, import.meta.url)).bytes();
  const engine = await createOCREngine({ wasmBinary });
  engine.loadModel(Bun.gunzipSync(await Bun.file(new URL(english, import.meta.url)).bytes()));
  return engine;
}

export function imageUrl(a: APIAttachment) {
  const url = new URL(a.proxy_url);
  if (
    url.origin !== "https://media.discordapp.net" ||
    !url.pathname.startsWith("/attachments/") ||
    url.pathname.split("/")[3] !== a.id
  )
    throw new Error("Unexpected attachment location");
  url.searchParams.set("format", "webp");
  url.searchParams.set("quality", "lossless");
  return url;
}

export async function readImage(engine: OCREngine, a: APIAttachment) {
  const svg = a.content_type?.split(";")[0] === "image/svg+xml" || /\.svg$/i.test(a.filename);
  const response = await fetch(svg ? originalSvg(a) : imageUrl(a), {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || Number(response.headers.get("content-length")) > 20_000_000)
    throw new Error("Image unavailable");
  let input = await response.arrayBuffer();
  if (svg) {
    if (input.byteLength !== a.size) throw new Error("SVG size mismatch");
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
