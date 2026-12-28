/** @fileoverview Reject invalid filters and ambiguous requests before any database read. */
import { z } from "zod";

import { snowflake } from "../../discord/message.ts";

export const question = z
  .string()
  .trim()
  .min(1)
  .refine((s) => Array.from(s).length <= 400 && !s.includes("\0"));
const date = z.iso.date();
const filter = {
  author: snowflake.optional(),
  authorOf: snowflake.optional(),
  channelOf: snowflake.optional(),
  authorName: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .refine((s) => !s.includes("\0"))
    .optional(),
  channelName: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .refine((s) => !s.includes("\0"))
    .optional(),
  mentions: snowflake.optional(),
  channel: snowflake.optional(),
  since: date.optional(),
  until: date.optional(),
  kind: z.enum(["body", "ocr", "embed", "forwarded_snapshot"]).optional(),
  sort: z.enum(["match", "new", "old"]).optional(),
};
export const lead = z
  .strictObject({
    text: question.optional(),
    all: z.array(question).min(1).max(8).optional(),
    any: z.array(question).min(1).max(8).optional(),
    path: question.optional(),
    anchors: z.array(snowflake).min(1).max(8).optional(),
    around: snowflake.optional(),
    open: snowflake.optional(),
    ...filter,
  })
  .refine((x) => !x.since || !x.until || x.since < x.until, { path: ["until"] })
  .refine((x) => !x.authorOf || !x.author, { path: ["author"] })
  .refine((x) => !x.channelOf || !x.channel, { path: ["channel"] })
  .refine((x) => !x.path || !!x.open, { path: ["path"] })
  .refine((x) => (!x.all && !x.any) || (!x.text && !x.anchors), { path: ["text"] })
  .refine((x) => !x.open || !x.around, { path: ["open"] })
  .refine(
    (x) =>
      (!x.open && !x.around) ||
      Object.keys(x).every((k) => ["kind", "open", "around", "path"].includes(k)),
    { path: ["text"] },
  );
export type Lead = z.output<typeof lead>;

export const instruction = z.union([lead, z.strictObject({ more: z.literal(true) })]);
export type Instruction = z.output<typeof instruction>;
