# Developing Alexandria at Purdue Hackers

You can build the CLI and run the tests without private data. To search our Discord history, ask the team for read access to the existing PlanetScale database. The scheduled jobs already import messages and compute embeddings. You don't need a Discord bot token or a new database to work on search.

## Build and test locally

Use [Bun 1.5.0](https://bun.com/blog/bun-v1.5). The two Vercel projects have independent lockfiles. Install all three for the full lint and test suite.

```sh
bun install --frozen-lockfile
(cd deploy/discord && bun install --frozen-lockfile)
(cd deploy/bge && bun install --frozen-lockfile)
bun run typecheck
bun run lint
bun run format --check
bun test src
bun run build
./bin/alexandria --help
```

`bun compile` builds the CLI, HTTP server, manual embedding worker and benchmark for the current machine. For fast edits use `bun run start --help` or `bun src/cli.ts`. See the [runtime notes](decisions/001-runtime.md) for platform-specific dependencies.

## Connect to our database

Alexandria uses Bun's built-in PostgreSQL driver. Use a direct URL with `sslmode=verify-full`.

If you don't already have a configuration file, copy the [template](../.env.example) outside the checkout.

```sh
mkdir -p "$HOME/.config/alexandria"
(umask 077 && cp -n .env.example "$HOME/.config/alexandria/worker.env")
```

Set `ALEXANDRIA_DATABASE_URL` to the direct PostgreSQL connection URL and `ALEXANDRIA_GUILD_ID` to our Discord server ID. Despite the filename, the CLI and worker both read `worker.env`. Set `ALEXANDRIA_CONFIG` to use another file. Environment variables override values in the file.

Start with a phrase you remember. Copy a message ID from the results to open the surrounding conversation.

```sh
./bin/alexandria lexical '"office hours"'
./bin/alexandria context MESSAGE_ID
```

## Search by meaning

`search` and `discover` need an encoder for the question. Use the team's encoder host or [run the encoder locally](../deploy/bge/README.md). Set `ALEXANDRIA_RUNTIME` and `ALEXANDRIA_ENCODER` to the absolute paths of Bun and `embed.ts` on the machine running the encoder. For a remote machine, set `ALEXANDRIA_HOST` to its SSH destination.

```sh
./bin/alexandria search "When did we change the schedule?"
./bin/alexandria discover "Why did we change the schedule?"
```

For the local HTTP interface, see [the API guide](api.md). For changes to ranking, see [how we evaluate results](evaluation.md).

## Testing imports or schema changes

Use an **empty test database** for the steps below. Keep test data out of our shared database.

Full search requires [TIN](https://planetscale.com/changelog/tin-text-search) and [pgvector](https://github.com/pgvector/pgvector). For local development, [Lead](https://github.com/planetscale/lead) implements the TIN SQL interface. For imports and conversation context alone, plain PostgreSQL with migrations 001, 002, and 006 is enough.

For a full test setup, point `psql` at the test database with a role that can install extensions. Check the target with `psql -X -c '\conninfo'` before applying the migrations.

```sh
(
  set -e
  for migration in deploy/migrations/*.sql; do
    psql -X -v ON_ERROR_STOP=1 -f "$migration"
  done
)
```

After the migrations succeed, point `ALEXANDRIA_CONFIG` at a separate configuration with the test database URL, an [import role](deployment.md#database-roles), and the test server ID. Check for conflicting environment overrides. The CLI requires a trusted TLS connection. Set `PGSSLROOTCERT` if the database uses a private CA.

Use `./bin/alexandria preview CHANNEL_ID FILE` to inspect a Discord JSON page offline before importing it with `./bin/alexandria import CHANNEL_ID NAME FILE`. The [ingestion guide](ingestion.md) explains how the importer handles edits and attachments.
