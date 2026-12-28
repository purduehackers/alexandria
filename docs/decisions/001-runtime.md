# Bun and native builds

We use Bun 1.5.0 for TypeScript, tests, PostgreSQL and the local HTTP server. The CLI and server call the same search functions. Our two scheduled jobs each have their own Vercel root so the Discord job can run without model weights and the embedding job never receives a Discord token.

[`bun compile`](https://bun.com/blog/bun-v1.5) emits native code ahead of time. It's experimental. Build on the target platform and run the binaries before promotion. If a compiler update breaks a path, run the corresponding TypeScript entry point under the pinned Bun version while investigating.

Vercel calls a small managed Bun schedule handler. It verifies the invocation with `@vercel/schedules` and starts the compiled worker. The build selects our pinned Linux compiler even when the install environment has another Bun version.

The embedding worker loads ONNX Runtime and Sharp from the deployment package. Native dependencies need their matching Linux binaries, so that worker alone enables `--aot-allow-code-from-disk`. The CLI sends queries to an encoder over stdin locally or through SSH. This keeps model weights out of the search binaries.
