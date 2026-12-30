import type { ToolMetadata } from "xmcp";
import { z } from "zod";

import { archiveRequest } from "../archive-tool.ts";
import { snowflake } from "../discord/message.ts";
import { question } from "../search/investigation/lead.ts";
import { research } from "../search/research.ts";

export const metadata: ToolMetadata = {
  name: "alexandria_research",
  description:
    "Investigate one historical question. Follow references, related conversations and screenshots. Return findings with source IDs, contradictions, gaps and original Discord fields. Use deep for a larger evidence budget. An optional scope restricts every read to the supplied channels and UTC cutoff.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
};

export const schema = z.strictObject({
  question,
  deep: z.boolean().default(false),
  scope: z
    .strictObject({ channels: z.array(snowflake).min(1).max(1200), cutoff: z.iso.datetime() })
    .optional(),
});

/** Bind research to the authenticated reader for this request. */
export default async function alexandriaResearch(input: z.output<typeof schema>) {
  const context = archiveRequest.getStore();
  const result = context && (await research(context.cfg, input));
  if (!result?.isOk())
    return {
      isError: true,
      content: [{ type: "text" as const, text: "Archive research unavailable." }],
    };
  return { content: [{ type: "text" as const, text: JSON.stringify(result.value) }] };
}
