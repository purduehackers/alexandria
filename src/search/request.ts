import { z } from "zod";

import { id } from "../discord/message.ts";

export const request = z
  .strictObject({
    action: z.enum(["search", "lexical", "discover", "context", "related"]),
    value: z
      .string()
      .trim()
      .min(1)
      .refine((s) => Array.from(s).length <= 400 && !s.includes("\0")),
  })
  .refine((q) => !["context", "related"].includes(q.action) || id(q.value), { path: ["value"] });
export type Query = z.output<typeof request>;
