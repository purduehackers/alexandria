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

## Ranking

1. **Words.** The query parser keeps quoted phrases together and removes common filler outside quotes. Unquoted searches try stronger co-occurrence first and fill remaining places with broader matches. TIN ranks messages and extracted passages separately.
2. **Meaning.** The encoder maps a question into the same space as the stored documents, using its query prefix. PostgreSQL ranks by cosine distance. The best body, channel-prefixed body or linked passage represents each original message.
3. **Fusion.** Each list contributes at most 100 distinct messages. A source at position _r_ contributes `1 / (60 + r)` once per list, starting at one. The sum determines the final rank. Descending message ID breaks ties.

The response shows the first matching excerpt and all contributing ranks. A match in another representation can explain a result even if the displayed excerpt lacks a term. Follow the link for the complete original.

## Reading a hit

Copy the final number from a Discord message URL. `context` shows the message, its parent and up to eight direct replies. It also includes up to three earlier and four later messages within twelve minutes in the same channel. These are labeled as neighbors because other conversations can overlap. The local API and CLI share the same selection logic.

`related` uses the existing message-body vector and excludes the original. It needs no fresh inference. For an image-only post, search its extracted text instead.

Exact similarity scans the current model space. If the first 200 hashes produce fewer than 100 unique live messages, the query retries without that prefix limit. This prioritizes exact results over speed. Use `lexical` for a lookup that needs neither a model nor a vector scan.
