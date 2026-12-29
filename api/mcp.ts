import { reject } from "../src/agent-http.ts";
import { handleMcp } from "../src/mcp.ts";

/** The MCP credential is independent of both Wack deployments. */
export function POST(request: Request) {
  return handleMcp(request, {
    ALEXANDRIA_MCP_TOKEN: Bun.env.ALEXANDRIA_MCP_TOKEN,
    ALEXANDRIA_GUILD_ID: Bun.env.DISCORD_GUILD_ID,
    ALEXANDRIA_READER_DATABASE_URL: Bun.env.ALEXANDRIA_READER_DATABASE_URL,
    ALEXANDRIA_EXCLUDE_BOT_ID: Bun.env.ALEXANDRIA_EXCLUDE_BOT_ID,
  });
}

/** This stateless endpoint does not provide a standalone event stream. */
export function GET() {
  return reject(405);
}
