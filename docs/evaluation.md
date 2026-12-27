# Evaluating retrieval

Can a reviewer answer more questions from the same number of sources? Run these comparisons offline before changing the default space. The numbers below are planning estimates. No quality gains have been measured here.

## Match the inputs

Use all 33 questions. Match the corpus generation, visibility and time cutoffs, message-to-input mappings, exact text hashes, relevance labels, lexical ranks and the sources each baseline search retrieved or inspected. Keep these artifacts private. Reproduce the baseline and identify which of its 40 missed citations are eligible. Report absent, changed and inaccessible references separately. A partial cache can support an intersection-only diagnostic. Require full coverage of the matched inputs for the main comparison.

## Change one variable per trial

1. Start with message bodies and the existing 384-dimensional space. Compare lexical search (TIN), exact cosine search and equal-weight reciprocal rank fusion. Sum `1 / (60 + rank)` across lists starting at rank one, with zero for absence. Resolve hashes to eligible messages first, collapse repeated hits on a message to its best rank, then break ties by stable message ID.
2. Keep the encoder fixed. Compare each input independently against the body control. Try a title plus body, then a body with up to three preceding turns in the same conversation within 12 minutes. Reserve room for the target body first and drop oldest context first. Credit only the target as a direct hit. Separately test combining body and passage ranks, sharing the same dense budget across both.
3. With approval for new models, compare small, base and large on identical bodies. Pin revision, tokenizer, query instruction, precision, CLS pooling, normalization and truncation in each space's manifest. Re-embed queries and documents together. If the runtime or quantization must change, rerun small under that configuration first. Repeat the strongest context trial with the strongest encoder to check whether the gains combine.
4. Only then test approximate indexing against exact search in the same space. Track overlap with exact top results, citation losses and p50/p95 latency under identical filters. Evaluate reranking separately on a fixed pool.

## Count evidence at equal cost

- Give each method 4,096 raw ranked message slots per question, split equally between lexical and dense in fusion. Report duplicate overlap and actual unique counts. Compare the first 100, 250, 500 and 1,000 distinct messages. Flag short lists. Repeat after excluding all baseline candidates and inspected conversations before ranking to measure incremental discovery.
- Score direct hits first. For a separate reading trial, visit each anchor then up to three earlier and four later turns within 12 minutes in the same conversation. Charge each distinct message read against the same final budget. Keep answer formatting fixed.
- Report citation Recall@k both pooled and averaged per question, recovered misses out of the eligible subset, lost hits and questions with all required findings supported. Show paired wins, ties and losses plus the largest single question's share of gains. Bootstrap paired differences by question for 95% intervals.
- Pool and shuffle the top 100 sources per method for each question. Have independent reviewers blind to method grade each source as irrelevant, useful context or direct support. Then show each method's 100-source set separately in random order and ask which required findings can be answered with citations. Record valid alternate sources, disagreements and adjudications. Prefer a larger space only if it improves complete answers across multiple questions within the agreed latency and storage limits. Confirm on fresh questions before rollout.

## Capacity

At 595,494 distinct inputs per space, [pgvector's vector type](https://github.com/pgvector/pgvector#vector-type) uses `4 × dimensions + 8` bytes per value. The [BGE model card](https://huggingface.co/BAAI/bge-small-en-v1.5#model-list) lists a 512-token limit for all three English v1.5 models.

| BGE English v1.5 | Dimensions | Bytes per vector | Vector payload | New payload per 100k distinct inputs |
| --- | ---: | ---: | ---: | ---: |
| Small | 384 | 1,544 | 0.86 GiB | 0.14 GiB |
| Base | 768 | 3,080 | 1.71 GiB | 0.29 GiB |
| Large | 1,024 | 4,104 | 2.28 GiB | 0.38 GiB |

All three spaces together require about 4.84 GiB of vector values. Count distinct rendered inputs again for each context recipe. Measure table, TOAST and index storage separately. Encoder quantization does not shrink the stored single-precision vectors.

Time a representative 10,000-input sample per recipe and record tokens per input, truncation rate, peak memory and sustained inputs per second including writes. A full space takes about 3.31 hours at 50 inputs per second or 49.6 minutes at 200, excluding index builds. These are hypothetical rates.
