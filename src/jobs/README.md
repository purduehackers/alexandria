# Scheduled jobs

[vercel.ts](../../vercel.ts) reads the two [schedules](schedules.ts) at build time. Each entry sets a schedule name, cron expression, binary name and list of environment keys. The two [function entry points](../../api) bind those settings to [run.ts](run.ts).

| Schedule                | Handler                                  | Process                                     | Lock                        |
| ----------------------- | ---------------------------------------- | ------------------------------------------- | --------------------------- |
| `organizer-sync`        | [discord.ts](../../api/discord.ts)       | [Discord capture](../discord/sync.ts)       | Guild ID                    |
| `alexandria-embeddings` | [embeddings.ts](../../api/embeddings.ts) | [Embedding worker](../embeddings/worker.ts) | Shared with manual indexing |

The launcher rejects unexpected schedule names. It starts a child with the deployment root as its working directory, forwards stdout and fails the invocation on a nonzero exit. Keep stdout limited to operational counts. The 770-second process timeout leaves 30 seconds for the function to finish.

Each worker can run while the other is busy. The database carries the handoff. Capture commits one page at a time and the indexer looks for missing content hashes. See [deployment](../../docs/deployment.md) for environment settings and execution history.
