export const BODY = `
    SELECT 'body', id::text, channel_id::text, to_json(sent_at) #>> '{}', 'body', left(body, 320)
    FROM organizer.messages WHERE body ==> $1
    ORDER BY tin.score(ctid) DESC LIMIT $2
`;

export const FIELD = `
    WITH hits AS MATERIALIZED (
        SELECT message_id, kind, left(body, 320) AS excerpt, tin.score(ctid) AS score
        FROM organizer.passages WHERE body ==> $1
        ORDER BY score DESC LIMIT $2
    )
    SELECT 'field', m.id::text, m.channel_id::text, to_json(m.sent_at) #>> '{}', h.kind, h.excerpt
    FROM hits h JOIN organizer.messages m ON m.id = h.message_id
    ORDER BY h.score DESC, m.id DESC, h.kind, h.excerpt
`;

export const SEED = `
    SELECT e.embedding::text
    FROM alexandria.documents d JOIN alexandria.embeddings e USING (input_hash)
    WHERE d.message_id = $1 AND d.kind = 'body' AND e.space = $2
`;

export const DENSE = `
    WITH nearest AS MATERIALIZED (
        SELECT input_hash, embedding <=> $1::text::vector AS distance
        FROM alexandria.embeddings WHERE space = $2
        ORDER BY distance, input_hash LIMIT NULLIF($3::bigint, 0)
    ), best AS (
        SELECT DISTINCT ON (i.message_id) i.message_id, i.kind, left(i.content, 320) AS excerpt,
               n.distance, n.input_hash
        FROM nearest n JOIN alexandria.inputs i
          ON sha256(convert_to(i.content, 'UTF8')) = n.input_hash
        WHERE i.message_id <> $4
        ORDER BY i.message_id, n.distance, n.input_hash, i.kind, i.field_path
    )
    SELECT 'dense', m.id::text, m.channel_id::text, to_json(m.sent_at) #>> '{}', b.kind, b.excerpt
    FROM best b JOIN organizer.messages m ON m.id = b.message_id
    ORDER BY b.distance, b.input_hash, m.id DESC LIMIT $5
`;

export const CONTEXT = `
    WITH seed AS MATERIALIZED (
        SELECT id, channel_id, sent_at, reply_to FROM organizer.messages WHERE id = $1
    ), choices AS (
        SELECT id, 'seed' AS relation, 0 AS priority FROM seed
        UNION ALL SELECT reply_to, 'parent', 1 FROM seed WHERE reply_to IS NOT NULL
        UNION ALL (
            SELECT m.id, 'reply', 2 FROM organizer.messages m JOIN seed s ON m.reply_to = s.id
            ORDER BY m.sent_at, m.id LIMIT 8
        )
        UNION ALL (
            SELECT m.id, 'before', 3 FROM organizer.messages m JOIN seed s USING (channel_id)
            WHERE (m.sent_at, m.id) < (s.sent_at, s.id) AND m.sent_at >= s.sent_at - interval '12 minutes'
            ORDER BY m.sent_at DESC, m.id DESC LIMIT 3
        )
        UNION ALL (
            SELECT m.id, 'after', 3 FROM organizer.messages m JOIN seed s USING (channel_id)
            WHERE (m.sent_at, m.id) > (s.sent_at, s.id) AND m.sent_at <= s.sent_at + interval '12 minutes'
            ORDER BY m.sent_at, m.id LIMIT 4
        )
    ), picked AS (
        SELECT DISTINCT ON (id) id, relation FROM choices ORDER BY id, priority
    )
    SELECT p.relation, m.id::text, m.channel_id::text, to_json(m.sent_at) #>> '{}',
           coalesce(nullif(m.display_name, ''), m.username, m.author_id::text),
           coalesce(nullif(left(concat_ws(' ', nullif(m.body, ''), f.content), 4000), ''), '[no text]')
    FROM picked p JOIN organizer.messages m USING (id)
    LEFT JOIN LATERAL (
        SELECT string_agg('[' || kind || '] ' || left(body, 1000), ' ' ORDER BY kind, field_path) AS content
        FROM organizer.passages WHERE message_id = m.id
    ) f ON true
    ORDER BY m.sent_at, m.id
`;
