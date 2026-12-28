import { z } from "zod";

/** Reject noncanonical IDs before they enter a URL or SQL parameter. */
export function id(value: string) {
  return /^[1-9]\d{0,18}$/u.test(value) && (value.length < 19 || value <= "9223372036854775807");
}
export const snowflake = z.string().refine(id);

/** Strip formatting controls and fold whitespace before terminal display. */
export function clean(text: string) {
  return text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim() || "…";
}

const file = z.object({ id: snowflake, filename: z.string(), content_type: z.string().optional() });
const embed = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  footer: z.object({ text: z.string() }).optional(),
  author: z.object({ name: z.string() }).optional(),
  fields: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
});
export const message = z.object({
  id: snowflake,
  channel_id: snowflake,
  timestamp: z.string(),
  type: z.number(),
  author: z.object({ id: snowflake, username: z.string(), global_name: z.string().nullish() }),
  content: z.string(),
  edited_timestamp: z.string().nullish(),
  mentions: z.array(z.object({ id: snowflake })),
  message_reference: z
    .object({ message_id: snowflake.optional(), type: z.number().optional() })
    .optional(),
  message_snapshots: z
    .array(
      z.object({
        message: z.object({
          content: z.string().optional(),
          embeds: z.array(embed).optional(),
          attachments: z.array(file).optional(),
        }),
      }),
    )
    .optional(),
  embeds: z.array(embed),
  attachments: z.array(file),
});
export type Message = z.output<typeof message>;
