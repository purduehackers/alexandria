# Evaluating a search

A search for “Who chose the venue and why?” might find the booking confirmation but miss the earlier cost comparison. How well did the search work?

| Measure | What it tells you |
| --- | --- |
| Index coverage | How many distinct searchable inputs have vectors |
| Source recall at K | How many known question–source pairs appeared among the first K distinct results |
| Complete sets at K | How many answerable questions returned every required source |
| Answer sufficiency | Whether the retrieved material actually establishes the requested facts |

The [benchmark](../benchmarks/README.md) calculates source recall and complete sets. It reports unanswerable questions separately. The other measures require a database inventory or a human review.

For example, the synthetic fixture has four required pairs across three answerable questions. At two results per question, two pairs are present and one question is complete. That is 50% recall and one third complete. Neither value measures whether a generated answer is accurate.

Use [the methodology](../research/methodology.md) to compare experiments. Record alternate valid sources in the judgments. A shortlist can miss a known citation and still contain a better one.
