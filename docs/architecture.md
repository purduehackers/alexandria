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
        File[JSON export] --> Import[Blood importer]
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
        CLI[CLI] --> Engine[Shared Blood engine]
        HTTP[Local HTTP API] --> Engine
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

## Entry points

| Component | Responsibility |
| --- | --- |
| [CLI](../apps/cli) | Preview and import Discord JSON, inspect conversations, search and trigger indexing |
| [HTTP server](../apps/server) | Expose the read operations over authenticated loopback HTTP |
| [Worker](../apps/worker) | Run one bounded pass over missing embeddings |
| [Discord service](../deploy/vercel) | Fetch channel history, reconcile old messages and read images on a schedule |
| [Benchmark](../benchmarks) | Compare ranked source IDs against a reference set |

The [engine](../pkg/engine) coordinates these operations. The Discord service is independently deployable. Its contract with Blood is the [SQL schema](data-model.md). The local encoder reads texts on stdin and returns vectors with a receipt. Neither adapter needs a public inference endpoint.

## Where the boundaries matter

- A Discord outage delays capture. Existing data stays searchable.
- An encoder outage delays vectors. Keyword search, context and similarity from an already indexed post still work.
- A source edit immediately changes the live input hash. The former vector stops resolving to that version of the source.
- Opening a conversation is an explicit read. Nearby posts are not automatically treated as replies or evidence.

See [why the integrations are separate](decisions/001-runtime.md).
