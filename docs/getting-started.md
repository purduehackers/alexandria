# Developing Alexandria at Purdue Hackers

You can build the CLI and run the tests offline. To search our Discord history, ask the team for read access to the existing PlanetScale database. The scheduled jobs already import messages and compute embeddings. You don't need a Discord bot token or a new database to work on search.

## Build and test locally

Install [Blood 0.0.23](https://github.com/anomalyco/blood/releases/tag/v0.0.23) and Clang 16 or newer. From the repository root, run

```sh
blood check
blood lint
blood test
blood build cli.main -o alexandria
./alexandria preview 1200000000000000000 examples/discord/messages.json
```

The [example](../examples/discord/README.md) contains three invented messages. Look for “Pack the copper tape.” It comes from a link preview. This command reads the file and prints the extracted text without writing to a database.

## Connect to our database

Install libpq with `brew install libpq` on macOS or the `libpq5` package on Debian. Use libpq 16 or newer for system certificate support on Linux.

If you don't already have a configuration file, copy the [template](../.env.example) outside the checkout.

```sh
mkdir -p "$HOME/.config/alexandria"
(umask 077 && cp -n .env.example "$HOME/.config/alexandria/worker.env")
```

Set `ALEXANDRIA_DATABASE_URL` to the direct PostgreSQL connection URL and `ALEXANDRIA_GUILD_ID` to our Discord server ID. Despite the filename, the CLI and worker both read `worker.env`. Set `ALEXANDRIA_CONFIG` to use another file. Environment variables override values in the file.

Start with a phrase you remember. Copy a message ID from the results to open the surrounding conversation.

```sh
./alexandria lexical '"office hours"'
./alexandria context MESSAGE_ID
```

## Search by meaning

`search` and `discover` need an encoder for the question. Use the team's encoder host or [run the encoder locally](../deploy/bge/README.md). Set `ALEXANDRIA_RUNTIME` and `ALEXANDRIA_ENCODER` to the absolute paths of Bun and `embed.ts` on the machine running the encoder. For a remote machine, set `ALEXANDRIA_HOST` to its SSH destination.

```sh
./alexandria search "When did we change the schedule?"
./alexandria discover "Why did we change the schedule?"
```

For the local HTTP interface, see [the API guide](../apps/server/README.md). For changes to ranking, see [how we evaluate results](evaluation.md).

## Testing imports or schema changes

Use an **empty test database** for the steps below. Keep the example data out of our shared database.

Full search requires [TIN](https://planetscale.com/changelog/tin-text-search) and [pgvector](https://github.com/pgvector/pgvector). For local development, [Lead](https://github.com/planetscale/lead) implements the TIN SQL interface. For imports and conversation context alone, plain PostgreSQL with migrations 001, 002, and 006 is enough.

For a full test setup, point `psql` at the test database with a role that can install extensions. Check the target with `psql -X -c '\conninfo'` before applying the migrations.

```sh
(
  set -e
  for migration in migrations/*.sql; do
    psql -X -v ON_ERROR_STOP=1 -f "$migration"
  done
)
```

After all migrations succeed, point `ALEXANDRIA_CONFIG` at a separate test configuration with the test database URL, an [import role](deployment.md#database-roles), and the example guild ID from the template. Check for conflicting environment overrides. The CLI requires a trusted TLS connection. Set `PGSSLROOTCERT` if the database uses a private CA.

```sh
./alexandria import 1200000000000000000 lanterns examples/discord/messages.json
./alexandria context 1300000000000000002
./alexandria lexical '"copper tape"'
```

The first import adds three messages. Running it again adds zero. The phrase search should find the link preview. To test indexing, switch to the application role, configure the encoder, and run `./alexandria sync` followed by `./alexandria status`. See [deployment](deployment.md) for the worker schedule and database roles.
