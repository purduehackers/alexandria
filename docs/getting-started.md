# Developing Alexandria at Purdue Hackers

The scheduled jobs already collect messages and compute embeddings. For search development, use read access to the team's PlanetScale database. You can run the tests and check the server without a Discord token or database credentials.

## Run locally

Use [Bun 1.5.0](https://bun.com/blog/bun-v1.5) at the repository root.

```sh
bun install --frozen-lockfile
bun run test
export ALEXANDRIA_API_TOKEN="$(openssl rand -hex 32)"
bun start
```

Check `http://127.0.0.1:8787/health` in a browser. Use `bun run dev` for automatic restarts while editing. Keep the same token in the terminal used for [API requests](api.md).

`bun run build` compiles the server, CLI, benchmark and both scheduled jobs. The first build downloads the pinned model and needs curl. It tests OCR and the encoder without reading Discord or PlanetScale. The native server is `./bin/server`.

## Connect to our database

Alexandria uses Bun's built-in PostgreSQL driver. Use a direct URL with `sslmode=verify-full`.

If you don't already have a configuration file, copy the [template](../.env.example) outside the checkout.

```sh
mkdir -p "$HOME/.config/alexandria"
(umask 077 && cp -n .env.example "$HOME/.config/alexandria/worker.env")
```

Set `ALEXANDRIA_DATABASE_URL` to the direct PostgreSQL connection URL and `ALEXANDRIA_GUILD_ID` to our Discord server ID. The server and local tools read `worker.env` on startup. Set `ALEXANDRIA_CONFIG` to use another file. Environment variables override values in the file.

Restart the server and try a keyword search using the [API guide](api.md). Use `context` with a message ID to open the surrounding conversation.

## Search by meaning

`search` and `discover` need an encoder for the question. Use the team's encoder host or [run the encoder locally](../src/embeddings/README.md#encoding-queries). Set `ALEXANDRIA_RUNTIME` and `ALEXANDRIA_ENCODER` to absolute paths on that host. For a remote machine, set `ALEXANDRIA_HOST` to its SSH destination.

For one-off checks from a terminal, use the same search functions without starting the server.

```sh
bun run cli lexical '"office hours"'
bun run cli context MESSAGE_ID
bun run cli discover "Why did we change the schedule?"
```

See [how we evaluate results](evaluation.md) before changing retrieval.

## Testing imports or schema changes

Use an **empty test database** for the steps below. Keep test data out of our shared database.

Full search requires [TIN](https://planetscale.com/changelog/tin-text-search) and [pgvector](https://github.com/pgvector/pgvector). For local development, [Lead](https://github.com/planetscale/lead) implements the TIN SQL interface. For imports and conversation context alone, plain PostgreSQL with migrations 001, 002, and 006 is enough.

For a full test setup, point `psql` at the test database with a role that can install extensions. Check the target with `psql -X -c '\conninfo'` before applying the migrations.

```sh
(
  set -e
  for migration in src/database/migrations/*.sql; do
    psql -X -v ON_ERROR_STOP=1 -f "$migration"
  done
)
```

After the migrations succeed, point `ALEXANDRIA_CONFIG` at a separate configuration with the test database URL, an [import role](deployment.md#database-roles), and the test server ID. Check for conflicting environment overrides. The application requires a trusted TLS connection. Set `PGSSLROOTCERT` if the database uses a private CA.

Use `./bin/alexandria preview CHANNEL_ID FILE` to inspect a Discord JSON page offline before importing it with `./bin/alexandria import CHANNEL_ID NAME FILE`. The [ingestion guide](../src/discord/README.md#reconciliation) explains how the importer handles edits and attachments.
