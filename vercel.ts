import type { VercelConfig } from "@vercel/config/v1";

import { discord, embeddings } from "./src/jobs/schedules.ts";

const encoderFiles =
  "bin/embeddings,cache/**,node_modules/{onnxruntime-node/{package.json,dist/**,bin/napi-v6/linux/x64/**},onnxruntime-common/**,sharp/**,@img/{sharp-linux-x64,sharp-libvips-linux-x64,colour}/**,detect-libc/**,semver/**}";

const reader = {
  maxDuration: 80,
  includeFiles: `{node_modules/libpg-query/wasm/**,${encoderFiles}}`,
};

export const config = {
  bunVersion: "1.5.x",
  regions: ["iad1"],
  installCommand:
    "if [ -x node_modules/.bin/bun ]; then ./node_modules/.bin/bun install --frozen-lockfile; else bunx bun@1.5.0 install --frozen-lockfile; fi",
  buildCommand: "bun run build:vercel",
  outputDirectory: "public",
  functions: {
    "api/discord.ts": {
      maxDuration: 800,
      triggers: [{ type: "schedule/v1beta" }],
      includeFiles: "bin/discord",
    },
    "api/query.ts": reader,
    "api/mcp.ts": { ...reader, maxDuration: 150 },
    "api/embeddings.ts": {
      maxDuration: 800,
      triggers: [{ type: "schedule/v1beta" }],
      includeFiles: `{${encoderFiles}}`,
    },
  },
  schedules: {
    [discord.name]: { schedule: discord.schedule, function: "api/discord" },
    [embeddings.name]: { schedule: embeddings.schedule, function: "api/embeddings" },
  },
} satisfies VercelConfig;
