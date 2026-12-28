# Discord

[Channel discovery](channels.ts) resolves the configured scope. [Sync](sync.ts) reads up to 100 posts per page under a guild lock. [File imports](import.ts) accept an array of Discord messages from a single channel or thread. Both paths use [the same projection](projection.ts).

```mermaid
flowchart LR
  C[Configured channels and threads] --> S[Scan pages and review edits]
  S --> P[Project Discord fields]
  F[Validated JSON page] --> P
  P --> M[(Messages)]
  P --> T[(Passages)]
  P --> A[(Attachment IDs)]
  A --> O[Refresh URL and read image]
  O --> T
  M --> D[Confirm missing message by ID]
  D -->|Discord confirms deletion| R[Remove original and derived rows]
```

## What gets stored

| Discord field                                                 | Destination in [PostgreSQL](../database/README.md)                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `id`, `channel_id`, `author`, `timestamp`, `edited_timestamp` | Identity, author labels and timestamps on `organizer.messages`                       |
| `content`, `mentions`, `message_reference`                    | Original body, mentioned user IDs, reply target or forwarded source                  |
| `embeds[]` and `message_snapshots[]`                          | One `organizer.passages` row per nonblank text field with its kind and original path |
| `attachments[]`, including snapshots                          | An `organizer.images` row per image, keyed by message and field path                 |
| Recognized text                                               | An `ocr` passage linked to the post that carried the image                           |

A forwarded quote or screenshot can contain another person's words. Use the passage kind and original link when checking attribution.

## Reconciliation

[Scheduled writes](store.ts) recheck previews, which can change without an edit timestamp. [Offline imports](import-sql.ts) accept new messages and strictly newer edits. They leave absent posts alone and queue images without downloading them. [Review](review.ts) checks older pages for changes and verifies suspected deletions individually.

## Setup

1. Apply [001_archive.sql](../database/migrations/001_archive.sql) and [002_passages.sql](../database/migrations/002_passages.sql) to a database dedicated to one Discord server. Create a login named `alexandria_sync` and apply [the capture grants](../database/capture.sql). Use a direct connection because the worker holds a session lock keyed by guild ID.
2. Give the bot View Channel, Read Message History and Message Content access. Include Manage Threads if it should read private threads it has not joined.
3. Configure these production variables on the [Alexandria project](../../docs/deployment.md). Keep credentials in secret environment variables.

| Variable                      | Value                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `DISCORD_BOT_TOKEN`           | Bot token without a prefix                                                                     |
| `ORGANIZER_DATABASE_URL`      | Direct PostgreSQL URL with `sslmode=verify-full` and a publicly trusted certificate            |
| `DISCORD_GUILD_ID`            | Server ID                                                                                      |
| `DISCORD_CATEGORY_IDS`        | Comma-separated categories including active and archived threads and forum posts               |
| `DISCORD_CHANNEL_IDS`         | Comma-separated standalone text or announcement channels. These do not add discussion threads. |
| `DISCORD_ARCHIVE_CATEGORY_ID` | Optional overflow category. Follow previously indexed parents and their threads there.         |

Set at least one of the two ID lists. Category selection takes precedence if a channel appears in both. Removing a channel from scope preserves stored history.

## Verify and operate

Run these checks from the repository root with Bun 1.5.0. Tests use synthetic messages and local OCR assets. No credentials are needed.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test src/discord
bun run build:vercel
```

After deployment, use `vercel schedules executions list organizer-sync --json` from the linked project to inspect runs. To trigger a real import immediately, run `vercel schedules invoke organizer-sync --json`.

New channels start at the beginning. Each run rechecks the last seven days and up to 120 batches of older stored messages. Only an individual Discord lookup returning 404 with code 10008 confirms deletion. Completed pages survive a timeout.

The worker checks up to 60 pending posts per run, reads [SVG labels](svg.ts) and uses [English Tesseract OCR](ocr.ts) for drawings and raster images. It stores attachment IDs and extracted text, discarding image bytes and signed download URLs. If the media proxy refuses a WebP conversion with HTTP 415, the worker tries the [signed original](https://docs.discord.com/developers/reference#signed-attachment-cdn-urls) for that attachment. It verifies the host, attachment ID, size and pixel limit. Failed reads have a three-attempt limit. Check the backlog separately from the message scan timestamp.

If a run fails, look for `Image failures` in its logs. The counts separate Discord lookups, HTTP status codes, download limits, SVG handling, decoding and OCR. An unsuccessful attachment can fail the run even after all message pages have committed. A later clean run can still leave images at the three-attempt limit.

```sql
SELECT done, attempts, count(*) FROM organizer.images GROUP BY done, attempts;
```
