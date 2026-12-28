# Alexandria

Alexandria searches years of conversations in the [Purdue Hackers](https://purduehackers.com) Discord and links each result back to the original message.

We built it because we kept losing the reasoning behind decisions. An announcement might tell us when a new schedule took effect. To find out _why_ we changed it, we'd have to remember who was involved, which channels they used, and what they called the event at the time.

We tried keeping a wiki. It was hard to keep up with, especially when a decision changed a few days later. With Alexandria we can look up the discussion when we need it.

## How search works

We index messages from selected channels and threads, including text from link previews and images. The CLI and HTTP API share a [search engine](docs/retrieval.md) written in TypeScript and compiled with [Bun](https://bun.com/). It combines keyword matches with messages that express the same idea in different words.

```mermaid
flowchart LR
    D[Discord] -->|Hourly sync| P[(PostgreSQL)]
    P --> T[Keyword search with TIN]
    P --> V[Semantic search with pgvector]
    T --> R[Ranked messages]
    V --> R
    R --> C[Excerpts and Discord links]
```

The [`discover` command](docs/evidence-loop.md) can run two more searches using clues from the first results. It returns the messages it found and flags parts of the question that may still need a closer look. It doesn't generate an answer.

## Working on Alexandria

The code is available under the [MIT license](LICENSE). Our Discord history is private. You can build and test the search tools without database access. The setup and deployment guides are for the Purdue Hackers team and assume access to our infrastructure.

With Bun 1.5.0 installed, run `bun install --frozen-lockfile` and `bun run build`. Start with `./bin/alexandria --help`.

- [Development setup](docs/getting-started.md) covers the local build, offline tests, and connecting to our database.
- [Architecture](docs/architecture.md) explains how messages, images, and embeddings get indexed.
- [Contributing](.github/CONTRIBUTING.md) covers the workspace and how we evaluate search changes.
- [Deployment](docs/deployment.md) covers the scheduled jobs we run.
