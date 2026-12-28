CREATE INDEX IF NOT EXISTS message_time ON organizer.messages(channel_id, sent_at, id);
CREATE INDEX IF NOT EXISTS author_time ON organizer.messages(author_id, sent_at);
CREATE INDEX IF NOT EXISTS replies ON organizer.messages(reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS forwards ON organizer.messages(forwarded_from) WHERE forwarded_from IS NOT NULL;
CREATE INDEX IF NOT EXISTS mentions ON organizer.messages USING gin(mentions) WHERE mentions IS NOT NULL;
