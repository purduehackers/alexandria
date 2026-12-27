# Working on Alexandria

Read the [architecture](docs/architecture.md) before changing the boundary between an application and a package. Use Blood 0.0.23. Start with `blood guide`, `blood guide std` and `blood guide list` for language and toolchain references.

- Keep retrieval logic in shared packages so the CLI and server agree. Keep Discord-specific details in the connector and capture service.
- Run `blood check`, `blood lint`, and `blood test` from the repository root. Build affected entry points and run the synthetic examples. The Vercel adapter has its own [checks](deploy/vercel/README.md).
- Never check in community records, private queries, embeddings, credentials or local paths. Use invented examples for tests and docs.
- Keep model revisions, query prefixes, normalization and document recipes explicit. Treat a change of space as a migration.
- Record research in [research](research/README.md). Do not add domain-specific branches that solve individual benchmark questions.
