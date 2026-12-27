# Experiment ledger

## 2026-12-27 · Can existing vectors carry more context?

Use 18 development questions with 252 previously cited question–message pairs. Each pair counts once. Direct citation recall counts how many of those pairs appear among the first k distinct messages for their question. Complete means every reference for that question was present. A different source may also support an answer. These figures do not assess generated answers or the older multi-step research pipeline.

| Trial | Single change | Hits at 12 | Hits at 100 | Complete at 100 | Question wins / ties / losses at 100 |
| --- | --- | ---: | ---: | ---: | ---: |
| D0 | Message body only | 11/242 | 34/242 | 0/18 | — |
| D1 | Mean of body and channel-prefixed body similarity | 11/242 | 43/242 | 0/18 | 8 / 9 / 1 vs D0 |
| H0 | CLI baseline with TIN, linked fields and best dense similarity | 15/252 | 36/252 | 0/18 | — |
| H1 | Average body and title similarities before taking the better of that and linked fields | 15/252 | 39/252 | 1/18 | 5 / 11 / 2 vs H0 |
| H2 | Spend part of H0's 100 slots on replies and nearby posts around the first 12 hits | 15/252 | 33/252 | 0/18 | 4 / 7 / 7 vs H0 |

D0 and D1 exclude ten references without a text body. Both rank 302,277 nonblank messages using cached BGE vectors, with capture order breaking ties. D1 gained twelve and lost three references at 100. The mean is equivalent to concatenating two separately normalized vectors and repeating the normalized query. It adds the channel name as information. It does not test a native 768-dimensional encoder.

For H0–H2, the same TIN and corpus generation covered 336,787 messages, 150,253 passages and 595,494 distinct input vectors. Ten references were accessible only through linked fields. Each run used up to 100 TIN body, 100 TIN field and 100 dense hits before fusion. Query strings and order matched the cached query manifest from an earlier generation. Offline cosine scoring used Apple Accelerate. Minor rounding differences with PostgreSQL are possible.

- H1 gained seven and lost four references at 100. At 12 it gained two and lost two. Keep H0 as the default for the twelve-result display. Evaluate H1 for wider discovery before changing the serving query.
- H2 spent 216 slots on seeds, 61 on explicit links, 951 on nearby posts and 572 on refills across 18 questions. The link snapshot matched all message IDs, bodies and channels. Prioritizing conversation expansion gained nine and displaced twelve citations. Keep context reading available on demand.
- Next compare native encoders on the same eligible sources and the same reading budget. Measure source sufficiency separately. See [evaluation](evaluation.md).

## Replay

The [macOS replay](../benchmarks/hybrid.py) combines the H0/H1 and H2 comparisons and shares the score matrix. It requires private inputs outside the repository. Use a trusted legacy run with its `vec` catalog, original sibling chunks, `questions.json` and `active-citations218.json`. Supply a replay directory with a matching `snapshot` of messages, channels, fields and digest metadata, `tin.json` containing generation and ordered per-question body and field message ID lists, and `extra.json` mapping otherwise missing input hashes to base64 little-endian float32 vectors. Include `links.json` with message ID, channel ID, epoch seconds and parent ID per row for H2.

```sh
python3 -B benchmarks/hybrid.py "$RUN" "$REPLAY_DIR"
```

Keep the replay data private. The recorded results came from separate runs of the two comparisons. Temporary exports were removed after measurement. New captures can differ as the archive grows.
