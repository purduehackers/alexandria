import { settings, type Settings } from "../config.ts";
import { withDatabase } from "../database/connection.ts";
import { encode } from "./client.ts";
import { indexMissing } from "./indexing.ts";
/** Run one bounded pass using the configured local or SSH encoder. */
export function sync(cfg: Settings) {
  return withDatabase(cfg, (db) => indexMissing(db, (texts) => encode(cfg, texts, "document")));
}

if (import.meta.main) {
  const outcome = await sync(await settings());
  if (outcome.isErr()) {
    console.error(outcome.error.message);
    process.exitCode = 1;
  } else process.stdout.write(outcome.value);
}
