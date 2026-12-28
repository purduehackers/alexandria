# One Bun application

We use one package, lockfile, TypeScript configuration and test suite. The [API](../../src/server.ts) and [terminal commands](../../src/cli.ts) call the same [search functions](../../src/search/search.ts). The ingestion and embedding jobs run independently so search stays available during updates.

[`bun compile`](https://bun.com/blog/bun-v1.5) emits native code ahead of time. It is experimental. Build on the target platform and run the binaries before promotion. Use the corresponding TypeScript entry point to investigate a compiler problem.

One Vercel project builds both jobs so the schema, schedules and worker versions ship together. Separate [functions](../../api) keep the model weights out of the Discord bundle. Vercel exposes project variables to both handlers. The [launcher](../../src/jobs/run.ts) limits each child process to its own credentials.

Only the embedding binary uses `--aot-allow-code-from-disk`. It loads native ONNX Runtime and Sharp libraries from its deployment package. Search sends query text to a local or SSH encoder over stdin. This keeps weights out of the search server.
