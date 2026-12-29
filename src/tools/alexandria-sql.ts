import type { ToolMetadata } from "xmcp";
import { z } from "zod";

import { answer } from "../archive-tool.ts";
import { semanticText, sqlText } from "../search/specialist.ts";

export const metadata: ToolMetadata = {
  name: "alexandria_sql",
  description:
    "One read-only PostgreSQL SELECT, up to 40 rows. Use messages(id, channel_id, sent_at, author_id, username, display_name, body, reply_to, forwarded_from, mentions), channels(id, name, parent_id), passages(message_id, kind, field_path, body). Supply semantic for nearest(message_id, kind, field_path, distance). Select id or message_id and the original body for a verified link.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
};

export const schema = z.strictObject({ sql: sqlText, semantic: semanticText.optional() });

/** Keep SQL in the same bounded reader as Wack's queries. */
export default function alexandriaSql({ sql: value, semantic }: z.output<typeof schema>) {
  return answer({ action: "sql", value, semantic });
}
