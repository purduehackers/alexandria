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
