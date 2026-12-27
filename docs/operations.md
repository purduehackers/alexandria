# Operating Alexandria

## Database

Use a direct PostgreSQL connection with verified TLS. The importer and worker use the same session advisory lock. A transaction pooler can change sessions and break that guarantee.

1. Start with the organizer archive already populated. It supplies messages with IDs, authors, timestamps, reply links and bodies, channel names, and extracted passages. The existing TIN indexes cover message and passage bodies.
2. Apply [001](../migrations/001_vectors.sql) and [002](../migrations/002_inputs.sql) with migration privileges. The extension is named `vector`. Provision the dedicated login `ph_alexandria` with a private password outside source control and apply [003](../migrations/003_access.sql). It may select archive rows and insert embeddings. It has no need to edit the archive.
3. Put the following settings in `~/.config/alexandria/worker.env` on each host. Use mode 600. Explicit environment variables take precedence. Use absolute paths. Only the search client that connects to a remote encoder needs `ALEXANDRIA_HOST`. Omit it on the encoder host.

```dotenv
ALEXANDRIA_DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/postgres?sslmode=verify-full&sslrootcert=system
ALEXANDRIA_GUILD_ID=YOUR_DISCORD_SERVER_ID
ALEXANDRIA_RUNTIME=/absolute/path/to/bun
ALEXANDRIA_ENCODER=/absolute/path/to/encoder/embed.ts
# ALEXANDRIA_HOST=user@encoder-host
# ALEXANDRIA_CACHE=/absolute/path/to/legacy-run/vec/lookup
```

The database connection uses the system certificate bundle on macOS. Set `PGSSLROOTCERT` to override that file. An SSH client needs noninteractive public-key access to the configured host with a verified host key.

## Existing encoder

Install the existing offline inference helper alongside its own model cache and runtime dependencies. The deployed helper SHA-256 is `f4251d15fe9a882a60d427d3218dde7d5a5ad5c6fc277ff44c9638750852e998`. It uses the existing Bun 1.4.0 environment with Transformers.js 4.3.0 and ONNX Runtime 1.30.0. The CLI and worker are compiled Blood executables. Bun is confined to the external inference process for compatibility with the imported vectors.

The adapter invokes the runtime with `--no-env-file`, the script path and either `query` or `document`. Input is a UTF-8 JSON array of 1–256 strings on stdin. The helper uses cached Xenova/bge-small-en-v1.5, q8 CPU weights, a 512-token limit, CLS pooling and unit normalization. Only queries receive the retrieval prefix. The [adapter](../adapters/transport.py) verifies the model revision, weight digest, input digest, mode, vector shape, length, norm and output digest. Vectors arrive as base64 little-endian float32. The worker writes PostgreSQL vector binary format.

## Bootstrap without inference

For the existing archive format, run the importer before scheduling sync. Use the directory containing the archive chunks and the matching lookup folder.

```sh
.venv/bin/python adapters/import_cache.py "$ARCHIVE" "$ARCHIVE/$RUN/vec/lookup"
./alexandria status
./alexandria sync
./alexandria status
```

The importer validates catalog, index and chunk digests. It loads only missing live content keys in blocks of 10,000 and compares the stored vector wire bytes with their source digests. Restart after an interruption to skip committed blocks. A full import needs enough RAM for the original matrix and hash tables.

For ongoing sync, PostgreSQL is the shared cache. Each batch checks the active views for missing hashes. If a local legacy lookup is configured, its matching rows are imported first. Only remaining misses go to the encoder. A failed batch is retried on a later invocation. The nightly or hourly cadence is independent of the ingestion process.

## Scheduling

From the installed project directory on the encoder Mac, run the following once.

```sh
.venv/bin/python ops/install-worker.py
launchctl print "gui/$(id -u)/org.purduehackers.alexandria"
tail -n 10 ~/Library/Logs/org.purduehackers.alexandria/{sync,events}.log
./alexandria status
```

The installer refuses to replace a loaded job or an existing plist. It runs at load and 15 minutes after every hour, following the existing top-of-hour message sync. The Pro needs a logged-in session, database access and the pinned local encoder. Sleep or lost connectivity can delay work. The next run checks all outstanding inputs, including edits and delayed OCR. Allow up to eight batches of 256 distinct inputs per invocation. A busy worker leaves the lock owner in charge. A full final batch may leave a backlog. Check `status` for an independent count.

To unload the job use `launchctl bootout "gui/$(id -u)/org.purduehackers.alexandria"`. Move the installed plist out of LaunchAgents to keep it disabled after login.

## Embedding changes

A new body or passage needs one vector only if its exact input is missing. A channel rename can change many title inputs but leaves body vectors intact. An edit that restores a known input can reuse its previous vector. Changing a filter, a retrieval weight, the database location or the index does not change vector values.

Register a separate space before changing encoder weights, tokenization, dimensionality, pooling or another representation rule. Pin the recipe, require a matching query encoder and compare on the same corpus before switching traffic. A query-only instruction change requires new query vectors and evaluation, not a document backfill if document encoding is unchanged. Never mix distances from unrelated spaces.
