# PostgreSQL

One database represents one Discord server. The historical schema name `organizer` means the tables holding Discord data. It confers no Discord role or permission. The `alexandria` schema holds derived search data.

```mermaid
flowchart TB
    subgraph Postgres["PostgreSQL · PlanetScale Metal in the reference deployment"]
        C[Channels] --> M[Messages]
        M --> R[Reply and forward references]
        M --> P[Passages from embeds, forwards and images]
        M --> I[Image processing state]
        M --> K[TIN message index]
        P --> F[TIN passage index]
        C --> D[Live text inputs]
        M --> D
        P --> D
        D --> H[Hash of exact input bytes]
        H --> V[pgvector embeddings]
        S[Model and recipe] --> V
    end
    K --> Q[Hybrid retrieval]
    F --> Q
    V --> Q
    Q --> O[Original Discord messages]
```

## Schema

Apply the [migrations](migrations) in numeric order using the schema owner. The database needs the `tin` and `vector` extensions. Lines in the diagram show data flow. A referenced parent message or channel can be outside the captured set.

| Relation                                               | Key or mapping                       | Purpose                                                                       |
| ------------------------------------------------------ | ------------------------------------ | ----------------------------------------------------------------------------- |
| [organizer.archive](migrations/001_archive.sql)        | `generation`, one row by convention  | Latest message time, last completed scan and cursor for older history         |
| [organizer.channels](migrations/001_archive.sql)       | `id`                                 | Name and optional parent ID                                                   |
| [organizer.messages](migrations/001_archive.sql)       | `id`                                 | Channel, author, sent and edited times, text, mentions, reply and forward IDs |
| [organizer.passages](migrations/002_passages.sql)      | `message_id` references the original | `kind` and `field_path` locate extracted text. No unique key.                 |
| [organizer.images](migrations/002_passages.sql)        | `(message_id, field_path)`           | Current attachment ID, completion flag and attempt count                      |
| [alexandria.inputs](migrations/005_inputs.sql)         | View by message, kind and field path | Active text variants                                                          |
| [alexandria.documents](migrations/005_inputs.sql)      | View over inputs                     | Maps each variant to its exact content hash                                   |
| [alexandria.spaces](migrations/004_embeddings.sql)     | `id`                                 | Model, revision, dimensions and recipe                                        |
| [alexandria.embeddings](migrations/004_embeddings.sql) | `(space, input_hash)`                | Normalized vector, dimension check and creation time                          |

[TIN indexes](migrations/003_search.sql) cover message and passage text. [Conversation indexes](migrations/006_conversations.sql) support time, author and reference lookups. [Semantic search](../search/queries.ts) computes exact cosine distance in the selected space.

## Connections

[connection.ts](connection.ts) requires verified TLS. Use direct sessions for the worker locks. [Capture grants](capture.sql) let `alexandria_sync` reconcile source records. [Application grants](application.sql) let `alexandria_app` read sources and insert embeddings. Search alone only needs read access.

## Identity and attribution

- `organizer.channels` maps IDs to names and parents. `messages` stores the author ID, observed display labels, timestamps, original text and links. Discord snowflakes remain decimal strings at JSON boundaries and PostgreSQL bigint values in storage.
- `passages` attaches extracted text to a message by kind and field path. A quote in a forwarded post is not necessarily a statement by the sender. `images` tracks attachment identities and OCR attempts.
- Conversation views are assembled on demand from reply IDs, channel IDs and timestamps. No persistent conversation classification is assumed.

## Reuse and invalidation

`alexandria.inputs` exposes the body, a second version prefixed by channel name and a newline, and individual passages. `documents` maps each source to a SHA-256 hash of exact UTF-8 input bytes. The primary key of `embeddings` is the pair of model space and input hash. Many messages can use one vector while retaining separate source links.

| Change                                                               | Work required                                                               |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Repeated text, a database move, index rebuild or new ranking weights | Reuse stored vectors                                                        |
| Edited text or newly extracted OCR                                   | Encode the changed inputs if their hashes are absent                        |
| Channel rename                                                       | Check the channel-prefixed forms again                                      |
| New model weights, dimensions, pooling or document recipe            | Create a separate space and backfill its documents before switching queries |

Deleting a message removes its live mappings. Unreferenced hashes and vectors can remain stored. Deleting derived data permanently requires checking for remaining users of each hash and handling backups separately.

The [migrations](migrations) use a dimension check against the model registry. The running encoder uses a single 384-dimensional configuration. Supporting a second live encoder also requires a compatible query adapter and explicit selection.
