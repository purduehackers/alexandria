# Architecture

Alexandria builds a searchable record as people talk. It reconstructs context when someone asks a question, so contributors can keep working in Discord without maintaining a second knowledge base.

## From Discord to original sources

```mermaid
flowchart TB
    subgraph Capture
        Bot[Discord bot] --> Sync[Scheduled channel and thread scan]
        Sync --> Reconcile[Reconcile messages and edits]
        Sync --> Media[Refresh attachment metadata]
        Media --> OCR[Recognize text and SVG labels]
        File[JSON export] --> Import[File importer]
    end
    subgraph Storage
        Reconcile --> DB[(Messages and passages)]
        Import --> DB
        OCR --> DB
        DB --> TIN[TIN body and passage indexes]
        DB --> View[Exact text and content hashes]
        View --> Missing{Vector exists?}
        Missing -->|No| Encoder[Encode missing inputs]
        Encoder --> PG[(pgvector)]
        Missing -->|Yes| Reuse[Reuse existing vector]
    end
    subgraph Retrieval
        HTTP[Search API] --> Engine[Shared search engine]
        CLI[Terminal tools] --> Engine
        Engine --> Lex[Keyword candidates]
        Engine --> Dense[Semantic candidates]
        TIN --> Lex
        PG --> Dense
        Reuse --> Dense
        Lex --> Fuse[Merge ranks by message ID]
        Dense --> Fuse
        Fuse --> Originals[Source excerpts and Discord links]
        Originals --> Gaps{Follow-up needed?}
        Gaps -->|Discover only| Lex
        Gaps -->|Stop| Output[Evidence report]
    end
```

## Where the code lives

| Module                          | What it owns                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| [Discord](../src/discord)       | Channel and thread scans, file imports, reconciliation, image text, and attribution |
| [Database](../src/database)     | Connections, migrations, and grants                                                 |
| [Embeddings](../src/embeddings) | The vector space, encoder, client, indexing, and coverage checks                    |
| [Search](../src/search)         | Request validation, queries, ranking, discovery, and evaluation                     |

The [server](../src/server.ts) and [CLI](../src/cli.ts) both call [search](../src/search/search.ts). Neither the indexer nor the API imports the CLI. The [scheduled jobs](../src/jobs.ts) use the same database connections, field extraction, and embedding definitions as local runs.

Vercel needs a function entry point in [api/worker.ts](../api/worker.ts). It passes each invocation to the appropriate compiled job. [Deployment](deployment.md) covers schedules and credentials.

## Where the boundaries matter

- A Discord outage delays capture. Existing data stays searchable.
- An encoder outage delays vectors. Keyword search, context and similarity from an already indexed post still work.
- A source edit immediately changes the live input hash. The former vector stops resolving to that version of the source.
- Opening a conversation is an explicit read. Nearby posts are not automatically treated as replies or evidence.

See [why the integrations are separate](decisions/001-runtime.md).
