import { sync } from "./cli.ts";
import { settings } from "./core.ts";

const outcome = await sync(await settings());
if (outcome.isErr()) {
  console.error(outcome.error.message);
  process.exitCode = 1;
} else process.stdout.write(outcome.value);
