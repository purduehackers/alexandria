import type { ToolMetadata } from "xmcp";
import { z } from "zod";

import { answer } from "../archive-tool.ts";
import { lead, question } from "../search/investigation/lead.ts";
import { request } from "../search/request.ts";

export const metadata: ToolMetadata = {
  name: "alexandria",
  description:
    "Search private Discord history. Start with the question alone. Repeat it with lead.text or filters inside lead (authorName, channelName, kind, since, until). Dates use UTC with an exclusive end. Use lead.around for context and lead.open for a citable original. IDs are decimal strings. Alternatively use search (hybrid), lexical, discover, context or related. The last two take a message ID as question. Only investigate accepts a lead.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
};

export const schema = z
  .strictObject({
    question,
    action: z.enum(["investigate", ...request.shape.action.options]).default("investigate"),
    lead: lead.optional(),
  })
  .refine((q) => !q.lead || q.action === "investigate", { path: ["lead"] });

/** Keep the initial question with every lead so the archive can rank the next page. */
export default function alexandria({
  question: value,
  action,
  lead: next,
}: z.output<typeof schema>) {
  return answer(action === "investigate" ? { action, value, lead: next } : { action, value });
}
