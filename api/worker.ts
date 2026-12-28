import { resolve } from "node:path";

import { handleSchedule } from "@vercel/schedules";
import { Result, panic } from "better-result";

import { job } from "../src/jobs.ts";

export const POST = handleSchedule(async ({ name }) => {
  const target = job(Bun.env.ALEXANDRIA_JOB);
  if (name !== target.name) panic("Unexpected schedule");
  const task = await Result.tryPromise(async () => {
    const root = resolve(import.meta.dir, "..");
    const executable = resolve(root, "bin", target.binary);
    if (!(await Bun.file(executable).exists())) panic("Missing compiled worker");
    const child = Bun.spawn([executable], {
      cwd: root,
      env: Object.fromEntries(target.keys.map((key) => [key, Bun.env[key]])),
      stdout: "pipe",
      stderr: "ignore",
      timeout: 770_000,
    });
    const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (output.trim()) console.info(output.trim());
    return code;
  });
  if (task.isErr()) {
    const cause = task.error.cause;
    console.error("Worker launch failed", name, cause instanceof Error ? cause.name : "unknown");
    panic("Cannot launch compiled worker");
  }
  if (task.value !== 0) {
    console.error("Worker exited", name, task.value);
    panic("Scheduled job incomplete");
  }
});
