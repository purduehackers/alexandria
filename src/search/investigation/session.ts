/** @fileoverview Keep one initial search and the latest refinement in memory. Follow-up calls do not need a database transaction between turns. */
import { Result } from "better-result";
import type { SQL } from "bun";

import { failure, type Settings } from "../../config.ts";
import { id } from "../../discord/message.ts";
import { encode } from "../../embeddings/client.ts";
import { registry } from "../../embeddings/space.ts";
import { investigate, page, type Sources } from "./investigate.ts";
import type { Instruction, Lead } from "./lead.ts";

export type Session = { seen: string[]; calls: number; first?: Sources; last?: Sources };

/** Reject an invalid continuation instead of repeating a requested full read. */
export async function step(
  state: Session,
  guild: string,
  command: Instruction,
  load: (lead: Lead) => Promise<Result<Sources, { message: string }>>,
) {
  const next = "more" in command;
  const first = !next && Object.keys(command).length === 0;
  const cached = next ? state.last : first ? state.first : undefined;
  if (next && (!cached || cached.topic.lead.open))
    return Result.err(failure("Choose a search or a conversation before asking for more."));
  const found = cached ? Result.ok(cached) : await load(next ? {} : command);
  if (found.isErr()) return found;
  const sources = found.value;
  const result = page(sources, guild, state);
  state.last = sources;
  if (first) state.first = sources;
  state.calls++;
  for (const hit of result.hits) state.seen.push(...hit.shown);
  return Result.ok(result);
}

/** Do not hold an open transaction while the investigator chooses a lead or the encoder runs. */
export async function session(
  db: SQL,
  cfg: Settings,
  question: string,
  state: Session,
  command: Instruction,
) {
  const guild = cfg.ALEXANDRIA_GUILD_ID ?? "";
  if (!id(guild)) return Result.err(failure("Set ALEXANDRIA_GUILD_ID."));
  return step(state, guild, command, async (lead) => {
    const needVector = !Object.keys(lead).length;
    const encoded = needVector ? await encode(cfg, [question], "query") : undefined;
    if (encoded?.isErr()) return encoded;
    const vector = encoded?.isOk() ? encoded.value[0] : undefined;
    const result = await Result.tryPromise({
      try: async () =>
        db.begin("ISOLATION LEVEL REPEATABLE READ READ ONLY", async (tx) => {
          if (needVector) {
            const ready = await registry(tx);
            if (ready.isErr()) return Result.err(failure(ready.error.message));
          }
          return Result.ok(await investigate(tx, question, lead, undefined, vector));
        }),
      catch: () => failure("Source lookup failed. Check connectivity or narrow the search."),
    });
    return result.isErr() ? result : result.value;
  });
}
