/** @fileoverview Read embedded SVG labels or render bounded images for OCR. */

import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { panic, Result } from "better-result";
import type { APIAttachment } from "discord-api-types/v10";
import { SaxesParser } from "saxes";

import wasm from "../../node_modules/@resvg/resvg-wasm/index_bg.wasm" with { type: "file" };

/** Check the signed attachment origin, identity and size before downloading a drawing. */
export function originalSvg(a: APIAttachment) {
  const url = URL.parse(a.url);
  if (!url) panic("Invalid SVG source");
  const path = url.pathname.split("/");
  if (
    url.origin !== "https://cdn.discordapp.com" ||
    path[1] !== "attachments" ||
    path[3] !== a.id ||
    path.length !== 5 ||
    a.size > 8_000_000
  )
    panic("Invalid SVG source");
  return url;
}

/** Read text nodes as data. Never execute scripts or resolve URLs. */
export function labels(xml: string) {
  const parser = new SaxesParser();
  const lines: string[] = [];
  let depth = 0,
    ignore = 0;
  const suppressed = new Set([
    "script",
    "style",
    "defs",
    "metadata",
    "foreignObject",
    "title",
    "desc",
  ]);
  function collect(value: string) {
    if (depth && !ignore) lines.push(value);
  }
  parser.on("doctype", (decl) => {
    if (
      decl.trim() ===
      'svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"'
    )
      return;
    panic("Unexpected SVG doctype");
  });
  parser.on("opentag", ({ name }) => {
    if (suppressed.has(name)) ignore++;
    if (name === "text") depth++;
  });
  parser.on("closetag", ({ name }) => {
    if (name === "text") {
      if (!ignore) lines.push("\n");
      depth--;
    }
    if (suppressed.has(name)) ignore--;
  });
  parser.on("text", collect);
  parser.on("cdata", collect);
  parser.write(xml).close();
  return lines.join("").trim();
}

let loaded: Promise<void> | undefined;

/** Bound the rendered dimensions before passing the drawing to OCR. */
export async function raster(xml: string) {
  const ready = await Result.tryPromise(async () => {
    loaded ??= initWasm(Bun.file(new URL(wasm, import.meta.url)).arrayBuffer());
    await loaded;
  });
  if (ready.isErr()) {
    loaded = undefined;
    panic("Cannot load SVG renderer");
  }
  const probe = new Resvg(xml, { font: { loadSystemFonts: false } });
  const mode = probe.width >= probe.height ? "width" : "height";
  probe.free();
  const svg = new Resvg(xml, {
    fitTo: { mode, value: 2048 },
    background: "white",
    font: { loadSystemFonts: false },
  });
  try {
    // Resvg reports the intrinsic dimensions before fitting. Bound the output too.
    if (svg.width * svg.height > 100_000_000) panic("Oversized drawing");
    const rendered = svg.render();
    try {
      if (rendered.width > 2048 || rendered.height > 2048) panic("Oversized output");
      return rendered.asPng();
    } finally {
      rendered.free();
    }
  } finally {
    svg.free();
  }
}
