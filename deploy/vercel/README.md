# Discord ingestion on Vercel

Set the Vercel project root to `deploy/vercel`. The private `organizer-sync` schedule calls `api/sync` at the start of every UTC hour. This Bun adapter reads Discord and writes the PostgreSQL archive. Embedding runs separately.

## Setup

1. Apply [001_archive.sql](../../migrations/001_archive.sql) and [002_passages.sql](../../migrations/002_passages.sql) to a database dedicated to one Discord server. Create a login named `alexandria_sync` and apply [grants.sql](grants.sql). Use a direct connection because the worker holds a session lock keyed by guild ID.
2. Give the bot View Channel, Read Message History and Message Content access. Include Manage Threads if it should read private threads it has not joined.
3. Configure the variables below in a Vercel project with Schedules and an 800-second function limit. Keep credentials in secret environment variables.

| Variable                      | Value                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `DISCORD_BOT_TOKEN`           | Bot token without a prefix                                                                     |
| `ORGANIZER_DATABASE_URL`      | Direct PostgreSQL URL with `sslmode=verify-full` and a publicly trusted certificate            |
| `DISCORD_GUILD_ID`            | Server ID                                                                                      |
| `DISCORD_CATEGORY_IDS`        | Comma-separated categories including active and archived threads and forum posts               |
| `DISCORD_CHANNEL_IDS`         | Comma-separated standalone text or announcement channels. These do not add discussion threads. |
| `DISCORD_ARCHIVE_CATEGORY_ID` | Optional overflow category. Follow previously indexed parents and their threads there.         |

Set at least one of the two ID lists. For example, use `DISCORD_GUILD_ID=1`, `DISCORD_CATEGORY_IDS=2,3` and `DISCORD_CHANNEL_IDS=4` with your own IDs. Category selection takes precedence if a channel appears in both. Removing a channel from scope preserves stored history.

## Verify and operate

Run these checks from this directory with Bun 1.4. Tests use synthetic messages and local OCR assets. No credentials are needed.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
```

After deployment, use `vercel schedules executions list organizer-sync --json` from the linked project to inspect runs. To trigger a real import immediately, run `vercel schedules invoke organizer-sync --json`.

New channels start at the beginning. Each run rechecks the last seven days and up to 120 batches of older stored messages. Only an individual Discord lookup returning 404 with code 10008 confirms deletion. Completed pages survive a timeout.

The worker checks up to 60 pending posts per run, reads SVG labels and uses English Tesseract OCR for drawings and raster images. It stores attachment IDs and extracted text, discarding image bytes and signed download URLs. Errors retry up to three attempts. Check the backlog separately from the message scan timestamp.

```sql
SELECT done, attempts, count(*) FROM organizer.images GROUP BY done, attempts;
```
