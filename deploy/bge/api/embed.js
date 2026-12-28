import { handleSchedule } from "@vercel/schedules";
import { panic, Result } from "better-result";

export const POST = handleSchedule(async ({ name }) => {
  if (name !== "alexandria-embeddings") panic("Unexpected schedule");
  const task = await Result.tryPromise(async () => {
    const child = Bun.spawn(["./dist/worker"], {
      env: { ALEXANDRIA_DATABASE_URL: Bun.env.ALEXANDRIA_DATABASE_URL },
      stdout: "pipe",
      stderr: "ignore",
      timeout: 770_000,
    });
    const [code, output] = await Promise.all([child.exited, child.stdout.text()]);
    if (code === 0) console.info(output.trim());
    else console.error("Embedding worker exited", code);
    return code;
  });
  if (task.isErr() || task.value !== 0) panic("Embedding sync incomplete");
});
