# Search API

Use **POST `/api/query`** for a trusted integration with access to the whole archive. Use the [MCP adapter](mcp.md) for agent tool discovery. Both call the [same dispatcher](../src/search/specialist.ts).

| Interface       | Actions                                         | Authorization                    |
| --------------- | ----------------------------------------------- | -------------------------------- |
| `/api/query`    | `investigate`, `sql` and the five actions below | Wack service credential          |
| `/api/mcp`      | The same seven actions in two tools             | Dedicated MCP service credential |
| Local `/search` | Five standard actions                           | Local API token                  |

## Hosted query

Send JSON with a bearer token and Content-Length. The body limit is 32,768 bytes. Successful requests return a `result` string of at most 24,000 characters. See [service credentials](deployment.md#wack-hacker-organizer-skills).

Start with `investigate` for a question that may span conversations.

```json
{ "action": "investigate", "value": "Why did we change the workshop venue?" }
```

Each response contains a page of evidence. The caller chooses follow-ups and writes the answer. Keep the original question and add a [lead](../src/search/investigation/lead.ts). Use the returned ID in place of this synthetic one.

```json
{
  "action": "investigate",
  "value": "Why did we change the workshop venue?",
  "lead": { "open": "1300000000000000001" }
}
```

For a scoped SELECT, send `sql` with the statement in `value`. Optional `semantic` text makes the `nearest` relation available. A SQL diagnostic can appear in a successful response. Only row results start with the JSON column header `["source",…]`.

## Local search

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

Send a nonempty `value` without NUL bytes and at most 4096 bytes of JSON with a Content-Length header. Success returns text and links in `result`. Errors return a non-2xx status and an `error` string.

The default listener is `127.0.0.1:8787`. Override the port with `ALEXANDRIA_PORT`. The container listens on all interfaces inside Docker and publishes only on the host's loopback interface. Keep the API on a trusted machine.
