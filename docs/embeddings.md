# Indexing and query encoding

Set `ALEXANDRIA_JOB=embeddings` on the `alexandria-embeddings` project. In production, set `ALEXANDRIA_DATABASE_URL` to the direct application connection with `sslmode=verify-full`. The hourly schedule starts `bin/embeddings` at minute 15. The worker skips inputs already present in the current vector space.

## Building the worker

Run at the repository root with Bun 1.5.0 and curl. The first build downloads the pinned [BGE Small](https://huggingface.co/Xenova/bge-small-en-v1.5) weights and tokenizer. The build verifies their hashes and encodes a short test string using the compiled binary. This check needs no database.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test src/embeddings
ALEXANDRIA_JOB=embeddings bun run build:vercel
```

Use `vercel schedules executions list alexandria-embeddings --json` from the linked project to inspect runs. Use `./bin/alexandria status` from the repository root to check for missing inputs. The manual and scheduled indexers use the same session lock.

## Encoding queries

On the encoder host, install the dependencies and run `bun run model`. Set `ALEXANDRIA_RUNTIME` and `ALEXANDRIA_ENCODER` to the absolute paths of Bun and `src/embeddings/encoder.ts` on that host. Leave `ALEXANDRIA_HOST` empty to encode locally, or set it to an SSH destination with a known host key and noninteractive authentication.

The helper takes up to 256 texts on stdin. It uses quantized CPU weights, CLS pooling, unit normalization, 384 dimensions and a 512-token cap. Only queries receive the search prefix. The [client](../src/embeddings/client.ts) checks the input digest, model revision, weight hash, vector bytes and normalization. Keep both stdin and stdout private.
