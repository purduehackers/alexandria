# Working on Alexandria

Start with the [development guide](../docs/getting-started.md). The test suite runs offline once the dependencies are installed.

- [src](../src) contains the CLI, local HTTP server, manual worker, benchmark and shared search code.
- [deploy](../deploy) contains the two Vercel jobs, database migrations, and local deployment tools.
- [docs](../docs) covers the system and [retrieval research](../docs/research).

## Before opening a pull request

```sh
bun run typecheck
bun run lint
bun run format --check
bun test src
bun run build
```

[Oxray](https://github.com/rayhanadev/oxray) configures Oxlint and Oxfmt. Run `bun run format` to apply formatting. Warnings fail CI.

Run the tests and build for any worker you changed. See [Discord](../deploy/discord) and [embeddings](../deploy/bge).

Explain what changed and how you tested it. For a search change, report both recovered and displaced sources at the same result limit. For a schema change, explain how we'll migrate the data already in PlanetScale.

Keep real messages, search results and credentials out of issues, commits and screenshots. Report security issues privately using [SECURITY.md](SECURITY.md).
