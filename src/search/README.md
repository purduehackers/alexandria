# How search works

Suppose someone asks “Where did we buy the workshop supplies?” A link preview may contain the supplier name, while a reply simply says “the same place as last year.” Each search method sees a different clue.

```mermaid
flowchart LR
    Q[Question] --> Terms[Terms and quoted phrases]
    Terms --> Body[TIN on message text]
    Terms --> Fields[TIN on passages]
    Q --> Encode[Encode the question]
    Encode --> Near[Exact cosine similarity]
    Near --> Resolve[Resolve hashes to live messages]
    Body --> Rank[Reciprocal rank fusion]
    Fields --> Rank
    Resolve --> Rank
    Rank --> Hits[Up to 12 linked messages]
    Hits --> Context[Open parents, replies and nearby posts]
    Hits --> Similar[Find related messages]
```

## Request and result shapes

The [server](../../docs/api.md) and CLI pass the same [request](request.ts) to [search.ts](search.ts). It accepts exactly `{ action, value }`. The trimmed value can contain 1–400 characters and no NUL bytes.

| Action     | Value                   | Reads                                              |
| ---------- | ----------------------- | -------------------------------------------------- |
| `lexical`  | Words or quoted phrases | Two TIN lists                                      |
| `search`   | Question                | Both lists plus a query vector                     |
| `discover` | Question                | One hybrid search and up to two lexical follow-ups |
| `context`  | Discord message ID      | Original, direct references and neighbors          |
| `related`  | Discord message ID      | Nearest matches to the indexed body                |

[SQL](queries.ts) returns six columns in order. [citations.ts](citations.ts) validates IDs and dates and adds the configured guild ID to build a link.

| Column                   | Meaning                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| `source`                 | Ranking list (`body`, `field`, `dense`) or conversation relation |
| `messageId`, `channelId` | Decimal strings to preserve 64-bit IDs                           |
| `timestamp`              | Time the original message was sent                               |
| `kind`                   | Text representation, such as `body` or `ocr`                     |
| `text`                   | Excerpt, capped at 320 characters in ranked lists                |

## Ranking

1. **Words.** The [query parser](keywords.ts) keeps quoted phrases together and removes common filler outside quotes. Unquoted searches try stronger co-occurrence first and fill remaining places with broader matches. TIN ranks messages and extracted passages separately.
2. **Meaning.** The encoder maps a question into the same space as the stored documents, using its query prefix. PostgreSQL ranks by cosine distance. The best body, channel-prefixed body or linked passage represents each original message.
3. **Fusion.** [rank.ts](rank.ts) combines the lists. Each list contributes at most 100 distinct messages. A source at position _r_ contributes `1 / (60 + r)` once per list, starting at one. The sum determines the final rank. Descending message ID breaks ties.

The response shows the first matching excerpt and all contributing ranks. A match in another representation can explain a result even if the displayed excerpt lacks a term. Follow the link for the complete original.

## Following leads

[Discovery](discovery.ts) finds a question term that appears in an excerpt, then searches for it alongside a term with weaker coverage. A repeated phrase in two copies of the same text counts once. The [evidence loop](../../docs/evidence-loop.md) reports gaps and stops after three searches at most. A match can be a question, an outdated answer or a quotation. Check the source before treating it as a decision.

## Reading a hit

Copy the final number from a Discord message URL. `context` shows the message, its parent and up to eight direct replies. It also includes up to three earlier and four later messages within twelve minutes in the same channel. These are labeled as neighbors because other conversations can overlap. The local API and CLI share the same selection logic.

`related` uses the existing message-body vector and excludes the original. It needs no fresh inference. For an image-only post, search its extracted text instead.

Exact similarity scans the current model space. If the first 200 hashes produce fewer than 100 unique live messages, the query retries without that prefix limit. This prioritizes exact results over speed. Use `lexical` for a lookup that needs neither a model nor a vector scan.
