# Working on Alexandria

Start with the [development guide](../docs/getting-started.md). Run commands at the repository root. Keep tests beside the behavior they cover. The [architecture guide](../docs/architecture.md) maps each part of the application to its source.

```sh
bun run typecheck
bun run lint
bun run format --check
bun run test
bun run build
```

[Oxray](https://github.com/rayhanadev/oxray) configures Oxlint and Oxfmt. Run `bun run format` to apply formatting. Warnings fail CI. The workflow checks every rule exported by Oxray and Oxclippy and rejects inline suppressions.

Explain what changed and how you tested it. For a search change, report both recovered and displaced sources at the same result limit. For a schema change, explain how we'll migrate the data already in PlanetScale.

Keep real messages, search results and credentials out of issues, commits and screenshots. Report security issues privately using [SECURITY.md](SECURITY.md).
