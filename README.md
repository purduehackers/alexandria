# Alexandria

**Alexandria turns Discord history into a searchable record of how a community works.** Ask why a venue changed, who built a tool, or where to order supplies. Alexandria finds the messages behind the decision and links back to the conversation.

A packing list might live in a link preview. Someone might volunteer in a reply two minutes later. The final change might be buried in a screenshot. Alexandria keeps each piece attached to its original post so you can see who said what, when, and what happened next.

## Try it in a minute

Install [Blood 0.0.23](https://github.com/anomalyco/blood/releases/tag/v0.0.23) and a C toolchain with Clang 16 or newer. From this checkout, preview a fictional workshop conversation. This runs offline without a Discord bot, database, or model.

```sh
blood build cli.main -o alexandria
./alexandria preview 1200000000000000000 examples/discord/messages.json
```

The [example](examples/discord/README.md) shows three posts, including a reply and a forwarded message. Look for “Pack the copper tape.” It appears in a link preview, so searching just the text people typed would miss it.

## Search your community

[Connect a database and import messages](docs/getting-started.md), or [set up hourly Discord updates](deploy/vercel/README.md). Choose which channels to include. A single installation serves one Discord server and one trusted audience.

```sh
./alexandria lexical '"copper tape"'
./alexandria search "What supplies do we need for the workshop?"
./alexandria context 1300000000000000002
./alexandria discover "Who offered to bring tools, and what did they offer?"
```

Use **lexical** for names and exact phrases. **Search** also finds similar wording. **Context** opens the parent, replies, and nearby posts. **Discover** tries follow-up searches and shows which parts of the question still lack evidence. It returns cited excerpts for a person to review. It does not write a verified answer.

## How it works

```mermaid
flowchart TD
    D[Selected Discord channels] --> I[Hourly sync]
    F[Discord JSON file] --> B[Blood importer]
    I --> M[Messages, edits and replies]
    B --> M
    I --> O[Images and OCR]
    M --> P[(PostgreSQL)]
    O --> P
    P --> T[Keyword search · TIN]
    P --> W[Embed new or changed text]
    W --> V[Semantic search · pgvector]
    Q[Question from the CLI or API] --> H[Combine ranked sources]
    T --> H
    V --> H
    H --> E[Read original messages and check coverage]
    E -->|Missing lead in discover| T
    E -->|Done or budget reached| C[Cited excerpts and remaining gaps]
```

## Explore the project

| I want to… | Start here |
| --- | --- |
| Build or run the system | [Getting started](docs/getting-started.md) · [Deployment](docs/deployment.md) |
| Add search to another app | [Local HTTP API](apps/server/README.md) |
| Understand what gets stored | [Ingestion](docs/ingestion.md) · [Data model](docs/data-model.md) |
| Understand how a question becomes evidence | [Architecture](docs/architecture.md) · [Retrieval](docs/retrieval.md) · [Evidence loop](docs/evidence-loop.md) |
| Measure a change | [Synthetic benchmark](benchmarks/README.md) · [Research](research/README.md) |
| Contribute or report a problem | [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) |

The CLI, API, indexing worker, and evaluation tools share a [Blood workspace](workspace.blood). PostgreSQL connections use libpq. Two optional adapters run on Bun for [scheduled Discord capture and OCR](deploy/vercel) and [local embedding inference](deploy/bge). The examples contain invented data.

[MIT License](LICENSE) · Purdue Hackers
