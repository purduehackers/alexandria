import { z } from "zod";

import { id } from "../discord/message.ts";

export const question = z
  .string()
  .trim()
  .min(1)
  .refine((s) => !s.includes("\0"));

export const request = z
  .strictObject({
    action: z.enum(["search", "lexical", "discover", "context", "related"]),
    value: question,
  })
  .refine((q) => !["context", "related"].includes(q.action) || id(q.value), { path: ["value"] });
export type Query = z.output<typeof request>;
