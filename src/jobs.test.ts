import { test, expect } from "bun:test";

import { Result } from "better-result";

import { job } from "./jobs.ts";

test("the capture and embedding schedules use distinct credentials and hourly slots", () => {
  const capture = job("discord");
  const index = job("embeddings");
  expect(capture.name).toBe("organizer-sync");
  expect(index.name).toBe("alexandria-embeddings");
  expect(capture.schedule).toBe("0 * * * *");
  expect(index.schedule).toBe("15 * * * *");
  expect(index.keys).toEqual(["ALEXANDRIA_DATABASE_URL"]);
  expect(capture.keys).toContain("DISCORD_BOT_TOKEN");
  expect(capture.keys).toContain("ORGANIZER_DATABASE_URL");
  expect(capture.keys).not.toContain("ALEXANDRIA_DATABASE_URL");
});
test("an unset or invalid build target cannot select a production job", () => {
  for (const value of [undefined, "", "other"])
    expect(Result.try(() => job(value)).isErr()).toBe(true);
});
