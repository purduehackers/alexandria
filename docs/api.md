# Search API

Run `bun start` from the repository root after [configuring the database](getting-started.md). Set `ALEXANDRIA_API_TOKEN` to a long random token in the process environment. Anyone with it can search the entire configured archive.

```sh
curl http://127.0.0.1:8787/health
curl http://127.0.0.1:8787/search \
  -H "Authorization: Bearer $ALEXANDRIA_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"action":"lexical","value":"engraving acrylic"}'
```

`GET /health` returns `{"ok":true}` without accessing the archive. `POST /search` accepts a JSON object with two fields. The action determines how Alexandria reads the value.

| Action     | Value                          | Result                                               |
| ---------- | ------------------------------ | ---------------------------------------------------- |
| `lexical`  | Keywords or a quoted phrase    | Matches in messages and extracted text               |
| `search`   | A question                     | Combined keyword and semantic matches                |
| `discover` | A question                     | Search history, cited messages, and gaps in coverage |
| `context`  | Message ID as a decimal string | Author, nearby messages, parent, and direct replies  |
| `related`  | Message ID as a decimal string | Similar messages using the stored vector             |

Send 1–400 characters in `value` and at most 4096 bytes of JSON with a Content-Length header. Success returns text and links in `result`. Errors return a non-2xx status and an `error` string.

The default listener is `127.0.0.1:8787`. Override the port with `ALEXANDRIA_PORT`. The container listens on all interfaces inside Docker and publishes only on the host's loopback interface. Keep the API on a trusted machine.
