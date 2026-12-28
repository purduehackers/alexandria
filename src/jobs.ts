import assert from "node:assert/strict";

/** Each Vercel project builds one job and passes only that job's settings to the executable. */
export function job(target: string | undefined) {
  if (target === "discord")
    return {
      binary: "discord",
      name: "organizer-sync",
      schedule: "0 * * * *",
      keys: [
        "ORGANIZER_DATABASE_URL",
        "DISCORD_BOT_TOKEN",
        "DISCORD_GUILD_ID",
        "DISCORD_CATEGORY_IDS",
        "DISCORD_CHANNEL_IDS",
        "DISCORD_ARCHIVE_CATEGORY_ID",
      ],
    };
  assert(target === "embeddings", "Expected ALEXANDRIA_JOB=discord or embeddings");
  return {
    binary: "embeddings",
    name: "alexandria-embeddings",
    schedule: "15 * * * *",
    keys: ["ALEXANDRIA_DATABASE_URL"],
  };
}
