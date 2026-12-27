# Deployment

Run one capture service and one embedding worker for each database. The CLI and local API can use the same database. The capture service needs Discord access. The embedding worker needs the encoder and database, with no Discord bot token.

```mermaid
sequenceDiagram
    participant Discord
    participant V as Vercel schedule
    participant DB as PostgreSQL
    participant W as Blood worker
    participant B as Local BGE
    participant U as CLI or HTTP API
    V->>Discord: Read configured channels at minute 00
    V->>DB: Publish pages, edits and extracted passages
    W->>DB: Acquire session lock at minute 15
    W->>DB: Select distinct inputs missing vectors
    opt New text exists
        W->>B: Encode document batch
        B-->>W: Return vectors and receipt
        W->>DB: Insert validated vectors
    end
    W->>DB: Disconnect and release lock
    U->>DB: Read current messages and ranks
    DB-->>U: Return matching sources
```

## Database roles

After applying the [migrations](../migrations), create dedicated logins outside Git. Use a direct PostgreSQL connection for session-level locks. Grant only the access needed by each service.

- Apply [capture grants](../deploy/vercel/grants.sql) for `alexandria_sync`. Use that role for scheduled ingestion or an authorized file import.
- Apply [application grants](../deploy/grants.sql) for `alexandria_app`. It reads the source tables and can insert vectors. A search-only deployment can omit the insert privilege.
- Use the schema owner for migrations. Avoid storing owner credentials in application configuration.

## Message capture

Follow the [Vercel setup](../deploy/vercel/README.md). The worker runs at the top of each hour. It writes to a single Discord server's database and uses an explicit channel scope. Keep the schedule private. Check the capture logs and OCR queue separately.

## Embedding worker

Configure the [encoder](../deploy/bge/README.md) and [database](getting-started.md) on the worker host. Run from the checkout.

```sh
mkdir -p bin
blood build worker.main -o bin/worker
./bin/worker
./alexandria status
```

Schedule the executable with a job runner. The macOS installer uses a per-user LaunchAgent at minute 15. It runs once at load and requires a logged-in user session. A sleeping machine can delay the job. No database password is written into the plist.

```sh
./deploy/macos/install.sh
launchctl print "gui/$(id -u)/org.purduehackers.alexandria"
tail -n 10 ~/Library/Logs/org.purduehackers.alexandria/{sync,events}.log
```

To upgrade, build and test the new worker, then replace the installed executable atomically in the same directory.

```sh
dest="$HOME/.local/share/alexandria"
install -m 700 bin/worker "$dest/worker.next"
mv "$dest/worker.next" "$dest/worker"
```

A run processes at most eight batches of 256 unique inputs. The lock prevents overlapping runs. Each batch inserts in a single statement. After an interruption the next run checks for remaining hashes. A full run can leave more work for the next hour. Check `status` for coverage.

## Search API

The [HTTP server](../apps/server/README.md) is optional. It listens on loopback and requires a bearer token for search. It does not perform per-user Discord permission checks. Keep it on a trusted machine.

## Container preview

From the repository root, `docker compose -f deploy/compose.yaml run --build --rm preview` builds the workspace and previews the synthetic workshop data. The `database` profile adds a one-shot keyword search using exported database and guild settings. It expects an external PostgreSQL server. No credentials or archive records are baked into the image. The reference deployment uses native macOS binaries. Container builds are experimental.
