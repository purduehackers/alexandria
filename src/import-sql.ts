export const CHANNEL = `INSERT INTO organizer.channels(id,name)
        VALUES ($1::bigint,$2) ON CONFLICT(id) DO NOTHING RETURNING id`;
export const CHANGED = `WITH changed AS (
        INSERT INTO organizer.messages AS m
        SELECT * FROM jsonb_populate_recordset(NULL::organizer.messages,$1::text::jsonb)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body, edited_at=excluded.edited_at,
            mentions=excluded.mentions, reply_to=excluded.reply_to, forwarded_from=excluded.forwarded_from
        WHERE m.channel_id=excluded.channel_id AND m.author_id=excluded.author_id
            AND excluded.edited_at > coalesce(m.edited_at,m.sent_at)
        RETURNING id
    ) SELECT id::text FROM changed`;
export const CLEAN = `WITH stale AS (
            DELETE FROM organizer.images i
            WHERE i.message_id IN (SELECT jsonb_array_elements_text($1::text::jsonb)::bigint)
            AND NOT EXISTS (SELECT FROM jsonb_to_recordset($2::text::jsonb)
                AS f(message_id bigint,field_path text,attachment_id bigint)
                WHERE (i.message_id,i.field_path,i.attachment_id)=(f.message_id,f.field_path,f.attachment_id))
            RETURNING message_id,field_path
        ) DELETE FROM organizer.passages p WHERE
            (p.kind IN ('embed','forwarded_snapshot')
             AND p.message_id IN (SELECT jsonb_array_elements_text($1::text::jsonb)::bigint))
            OR (p.kind='ocr' AND (p.message_id,p.field_path) IN (SELECT * FROM stale))`;
export const PASSAGES = `INSERT INTO organizer.passages
            SELECT * FROM jsonb_populate_recordset(NULL::organizer.passages,$1::text::jsonb)
            WHERE message_id IN (SELECT jsonb_array_elements_text($2::text::jsonb)::bigint)`;
export const IMAGES = `INSERT INTO organizer.images(message_id,field_path,attachment_id)
            SELECT * FROM jsonb_to_recordset($1::text::jsonb) AS f(message_id bigint,field_path text,attachment_id bigint)
            WHERE message_id IN (SELECT jsonb_array_elements_text($2::text::jsonb)::bigint)
            ON CONFLICT DO NOTHING`;
