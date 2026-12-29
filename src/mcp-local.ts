/** @fileoverview Run the deployment handler on loopback for private MCP clients. */
import { Result } from "better-result";

import { POST } from "../api/mcp.ts";
import { reject } from "./agent-http.ts";

const started = Result.try(() =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: 8788,
    development: false,
    idleTimeout: 90,
    maxRequestBodySize: 32_768,
    fetch(req) {
      if (URL.parse(req.url)?.pathname !== "/api/mcp") return reject(404);
      return POST(req);
    },
    error: () => reject(500),
  }),
);
if (started.isErr()) {
  console.error("Could not start the local MCP server.");
  process.exitCode = 1;
} else console.info("Alexandria MCP listening on http://127.0.0.1:8788/api/mcp");
