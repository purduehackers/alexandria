-- Provision a dedicated login named alexandria_app before applying.
-- Use a direct connection for the worker's session-level advisory lock.
GRANT USAGE ON SCHEMA alexandria, organizer TO alexandria_app;
GRANT SELECT ON alexandria.inputs, alexandria.documents, alexandria.spaces,
    organizer.messages, organizer.passages, organizer.channels, organizer.archive TO alexandria_app;
GRANT SELECT, INSERT ON alexandria.embeddings TO alexandria_app;
