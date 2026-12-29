/** @fileoverview Authenticate the archive client before the stateless XMCP adapter handles a request. */
import { Result } from "better-result";

import { xmcpHandler } from "../.xmcp/adapter/index.js";
import { agentBody, reject } from "./agent-http.ts";
import { archiveRequest } from "./archive-tool.ts";
import type { Settings } from "./config.ts";
import type { ArchiveRead } from "./search/specialist.ts";

/** Only trusted service clients can read the archive. Reject browser origins and batches before dispatch. */
export async function handleMcp(req: Request, cfg: Settings, run?: ArchiveRead) {
  if (req.headers.has("origin")) return reject(403);
  const request = req.clone();
  const body = await agentBody(req, [cfg.ALEXANDRIA_MCP_TOKEN]);
  if (body.isErr()) return reject(body.error.status);
  if (Array.isArray(body.value)) return reject(400);
  request.headers.delete("authorization");
  request.headers.delete("cookie");
  const response = await Result.tryPromise(() =>
    archiveRequest.run({ cfg, run }, () => xmcpHandler(request)),
  );
  if (response.isErr()) return reject(500);
  response.value.headers.set("Cache-Control", "no-store");
  return response.value;
}
