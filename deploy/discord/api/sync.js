import { handleSchedule } from "@vercel/schedules";
import { panic, Result } from "better-result";

export const POST = handleSchedule(async ({ name }) => {
  if (name !== "organizer-sync") panic("Unexpected schedule");
  const task = await Result.tryPromise(async () => {
    const child = Bun.spawn(["./dist/worker"], {
      env: Object.fromEntries(
        Object.entries(Bun.env).filter(
          ([key]) => key.startsWith("DISCORD_") || key === "ORGANIZER_DATABASE_URL",
        ),
      ),
      stdout: "pipe",
      stderr: "ignore",
      timeout: 770_000,
    });
    const [code, output] = await Promise.all([child.exited, child.stdout.text()]);
    if (output.trim()) console.info(output.trim());
    if (code !== 0) console.error("Discord worker exited", code);
    return code;
  });
  if (task.isErr() || task.value !== 0) panic("Discord sync incomplete");
});
