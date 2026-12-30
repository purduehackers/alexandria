import { expect, spyOn, test } from "bun:test";

import { Result } from "better-result";

import { createReader, readImage, imageUrl } from "./ocr.ts";
import { labels, raster } from "./svg.ts";

test("OCR reads a drawing without embedded text using bundled English data", async () => {
  // Draw HELLO with strokes so the fixture needs neither local fonts nor Discord.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="160">
    <rect width="500" height="160" fill="white"/>
    <path fill="none" stroke="black" stroke-width="12" d="
      M50 30v100M50 80h60M110 30v100
      M200 35h-60v90h60 M140 80h55
      M230 30v95h60 M315 30v95h60
      M420 35h10Q455 35 455 60v40Q455 125 430 125h-10Q395 125 395 100V60Q395 35 420 35Z"/>
  </svg>`;
  const engine = await createReader();
  const download = spyOn(globalThis, "fetch").mockResolvedValue(new Response(svg));
  try {
    expect(
      await readImage(engine, {
        id: "2",
        filename: "drawing.svg",
        size: svg.length,
        url: "https://cdn.discordapp.com/attachments/1/2/drawing.svg",
        proxy_url: "",
      }),
    ).toEqual(Result.ok("HELLO"));
    const dark = svg
      .replace('fill="white"', 'fill="#16161c"')
      .replace('stroke="black"', 'stroke="#f0f0ff"');
    download.mockResolvedValueOnce(new Response(dark));
    expect(
      await readImage(engine, {
        id: "2",
        filename: "dark.svg",
        size: dark.length,
        url: "https://cdn.discordapp.com/attachments/1/2/dark.svg",
        proxy_url: "",
      }),
    ).toEqual(Result.ok("HELLO"));
  } finally {
    download.mockRestore();
    engine.destroy();
  }
}, 30_000);

test("image failures distinguish a refused download from unreadable bytes", async () => {
  const source = {
    id: "2",
    filename: "private.png",
    size: 128,
    url: "",
    proxy_url: "https://media.discordapp.net/attachments/1/2/private.png?ex=123",
  };
  const engine = await createReader();
  const download = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("private", { status: 403 }))
    .mockResolvedValueOnce(new Response("invalid"));
  try {
    for (const reason of ["proxy-http-403", "decode"]) {
      const result = await readImage(engine, source);
      expect(result.isErr() && result.error.message).toBe(reason);
    }
  } finally {
    download.mockRestore();
    engine.destroy();
  }
});

test("when conversion fails, OCR uses the matching signed original", async () => {
  const bytes = await raster(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16"/></svg>',
  );
  const source = {
    id: "2",
    filename: "photo.png",
    size: bytes.byteLength,
    url: "https://cdn.discordapp.com/attachments/1/2/photo.png?ex=123",
    proxy_url: "https://media.discordapp.net/attachments/1/2/photo.png?ex=123",
  };
  const engine = await createReader();
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("unsupported", { status: 415 }))
    .mockResolvedValueOnce(new Response(new Uint8Array(bytes)))
    .mockResolvedValueOnce(new Response("unsupported", { status: 415 }));
  try {
    expect((await readImage(engine, source)).isOk()).toBe(true);
    const original = request.mock.calls[1]?.[0];
    expect(original instanceof URL && original.href).toBe(source.url);
    const mismatch = await readImage(engine, { ...source, url: source.url.replace("/2/", "/3/") });
    expect(mismatch.isErr() && mismatch.error.message).toBe("source");
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    request.mockRestore();
    engine.destroy();
  }
});

test("SVG labels exclude scripts and decorative metadata", async () => {
  expect(
    labels(
      "<svg><style>.a{}</style><defs><text>hidden</text></defs><text>A &amp; <tspan>B</tspan></text><text>C</text><script>ignored</script></svg>",
    ),
  ).toBe("A & B\nC");
  expect(() => labels("<!DOCTYPE svg><svg/>")).toThrow();
  const a = {
    id: "123",
    filename: "draw.svg",
    size: 300,
    url: "https://cdn.discordapp.com/attachments/1/123/draw.svg",
    proxy_url: "",
  };
  expect(imageUrl(a, "original").hostname).toBe("cdn.discordapp.com");
  expect(() => imageUrl({ ...a, id: "456" }, "original")).toThrow();
  expect(() =>
    imageUrl({ ...a, url: "https://example.com/attachments/1/123/a.svg" }, "original"),
  ).toThrow();
  const bytes = await raster(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><path d="M1 1L99 2L99 80Z"/></svg>',
  );
  expect(Array.from(bytes.slice(0, 4))).toEqual([137, 80, 78, 71]);
});

test("legacy SVG 1.1 labels and large viewports fit the same conversion", async () => {
  expect(
    labels(
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg><text>Caption</text></svg>',
    ),
  ).toBe("Caption");
  const bytes = await raster(
    '<svg xmlns="http://www.w3.org/2000/svg" width="3671" height="4282"><path d="M1 1L99 2L99 80Z"/></svg>',
  );
  expect(new DataView(bytes.buffer, bytes.byteOffset).getUint32(20)).toBe(2048);
});
