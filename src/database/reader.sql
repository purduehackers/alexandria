-- Create a separate login named alexandria_reader before applying these grants.
GRANT USAGE ON SCHEMA organizer, alexandria, tin TO alexandria_reader;
GRANT SELECT ON organizer.archive, organizer.messages, organizer.channels, organizer.passages,
  alexandria.inputs, alexandria.spaces, alexandria.documents, alexandria.embeddings TO alexandria_reader;
ALTER ROLE alexandria_reader SET default_transaction_read_only = on;
