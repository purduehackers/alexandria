import { test, expect } from "bun:test";

import { database } from "./connection.ts";

test("database setup rejects URLs with unverified TLS", async () => {
  expect((await database("postgres://localhost/x?sslmode=disable")).isErr()).toBe(true);
});
