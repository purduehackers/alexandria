import { test, expect } from "bun:test";

import { config } from "../../vercel.ts";
import { discord, embeddings } from "./schedules.ts";

test("one deployment routes two schedules to separate private functions", () => {
  expect(config.schedules).toEqual({
    "organizer-sync": { schedule: "0 * * * *", function: "api/discord" },
    "alexandria-embeddings": { schedule: "15 * * * *", function: "api/embeddings" },
  });
  for (const job of [discord, embeddings]) {
    const route = config.functions[`api/${job.binary}.ts` as const];
    expect(route.triggers).toEqual([{ type: "schedule/v1beta" }]);
    expect(route.includeFiles).toContain(`bin/${job.binary}`);
  }
});

test("each executable receives only its own database role", () => {
  expect(embeddings.keys).toEqual(["ALEXANDRIA_DATABASE_URL"]);
  expect(discord.keys).toContain("DISCORD_BOT_TOKEN");
  expect(discord.keys).toContain("ORGANIZER_DATABASE_URL");
  expect(discord.keys).not.toContain("ALEXANDRIA_DATABASE_URL");
});

test("archive queries use the same compiled encoder and pinned model as the indexer", () => {
  const files = config.functions["api/query.ts"].includeFiles;
  expect(config.functions["api/mcp.ts"]).toEqual({
    ...config.functions["api/query.ts"],
    maxDuration: 150,
  });
  expect(files).toContain("bin/embeddings");
  expect(files).toContain("cache/**");
  expect(files).toContain("libpg-query/wasm");
  expect(files).not.toContain("bin/discord");
});
