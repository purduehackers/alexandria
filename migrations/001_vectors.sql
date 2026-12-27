CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS alexandria;
CREATE TABLE IF NOT EXISTS alexandria.spaces (
  id text PRIMARY KEY,
  model text NOT NULL, revision text NOT NULL, dimensions integer NOT NULL CHECK(dimensions > 0),
  recipe text NOT NULL, UNIQUE (id, dimensions)
);
INSERT INTO alexandria.spaces VALUES
 ('bge-small-v1','Xenova/bge-small-en-v1.5','ea104dacec62c0de699686887e3f920caeb4f3e3',
  384,'q8/cls/l2/512/exact-utf8/v1') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS alexandria.embeddings (
  space text NOT NULL, input_hash bytea NOT NULL CHECK(octet_length(input_hash)=32),
  embedding vector NOT NULL,
  dimensions integer GENERATED ALWAYS AS (vector_dims(embedding)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space,input_hash),
  FOREIGN KEY (space,dimensions) REFERENCES alexandria.spaces(id,dimensions),
  CHECK(abs(vector_norm(embedding)-1)<0.0001)
);
REVOKE ALL ON SCHEMA alexandria FROM PUBLIC;
