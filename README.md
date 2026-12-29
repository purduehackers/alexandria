# Alexandria

Alexandria makes the [Purdue Hackers](https://purduehackers.com) Discord searchable by the people who run it.

An announcement might tell us when a schedule changed. To find out _why_, we used to have to remember who was involved, which channel they used, and what they called the event at the time. We tried keeping a wiki. Decisions changed faster than we could write them down.

Alexandria indexes the conversations themselves. When someone asks a question, it brings back the original messages, dates, and links so we can read what happened.

## How it works

```mermaid
flowchart LR
    D[Discord messages and threads] --> I[Capture edits, replies and image text]
    I --> P[(PostgreSQL)]
    P --> T[Keyword search with TIN]
    P --> E[Encode new text]
    E --> V[Semantic search with pgvector]
    T --> S[Rank and follow leads]
    V --> S
    S --> A[Search API]
    A --> R[Excerpts and Discord links]
```

A search combines exact matches with posts that use different wording. For questions that span several conversations, [discovery](docs/evidence-loop.md) can run two more searches based on what the first results leave unresolved. Open a result to check its replies and surrounding discussion.

## Working on Alexandria

One [Vercel project](docs/deployment.md) runs two hourly jobs and the [query API](docs/api.md). Wack Hacker uses the API to investigate questions and open original messages. The [MCP adapter](docs/mcp.md) gives trusted agents the same operations. Both require dedicated credentials.

For local development, use the CLI or the [loopback server](docs/api.md#local-search).

| Module                                 | What happens there                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Discord](src/discord/README.md)       | Read channels and threads, reconcile edits, and extract image text at the top of each hour. |
| [Database](src/database/README.md)     | Store originals, references and passages in PostgreSQL. Define indexes and database roles.  |
| [Embeddings](src/embeddings/README.md) | At 15 minutes past the hour, encode missing text and reuse vectors for identical inputs.    |
| [Search](src/search/README.md)         | Combine keyword and semantic matches, follow leads and link results to Discord.             |

The code is [MIT licensed](LICENSE). The Discord history is private. The [development guide](docs/getting-started.md) assumes access to Purdue Hackers infrastructure. Tests use synthetic data and run without credentials.

```sh
bun install --frozen-lockfile
bun run test
```

See the [architecture](docs/architecture.md) for the full data flow and [contributing guide](.github/CONTRIBUTING.md) for how we test changes.
