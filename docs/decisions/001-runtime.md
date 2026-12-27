# 001 · Runtime boundaries

The workspace uses Blood for the applications, Discord file import, search, evidence planning, database queries, embedding orchestration and evaluation. A narrow [C bridge](../../pkg/storage/pq.c) delegates database authentication and verified TLS to PostgreSQL's libpq. The [Blood PostgreSQL client](https://github.com/anomalyco/blood/blob/v0.0.23/pkg/pg/README.md) warns that its native TLS and cryptography are pre-alpha.

Two integrations are separate. The Vercel adapter uses the managed scheduler, Discord API and WebAssembly OCR libraries. The offline inference adapter uses Transformers.js and ONNX Runtime to preserve the existing embedding recipe. Both can change independently of the Blood search code as long as their contracts remain compatible.

The implementation avoids per-question routes. A new source needs a mapping from its records to stable identities and attributable passages. A new model needs a distinct space and a matching query encoder. Neither should require special cases in the ranking algorithm.
