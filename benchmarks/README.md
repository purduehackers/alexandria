# Ranked source evaluation

Run the synthetic example from the workspace root with Blood 0.0.23.

```sh
blood run benchmarks.main -- benchmarks/example/gold.tsv benchmarks/example/ranked.tsv 2
```

Both files are headerless UTF-8 TSV with one query ID and one source ID per line. Use exact, consistent IDs across files.

- In gold, list each required source once per query. Use a single `-` source for a known unanswerable query.
- In ranked, list results best first per query. Queries can interleave. Only the first K distinct sources count. Omit queries with no results. Unknown queries and `-` sources are errors.

The report lists missed sources for each query. Micro recall@K counts recovered query–source pairs over all gold pairs (2/4 here). Complete set@K counts answerable queries with every required source over all answerable queries (1/3). Missing rankings score zero. An empty denominator yields no score. Unanswerable queries are excluded from both metrics and reported separately by whether they returned results.

For paired comparisons, freeze the corpus and judgments, keep K fixed and change one retrieval setting per run. Review novel sources for relevance and judge whether the returned evidence supports an answer separately. A gold list may omit useful alternatives.
