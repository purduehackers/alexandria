import type { VercelConfig } from "@vercel/config/v1";

import { discord, embeddings } from "./src/jobs/schedules.ts";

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
    "api/embeddings.ts": {
      maxDuration: 800,
      triggers: [{ type: "schedule/v1beta" }],
      includeFiles:
        "{cache/**,bin/embeddings,node_modules/{onnxruntime-node/{package.json,dist/**,bin/napi-v6/linux/x64/**},onnxruntime-common/**,sharp/**,@img/{sharp-linux-x64,sharp-libvips-linux-x64,colour}/**,detect-libc/**,semver/**}}",
    },
  },
  schedules: {
    [discord.name]: { schedule: discord.schedule, function: "api/discord" },
    [embeddings.name]: { schedule: embeddings.schedule, function: "api/embeddings" },
  },
} satisfies VercelConfig;
