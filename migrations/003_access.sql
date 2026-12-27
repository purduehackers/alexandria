-- Provision a dedicated login named ph_alexandria before applying.
-- Use a direct connection for the worker's session-level advisory lock.
GRANT USAGE ON SCHEMA alexandria, organizer TO ph_alexandria;
GRANT SELECT ON alexandria.inputs, alexandria.documents, alexandria.spaces,
    organizer.messages, organizer.passages, organizer.channels, organizer.archive TO ph_alexandria;
GRANT SELECT, INSERT ON alexandria.embeddings TO ph_alexandria;
