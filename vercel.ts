import type { VercelConfig } from "@vercel/config/v1";

import { job } from "./src/jobs.ts";

const target = job(process.env.ALEXANDRIA_JOB);
const embeddings = target.binary === "embeddings";

export const config = {
  bunVersion: "1.5.x",
  regions: ["iad1"],
  installCommand:
    "if [ -x node_modules/.bin/bun ]; then ./node_modules/.bin/bun install --frozen-lockfile; else bunx bun@1.5.0 install --frozen-lockfile; fi",
  buildCommand: "bun run build:vercel",
  outputDirectory: "public",
  functions: {
    "api/worker.ts": {
      maxDuration: 800,
      triggers: [{ type: "schedule/v1beta" }],
      includeFiles: embeddings
        ? "{cache/**,bin/embeddings,node_modules/{onnxruntime-node/{package.json,dist/**,bin/napi-v6/linux/x64/**},onnxruntime-common/**,sharp/**,@img/{sharp-linux-x64,sharp-libvips-linux-x64,colour}/**,detect-libc/**,semver/**}}"
        : "bin/discord",
    },
  },
  schedules: { [target.name]: { schedule: target.schedule, function: "api/worker" } },
} satisfies VercelConfig;
