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
        Wack[Wack Hacker] --> API[POST /api/query]
        Agent[Trusted agent] --> MCP[POST /api/mcp]
        MCP --> Dispatcher[Query dispatcher]
        API --> Dispatcher
        Dispatcher --> Investigation[Investigation and source reads]
        Dispatcher --> SQL[Scoped SELECT]
        Dispatcher --> Engine[Standard search]
        HTTP[Local /search] --> Engine
        CLI[Terminal tools] --> Engine
        Engine --> Lex[Keyword candidates]
        Engine --> Dense[Semantic candidates]
        Investigation --> Lex
        Investigation --> Dense
        SQL --> Originals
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

| Module                                    | What it owns                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| [Discord](../src/discord/README.md)       | Channel and thread scans, file imports, reconciliation, image text, and attribution |
| [Database](../src/database/README.md)     | Connections, migrations, and grants                                                 |
| [Embeddings](../src/embeddings/README.md) | The vector space, encoder, client, indexing, and coverage checks                    |
| [Search](../src/search/README.md)         | Request validation, queries, ranking, and discovery                                 |
| [Evaluation](../src/evaluation/README.md) | Score ranked results against a set of known source IDs                              |
| [Jobs](../src/jobs/README.md)             | Bind Vercel schedules to the compiled executables                                   |

The [server](../src/server.ts) and [CLI](../src/cli.ts) both call [search](../src/search/search.ts). Neither the indexer nor the API imports the CLI. The [scheduled jobs](../src/jobs/schedules.ts) use the same database connections, field extraction, and embedding definitions as local runs.

One Vercel project runs two scheduled jobs and the authenticated [query](../api/query.ts) and [MCP](../api/mcp.ts) functions. Both functions use the [same dispatcher](../src/search/specialist.ts). [Deployment](deployment.md) covers schedules and credentials.

A caller starts an [investigation](../src/search/investigation/investigate.ts) with a question. Alexandria expands keyword and vector matches through explicit links, nearby posts, author identities and related terms. It returns one compact page. A caller can follow a lead, open a source or issue a [read-only SELECT](../src/database/reader.ts). The caller decides when it has enough evidence. The caller also keeps the history of previous reads.

## Where the boundaries matter

- A Discord outage delays capture. Existing data stays searchable.
- An encoder outage delays vectors. Keyword search, context and similarity from an already indexed post still work.
- A source edit immediately changes the live input hash. The former vector stops resolving to that version of the source.
- Opening a conversation is an explicit read. Nearby posts are not automatically treated as replies or evidence.

See [the runtime decision](decisions/001-runtime.md).
