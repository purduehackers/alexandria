/** @fileoverview Bind each XMCP invocation to the authenticated request's reader without global credentials. */
import { AsyncLocalStorage } from "node:async_hooks";

import type { Settings } from "./config.ts";
import { type ArchiveInput, type ArchiveRead, dispatch } from "./search/specialist.ts";

export const archiveRequest = new AsyncLocalStorage<{
  cfg: Settings;
  run: ArchiveRead | undefined;
}>();

/** Keep private service credentials out of retrieved text. */
export function redact(text: string, cfg: Settings) {
  let safe = text;
  for (const secret of [cfg.ALEXANDRIA_MCP_TOKEN, cfg.ALEXANDRIA_READER_DATABASE_URL]) {
    if (secret) safe = safe.replaceAll(secret, "[redacted]");
  }
  return safe
    .replace(/Bearer\s+\S+/giu, "Bearer [redacted]")
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/giu, "[redacted]");
}

/** Only the authenticated HTTP handler can supply a reader or a bot exclusion. */
export async function answer(input: ArchiveInput) {
  const context = archiveRequest.getStore();
  if (!context)
    return { isError: true, content: [{ type: "text" as const, text: "Archive unavailable." }] };
  const { cfg, run } = context;
  const query =
    input.action === "investigate" ? { ...input, botId: cfg.ALEXANDRIA_EXCLUDE_BOT_ID } : input;
  const result = await dispatch(query, cfg, run);
  if (result.isErr()) {
    const text =
      result.error.status === 400
        ? "Check the action, message ID and filters."
        : "Archive unavailable. Retry or use lexical search.";
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
  const text = redact(result.value, cfg);
  return {
    isError: input.action === "sql" && !text.startsWith('["source"'),
    content: [{ type: "text" as const, text }],
  };
}
