CREATE EXTENSION IF NOT EXISTS tin;
CREATE INDEX IF NOT EXISTS message_text ON organizer.messages USING tin(body);
CREATE INDEX IF NOT EXISTS passage_text ON organizer.passages USING tin(body);
