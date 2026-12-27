# Contributing to Alexandria

Start with the [team development guide](docs/getting-started.md). The tests and [three-message example](examples/discord/README.md) run offline. Use them for changes that don't require access to the Purdue Hackers Discord history.

## Map of the code

- `apps/` contains the command line, HTTP server and one-shot indexing worker.
- `pkg/` contains shared Blood libraries. Add reusable logic here and keep the entry points small.
- `migrations/` defines the database. When changing a table, explain how we'll migrate the data already in PlanetScale.
- `deploy/` contains platform integrations and installation scripts.
- `benchmarks/` contains executable evaluation code and synthetic fixtures. `research/` records the evidence for design decisions.

## Before opening a pull request

```sh
blood check
blood lint
blood test
blood build cli.main -o alexandria
./alexandria preview 1200000000000000000 examples/discord/messages.json
blood run benchmarks.main -- benchmarks/example/gold.tsv benchmarks/example/ranked.tsv 2
```

Explain the user-visible change and how you tested it. Include a synthetic case that would have failed before the change. For a search change, report both recovered and displaced sources at the same result limit. For a change to the Vercel adapter, also run the checks in [its README](deploy/vercel/README.md).

Never include real messages, private search results or credentials in issues, commits, snapshots, or screenshots. Report security issues privately using [SECURITY.md](SECURITY.md).
