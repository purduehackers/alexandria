# Local search API

From the workspace root, configure the same database, guild and encoder settings as the CLI. Supply a long random `ALEXANDRIA_API_TOKEN` in the process environment. The server refuses to start without it. Keep the token private. It grants read access to the configured archive.

```sh
bun run build
./bin/server
```

In a shell with the same token, check liveness or search.

```sh
curl http://127.0.0.1:8787/health
curl http://127.0.0.1:8787/search \
  -H "Authorization: Bearer $ALEXANDRIA_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"action":"lexical","value":"engraving acrylic"}'
```

`GET /health` returns `{"ok":true}` without accessing the archive. `POST /search` accepts `search`, `lexical` or `discover` with a question of 1–400 characters. For `context` or `related`, set `value` to the message ID as a decimal string. Success returns the CLI text and source links in `result`. Errors return a non-2xx status and an `error` string.

The server binds only to 127.0.0.1. Override port 8787 with `ALEXANDRIA_PORT`. Send JSON with a Content-Length of at most 4096 bytes. Only give the token to people who can read the full archive.
