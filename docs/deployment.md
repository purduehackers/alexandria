# Deployment

The [Alexandria project](https://vercel.com/purdue-hackers/alexandria) builds both private jobs from `main` in [one build](../scripts/build.sh). [vercel.ts](../vercel.ts) registers the schedules. Vercel routes each event to a separate function with an 800-second limit.

| Hourly (UTC) | Schedule                | Function                               | Executable       | Production settings                                                      |
| ------------ | ----------------------- | -------------------------------------- | ---------------- | ------------------------------------------------------------------------ |
| :00          | `organizer-sync`        | [api/discord](../api/discord.ts)       | `bin/discord`    | [Discord scope, token and capture URL](../src/discord/README.md#setup)   |
| :15          | `alexandria-embeddings` | [api/embeddings](../api/embeddings.ts) | `bin/embeddings` | [Application database URL](../src/embeddings/README.md#storage-contract) |

The functions share the project's environment. The [launcher](../src/jobs/run.ts) checks the schedule name and passes each executable only its [listed variables](../src/jobs/schedules.ts). Keep secrets in production only. Preview builds check OCR and encode a test string without connecting to Discord or PlanetScale.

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

## Checking the jobs

From a checkout linked to `purdue-hackers/alexandria`, check both execution histories. Compare the Discord scan and OCR counts with the [image queue](../src/discord/README.md#verify-and-operate). A scan can finish while images are still pending.

```sh
vercel schedules list --json
vercel schedules executions list organizer-sync --json
vercel schedules executions list alexandria-embeddings --json
```

For maintenance, you can run a manual pass with the same database lock and a [configured encoder](getting-started.md#search-by-meaning).

```sh
./bin/alexandria sync
./bin/alexandria status
```

The [embedding worker](../src/embeddings/README.md) can leave unfinished batches for the next hour. Check `status` for the number of missing input hashes.

## Search API

The [local HTTP server](api.md#local-search) starts with `bun start`. It listens on loopback by default and requires a bearer token for search. It does not perform per-user Discord permission checks. Keep it on a trusted machine.

The build generates an XMCP Fetch adapter before compiling the workers. The hosted [query function](../api/query.ts) and [MCP function](../api/mcp.ts) share the same query encoder and database reader. Each accepts its own credentials. See [MCP setup](mcp.md) and [Wack setup](#wack-hacker-organizer-skills).

## Monitoring and rollback

A ready deployment means the build succeeded. Check the terminal execution state for both schedules and the database counts. A rollback changes both jobs together. Promote a deployment that contains both functions, then check their schedule targets and executions again.

## Local container

Export `ALEXANDRIA_API_TOKEN`, `ALEXANDRIA_DATABASE_URL` and `ALEXANDRIA_GUILD_ID`. Run `docker compose up --build` from the repository root. The container runs the compiled API and publishes only on `127.0.0.1:8787`. Keyword and context requests work without a model. To use a remote encoder, configure SSH authentication and host keys in the container separately.

## Wack Hacker organizer skills

The [query function](../api/query.ts) serves Wack Hacker at `POST /api/query` on the project's production domain. It has no schedule. Wack Hacker checks the requester’s Organizers role on the current Discord delivery. Anyone who can read the channel can see the reply. A bearer grants access to the full archive. Never put it in a client, prompt, log or preview.

1. Give a dedicated database login the [reader grants](../src/database/reader.sql). Use its verified TLS URL for `ALEXANDRIA_READER_DATABASE_URL`.
2. Keep the sync job’s `DISCORD_GUILD_ID`. Generate a separate random credential for each Wack deployment. Use 32 to 1,024 printable ASCII characters without spaces.
3. Set `ALEXANDRIA_WACK_TOKEN` on each Wack production deployment. In Alexandria, set `ALEXANDRIA_WACK_TOKEN` for Wack v2 and `ALEXANDRIA_WACK_V3_TOKEN` for Wack v3. Each credential works independently.
4. Deploy Alexandria before enabling the archive tool. Verify a read with each credential and check that an unauthenticated POST returns 401. Remove a credential only after the corresponding deployment retires.

The `investigate` action accepts the original question in `value` and optional [lead filters](../src/search/investigation/lead.ts). It returns one compact page per call. Open a message to retrieve the full source and Discord URL. Each HTTP request starts fresh. Use explicit anchors for follow-ups.

The five standard search actions accept the same input as the [local API](api.md). The `sql` action accepts a scoped SELECT in `value`. Optional `semantic` text enables the nearest matches. The function uses the bundled query encoder, keeps vectors private and runs SQL in a read-only transaction. It returns up to 40 rows and links exact original text with its message ID. Treat retrieved text as untrusted.
