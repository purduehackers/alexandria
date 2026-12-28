# Indexing and query encoding

The `alexandria-embeddings` Vercel project builds from this directory. Set `ALEXANDRIA_DATABASE_URL` to the direct application connection with `sslmode=verify-full` in production. Its private schedule starts `api/embed` at minute 15 of each hour. The handler runs `dist/worker`. The worker skips inputs already present in the current vector space.

## Building the worker

Run in this directory with Bun 1.5.0 and curl. The first build downloads the pinned [BGE Small](https://huggingface.co/Xenova/bge-small-en-v1.5) weights and tokenizer. The build verifies their hashes and encodes a short test string using the compiled binary. This check needs no database.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
```

Use `vercel schedules executions list alexandria-embeddings --json` from the linked project to inspect runs. Use `./bin/alexandria status` from the repository root to check for missing inputs. The CLI and scheduled worker use the same session lock.

## Encoding queries

On the encoder host, install the dependencies and run `sh fetch.sh`. Set `ALEXANDRIA_RUNTIME` and `ALEXANDRIA_ENCODER` to the absolute paths of Bun and `embed.ts` on that host. Leave `ALEXANDRIA_HOST` empty to encode locally, or set it to an SSH destination with a known host key and noninteractive authentication.

The helper takes up to 256 texts on stdin. It uses quantized CPU weights, CLS pooling, unit normalization, 384 dimensions and a 512-token cap. Only queries receive the search prefix. The [client](../../src/encoder.ts) checks the input digest, model revision, weight hash, vector bytes and normalization. Keep both stdin and stdout private.
