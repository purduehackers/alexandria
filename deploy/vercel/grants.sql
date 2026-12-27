-- Dedicated login on the existing organizer schema, after the archive migration.
GRANT USAGE ON SCHEMA organizer TO alexandria_sync;
GRANT SELECT, INSERT, DELETE ON organizer.messages, organizer.passages, organizer.images TO alexandria_sync;
GRANT UPDATE (body, edited_at, mentions, reply_to, forwarded_from) ON organizer.messages TO alexandria_sync;
GRANT UPDATE (done, attempts) ON organizer.images TO alexandria_sync;
GRANT SELECT, INSERT, UPDATE ON organizer.channels TO alexandria_sync;
GRANT SELECT, UPDATE (generation, latest_message, last_scan, review_channel, review_message) ON organizer.archive TO alexandria_sync;
