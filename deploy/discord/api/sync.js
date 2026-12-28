import { resolve } from "node:path";

import { handleSchedule } from "@vercel/schedules";
import { panic, Result } from "better-result";

export const POST = handleSchedule(async ({ name }) => {
  if (name !== "organizer-sync") panic("Unexpected schedule");
  const task = await Result.tryPromise(async () => {
    const root = resolve(import.meta.dir, "..");
    const executable = resolve(root, "dist/worker");
    const binary = Bun.file(executable);
    if (!(await binary.exists())) panic("Missing compiled worker");
    const child = Bun.spawn([executable], {
      cwd: root,
      env: Object.fromEntries(
        Object.entries(Bun.env).filter(
          ([key]) => key.startsWith("DISCORD_") || key === "ORGANIZER_DATABASE_URL",
        ),
      ),
      stdout: "pipe",
      stderr: "ignore",
      timeout: 770_000,
    });
    const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (output.trim()) console.info(output.trim());
    if (code !== 0) console.error("Discord worker exited", code);
    return code;
  });
  if (task.isErr()) {
    const cause = task.error.cause;
    console.error(
      "Worker launch failed",
      cause?.name,
      cause?.code,
      cause?.syscall,
      import.meta.dir,
      process.cwd(),
      process.versions.bun,
    );
    panic("Cannot launch compiled worker");
  }
  if (task.value !== 0) panic("Discord sync incomplete");
});
