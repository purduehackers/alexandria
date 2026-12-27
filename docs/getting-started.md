# Getting started

Start with the [offline example](../examples/discord/README.md) if you only want to inspect how Discord posts are represented. The following steps set up a searchable database.

## 1. Build

Use Blood 0.0.23 with Clang 16 or newer. The database client loads libpq at runtime. Install it with `brew install libpq` on macOS or install `libpq5` on Debian. Use libpq 16 or newer for system certificate support on Linux.

```sh
blood check
blood test
blood build cli.main -o alexandria
./alexandria --help
```

## 2. Prepare an empty database

Use PostgreSQL with [TIN](https://planetscale.com/changelog/tin-text-search) and [pgvector](https://github.com/pgvector/pgvector) available. The reference deployment uses PlanetScale Postgres. Standard PostgreSQL images do not ship TIN. For small test systems [Lead](https://github.com/planetscale/lead) provides a development implementation of its SQL interface.

With `psql` configured for an **empty test database** and a role that can install extensions, run the following from the repository root. This uses your existing libpq connection settings.

```sh
set -e
for migration in migrations/*.sql; do
  psql -X -v ON_ERROR_STOP=1 -f "$migration"
done
```

For a basic import and context-only test on plain PostgreSQL, apply just 001, 002, and 006. Search and indexing require the other migrations. The client requires a trusted TLS connection. Use `PGSSLROOTCERT` for a private CA.

## 3. Connect and import

Copy the [configuration template](../.env.example) into a private directory. Use your preferred editor to set the direct PostgreSQL URL and guild ID. A guild is a Discord server. The example ID works with the synthetic fixture.

```sh
mkdir -p "$HOME/.config/alexandria"
(umask 077 && cp -n .env.example "$HOME/.config/alexandria/worker.env")
```

For a different location, export `ALEXANDRIA_CONFIG` with the path. Environment variables override individual file values. The file takes plain or quoted `KEY=value` lines. It never runs shell commands.

For the import, use a role with write access to the archive tables. See [database roles](deployment.md#database-roles). Keep this sample out of a real community database.

```sh
./alexandria import 1200000000000000000 lanterns examples/discord/messages.json
./alexandria context 1300000000000000002
./alexandria lexical '"copper tape"'
```

The first import adds three messages. Running it again adds zero. The phrase search should find the link preview posted by Ada. Links in the example are fictional.

## 4. Add semantic search

Install the [BGE adapter](../deploy/bge/README.md) on an encoder host and set the runtime and script paths. Switch to an application role with permission to insert embeddings.

```sh
./alexandria sync
./alexandria status
./alexandria search "Which supplies are we bringing?"
./alexandria related 1300000000000000001
```

A zero backlog means each distinct input currently in the database has a vector. It says nothing about channels the bot has yet to read or images awaiting OCR. For ongoing use, [schedule the two workers](deployment.md).
