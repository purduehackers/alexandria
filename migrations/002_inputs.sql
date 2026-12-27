-- Resolve current provenance without storing another copy of Discord text.
CREATE OR REPLACE VIEW alexandria.inputs AS
SELECT id AS message_id, 'body'::text AS kind, ''::text AS field_path, body AS content
FROM organizer.messages WHERE body !~ '^[[:space:]]*$'
UNION ALL
SELECT m.id, 'title', '', c.name || chr(10) || m.body
FROM organizer.messages m JOIN organizer.channels c ON m.channel_id=c.id
WHERE c.name<>'' AND m.body !~ '^[[:space:]]*$'
UNION ALL
SELECT message_id,kind,field_path,body FROM organizer.passages WHERE body !~ '^[[:space:]]*$';
CREATE OR REPLACE VIEW alexandria.documents AS
SELECT message_id,kind,field_path,sha256(convert_to(content,'UTF8')) AS input_hash FROM alexandria.inputs;
