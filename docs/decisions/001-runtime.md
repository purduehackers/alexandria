# One Bun application

We use one package, lockfile, TypeScript configuration and test suite. The [API](../../src/server.ts) and [terminal commands](../../src/cli.ts) call the same [search functions](../../src/search/search.ts). The ingestion and embedding jobs run independently so search stays available during updates.

[`bun compile`](https://bun.com/blog/bun-v1.5) emits native code ahead of time. It is experimental. Build on the target platform and run the binaries before promotion. Use the corresponding TypeScript entry point to investigate a compiler problem.

Each Vercel project builds from the repository root. [`ALEXANDRIA_JOB`](../../src/jobs.ts) selects its executable, schedule and environment variable names. The [schedule handler](../../api/worker.ts) checks the schedule name before launching the binary. Keeping the projects separate limits the Discord bot token to capture and the model weights to indexing.

Only the embedding binary uses `--aot-allow-code-from-disk`. It loads native ONNX Runtime and Sharp libraries from its deployment package. Search sends query text to a local or SSH encoder over stdin. This keeps weights out of the search server.
