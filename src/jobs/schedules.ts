export const discord = {
  name: "organizer-sync",
  binary: "discord",
  schedule: "0 * * * *",
  keys: [
    "ORGANIZER_DATABASE_URL",
    "DISCORD_BOT_TOKEN",
    "DISCORD_GUILD_ID",
    "DISCORD_CATEGORY_IDS",
    "DISCORD_CHANNEL_IDS",
    "DISCORD_ARCHIVE_CATEGORY_ID",
  ],
} as const;

export const embeddings = {
  name: "alexandria-embeddings",
  binary: "embeddings",
  schedule: "15 * * * *",
  keys: ["ALEXANDRIA_DATABASE_URL"],
} as const;

export type Job = typeof discord | typeof embeddings;
