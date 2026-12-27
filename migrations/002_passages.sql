-- A passage belongs to a message. It may quote another author or an image.
CREATE TABLE IF NOT EXISTS organizer.passages (
  message_id bigint NOT NULL REFERENCES organizer.messages(id) ON DELETE CASCADE,
  kind text NOT NULL,
  field_path text NOT NULL,
  body text NOT NULL
);
CREATE INDEX IF NOT EXISTS passage_origin ON organizer.passages(message_id);
-- Only durable attachment identities, never expiring CDN URLs or image bytes.
CREATE TABLE IF NOT EXISTS organizer.images (
  message_id bigint REFERENCES organizer.messages(id) ON DELETE CASCADE,
  field_path text,
  attachment_id bigint NOT NULL,
  done boolean NOT NULL DEFAULT false,
  attempts smallint NOT NULL DEFAULT 0,
  PRIMARY KEY (message_id,field_path)
);
CREATE INDEX IF NOT EXISTS images_pending ON organizer.images (attempts,message_id DESC)
  WHERE NOT done AND attempts < 3;
