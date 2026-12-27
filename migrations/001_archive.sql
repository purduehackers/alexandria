CREATE SCHEMA IF NOT EXISTS organizer;
CREATE TABLE IF NOT EXISTS organizer.archive (
  generation text PRIMARY KEY,
  latest_message timestamptz NOT NULL,
  last_scan timestamptz NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  review_channel bigint NOT NULL DEFAULT 0,
  review_message bigint NOT NULL DEFAULT 0
);
INSERT INTO organizer.archive(generation, latest_message, last_scan)
SELECT 'empty', 'epoch', 'epoch' WHERE NOT EXISTS (SELECT FROM organizer.archive);

CREATE TABLE IF NOT EXISTS organizer.channels (
  id bigint PRIMARY KEY,
  name text NOT NULL,
  parent_id bigint
);
CREATE TABLE IF NOT EXISTS organizer.messages (
  id bigint PRIMARY KEY,
  channel_id bigint NOT NULL,
  sent_at timestamptz NOT NULL,
  author_id bigint NOT NULL,
  username text NOT NULL,
  display_name text,
  body text NOT NULL,
  edited_at timestamptz,
  reply_to bigint,
  forwarded_from bigint,
  mentions bigint[]
);
