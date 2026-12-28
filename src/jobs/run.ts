import { resolve } from "node:path";

import { handleSchedule } from "@vercel/schedules";
import { Result, panic } from "better-result";

import type { Job } from "./schedules.ts";

/** Bind a private schedule to one binary and restrict the environment passed to its child. */
export function scheduled(target: Job, root: string) {
  return handleSchedule(async ({ name }) => {
    if (name !== target.name) panic("Unexpected schedule");
    const task = await Result.tryPromise(async () => {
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
}
