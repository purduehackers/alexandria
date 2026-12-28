# Deployment

Both Vercel projects use the root of `purduehackers/alexandria`, the same [build](../src/build.sh), and one [configuration](../vercel.ts). Set `ALEXANDRIA_JOB` for every environment. The [job definition](../src/jobs.ts) chooses which binary to build and which schedule to register. Keep credentials in production only.

| Vercel project          | ALEXANDRIA_JOB | Schedule                | UTC               |
| ----------------------- | -------------- | ----------------------- | ----------------- |
| `ph-organizer-sync`     | `discord`      | `organizer-sync`        | Every hour at :00 |
| `alexandria-embeddings` | `embeddings`   | `alexandria-embeddings` | Every hour at :15 |

Each project runs [api/worker.ts](../api/worker.ts) with its own credentials. The embedding project never receives the bot token. A push to `main` builds production from GitHub. Preview builds can probe the binaries without reading the archive.

Both jobs run in `iad1`. The offset usually lets capture finish before indexing. If it runs longer, the next pass collects any missed inputs.

```mermaid
sequenceDiagram
    participant Discord
    participant V as Vercel schedule
    participant DB as PostgreSQL
    participant W as Embedding schedule
    participant B as Bundled BGE
    participant U as CLI or HTTP API
    V->>Discord: Read configured channels at minute 00
    V->>DB: Publish pages, edits and extracted passages
    W->>DB: Acquire session lock at minute 15
    W->>DB: Select distinct inputs missing vectors
    opt New text exists
        W->>B: Encode document batch
        B-->>W: Return normalized vectors
        W->>DB: Insert validated vectors
    end
    W->>DB: Disconnect and release lock
    U->>DB: Read current messages and ranks
    DB-->>U: Return matching sources
```

## Database roles

After applying the [migrations](../src/database/migrations), create dedicated logins outside Git. Use a direct PostgreSQL connection for session-level locks. Grant only the access needed by each service.

- Apply [capture grants](../src/database/capture.sql) for `alexandria_sync`. Use that role for scheduled ingestion or an authorized file import.
- Apply [application grants](../src/database/application.sql) for `alexandria_app`. It reads the source tables and can insert vectors. A search-only deployment can omit the insert privilege.
- Use the schema owner for migrations. Avoid storing owner credentials in application configuration.

## Message capture

Follow the [Vercel setup](discord.md). The worker runs at the top of each hour. It writes to a single Discord server's database and uses an explicit channel scope. Keep the schedule private. Check the capture logs and OCR queue separately.

## Embedding worker

Set `ALEXANDRIA_DATABASE_URL` in production on the [embedding project](embeddings.md). The compiled worker uses the verified weights bundled at build time. It needs no SSH host, Discord credentials or inference service.

For maintenance, you can run a manual pass with the same database lock and a [configured encoder](getting-started.md#search-by-meaning).

```sh
./bin/worker
./bin/alexandria status
```

A run processes at most eight batches of 256 unique inputs. The lock prevents overlapping runs. Each batch inserts in a single statement. After an interruption the next run checks for remaining hashes. A full run can leave more work for the next hour. Check `status` for coverage.

## Search API

The [HTTP server](api.md) starts with `bun start`. It listens on loopback by default and requires a bearer token for search. It does not perform per-user Discord permission checks. Keep it on a trusted machine.

## Monitoring and rollback

From the linked Vercel project directory, run `vercel schedules executions list SCHEDULE --json`. Check the terminal execution and the worker counts. A ready deployment only confirms that a build succeeded. On a regression, promote the last working deployment for that project, then check its next execution and database progress.

## Local container

Export `ALEXANDRIA_API_TOKEN`, `ALEXANDRIA_DATABASE_URL` and `ALEXANDRIA_GUILD_ID`. Run `docker compose up --build` from the repository root. The container runs the compiled API and publishes only on `127.0.0.1:8787`. Keyword and context requests work without a model. To use a remote encoder, configure SSH authentication and host keys in the container separately.
