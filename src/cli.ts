/** @fileoverview Route commands before loading credentials. Offline inspection never opens the database. */
import { Result } from "better-result";

import { indexMissing } from "../deploy/bge/index.ts";
import { settings, request, failure, type Settings } from "./core.ts";
import { encode } from "./encoder.ts";
import { parsePage, preview, ingest } from "./import.ts";
import { withDatabase, search, status } from "./search.ts";

const usage = `Alexandria — find the original Discord conversation.

  alexandria search "question"          Combine keyword and semantic results
  alexandria lexical "words"            Search exact terms without an encoder
  alexandria discover "question"        Follow leads across up to three searches
  alexandria context MESSAGE_ID         Read nearby messages and direct replies
  alexandria related MESSAGE_ID         Find similar posts by stored vector
  alexandria preview CHANNEL_ID FILE       Inspect Discord JSON offline
  alexandria import CHANNEL_ID NAME FILE   Load a Discord JSON page
  alexandria status                     Count indexed inputs and pending work
  alexandria sync                       Index up to 2,048 missing inputs
`;

/** Run one bounded pass using the configured local or SSH encoder. */
export function sync(cfg: Settings) {
  return withDatabase(cfg, (db) => indexMissing(db, (texts) => encode(cfg, texts, "document")));
}

async function run(args: string[]) {
  const [action = "help", value = "", name = "", path = ""] = args;
  if (["help", "--help", "-h"].includes(action)) return Result.ok(usage);
  if ((action === "preview" && args.length === 3) || (action === "import" && args.length === 4)) {
    const parsed = await Result.tryPromise(async () =>
      Bun.file(action === "preview" ? name : path).json(),
    );
    if (parsed.isErr()) return Result.err(failure("Cannot read the supplied JSON file."));
    const page = parsePage(parsed.value, value);
    if (page.isErr()) return page;
    if (action === "preview") return Result.ok(preview(page.value, value));
    return withDatabase(await settings(), (db) => ingest(db, page.value, value, name));
  }
  if (action === "sync" && args.length === 1) return sync(await settings());
  if (action === "status" && args.length === 1) return withDatabase(await settings(), status);
  const query = request.safeParse({ action, value });
  if (args.length !== 2 || !query.success) return Result.err(failure(usage));
  return search(await settings(), query.data);
}

if (import.meta.main) {
  const output = await run(Bun.argv.slice(2));
  if (output.isErr()) {
    console.error(output.error.message);
    process.exitCode = output.error.message === usage ? 2 : 1;
  } else process.stdout.write(output.value);
}
