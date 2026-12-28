# Embeddings

The [scheduled worker](worker.ts) encodes text that lacks a vector. [Search](../search/README.md) encodes a question once and compares it with those vectors in PostgreSQL. Both sides check the same [model definition](space.ts).

```mermaid
flowchart TD
  D[Body, channel plus body, or passage] --> H[Hash exact UTF-8 bytes]
  H --> Exists{Hash in this space?}
  Exists -->|Yes| V[(Stored vector)]
  Exists -->|No| B[Encode a document]
  B --> V
  Q[Question] --> P[Add search prefix]
  P --> E[Encode a query]
  E --> S[Rank by cosine distance]
  V --> S
  S --> M[Resolve live message IDs]
```

## Storage contract

| Field                      | Meaning                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `space`                    | `bge-small-v1`, registered in [004_embeddings.sql](../database/migrations/004_embeddings.sql) |
| `input_hash`               | SHA-256 of the exact document bytes. Casing, spaces and line breaks matter.                   |
| `embedding`                | Unit-length pgvector with 384 dimensions                                                      |
| `dimensions`, `created_at` | PostgreSQL derives the size and timestamps the insert                                         |

[Inputs](../database/migrations/005_inputs.sql) include the original body, a variant with the channel name on the first line, and each extracted passage. Identical inputs share a vector. Edits become searchable by keyword as soon as the message commits. Semantic search picks them up when a matching hash is available. See [when to re-encode](../database/README.md#reuse-and-invalidation).

At minute 15, [indexing.ts](indexing.ts) takes a session lock, checks the model revision and recipe, and selects up to eight batches of 256 distinct missing inputs. It starts no further batch after 650 seconds. Each batch commits separately. The next pass finds any remaining hashes. Use a direct `ALEXANDRIA_DATABASE_URL` with `sslmode=verify-full`.

## Building the worker

Run at the repository root with Bun 1.5.0 and curl. The first build downloads the pinned [BGE Small](https://huggingface.co/Xenova/bge-small-en-v1.5) weights and tokenizer. The build verifies their hashes and encodes a short test string using the compiled binary. This check needs no database.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test src/embeddings
bun run build:vercel
```

Use `vercel schedules executions list alexandria-embeddings --json` from the linked project to inspect runs. Use `./bin/alexandria status` from the repository root to check for missing inputs. The manual and scheduled indexers use the same session lock.

## Encoding queries

On the encoder host, install the dependencies and run `bun run model`. Set `ALEXANDRIA_RUNTIME` and `ALEXANDRIA_ENCODER` to the absolute paths of Bun and `src/embeddings/encoder.ts` on that host. Leave `ALEXANDRIA_HOST` empty to encode locally, or set it to an SSH destination with a known host key and noninteractive authentication.

The helper takes up to 256 texts on stdin. It uses quantized CPU weights, CLS pooling, unit normalization, 384 dimensions and a 512-token cap. Only queries receive the search prefix. The [client](client.ts) checks the input digest, model revision, weight hash, vector bytes and normalization. Keep both stdin and stdout private.
