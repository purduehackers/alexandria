import { handleQuery } from "../src/search/specialist.ts";

/** Wack Hacker authenticates the Discord user before calling this server-to-server endpoint. */
export function POST(request: Request) {
  return handleQuery(request, {
    ALEXANDRIA_WACK_TOKEN: Bun.env.ALEXANDRIA_WACK_TOKEN,
    ALEXANDRIA_WACK_V3_TOKEN: Bun.env.ALEXANDRIA_WACK_V3_TOKEN,
    ALEXANDRIA_GUILD_ID: Bun.env.DISCORD_GUILD_ID,
    ALEXANDRIA_READER_DATABASE_URL: Bun.env.ALEXANDRIA_READER_DATABASE_URL,
  });
}
