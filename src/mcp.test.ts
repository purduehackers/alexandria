/** @fileoverview Use a real MCP client on loopback. Replace only the archive read with synthetic data. */
import { expect, test } from "bun:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Result } from "better-result";

import { failure } from "./config.ts";
import { handleMcp } from "./mcp.ts";
import { handleQuery } from "./search/specialist.ts";

const token = "m".repeat(48);
const wack = "w".repeat(48);
const cfg = {
  ALEXANDRIA_MCP_TOKEN: token,
  ALEXANDRIA_WACK_TOKEN: wack,
  ALEXANDRIA_EXCLUDE_BOT_ID: "91",
};
const question = "Who booked the workroom?";
const original = "https://discord.com/channels/100/200/301";

test("the generated adapter imports the JavaScript tools that Vercel ships", async () => {
  const file = Bun.file(`${import.meta.dir}/../.xmcp/adapter/index.js`);
  const source = await Result.tryPromise(() => file.text());
  if (source.isErr()) return expect.unreachable("Missing XMCP adapter");
  const imports = new Bun.Transpiler({ loader: "js" }).scanImports(source.value);
  const tools = imports.map((item) => item.path).filter((path) => path.includes("/src/tools/"));
  expect(tools.sort()).toEqual([
    "../../src/tools/alexandria-research.js",
    "../../src/tools/alexandria-sql.js",
    "../../src/tools/alexandria.js",
  ]);
});

function send(body: string, key = token) {
  return new Request("https://test.invalid/api/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + key,
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)),
      accept: "application/json, text/event-stream",
    },
    body,
  });
}

test("MCP and Wack credentials never grant access to the other transport", async () => {
  const req = send("bad json", wack);
  expect((await handleMcp(req, cfg)).status).toBe(401);
  expect(req.bodyUsed).toBe(false);
  expect((await handleQuery(send("{}"), cfg)).status).toBe(401);
  expect((await handleMcp(send("{}"), { ALEXANDRIA_WACK_TOKEN: wack })).status).toBe(503);
  expect((await handleMcp(send("{}"), { ALEXANDRIA_MCP_TOKEN: "short" })).status).toBe(503);
  const browser = send("{}");
  browser.headers.set("Origin", "https://elsewhere.invalid");
  expect((await handleMcp(browser, cfg)).status).toBe(403);
  expect(browser.bodyUsed).toBe(false);
  expect((await handleMcp(send("[]"), cfg)).status).toBe(400);
  expect((await handleMcp(send("x".repeat(32_769)), cfg)).status).toBe(413);
  expect((await handleMcp(send("broken"), cfg)).status).toBe(400);
  const get = new Request("https://test.invalid/api/mcp");
  expect((await handleMcp(get, cfg)).status).toBe(405);
});

test("a client discovers tools, follows citations and uses the shared action schemas", async () => {
  const reads: unknown[] = [];
  const cache: (string | null)[] = [];
  using http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const reply = await handleMcp(req, cfg, async (input) => {
        reads.push(input);
        if (input.action === "sql") return Result.ok('["source","id"]');
        if (input.action === "investigate" && input.lead.open) return Result.ok(original);
        return Result.ok("[301] Workroom confirmed.");
      });
      cache.push(reply.headers.get("Cache-Control"));
      return reply;
    },
  });
  const client = new Client({ name: "fixture", version: "1" });
  const endpoint = http.url;
  endpoint.pathname = "/api/mcp";
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: "Bearer " + token } },
  });
  await client.connect(transport);
  const list = await client.listTools();
  expect(list.tools.map((tool) => tool.name).sort()).toEqual([
    "alexandria",
    "alexandria_research",
    "alexandria_sql",
  ]);
  expect(list.tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
  const search = list.tools.find((tool) => tool.name === "alexandria");
  expect(search?.inputSchema.required).toEqual(["question"]);
  expect(search?.inputSchema.properties).toHaveProperty("lead");
  expect(JSON.stringify(list)).not.toContain(token);
  const call = (args: {
    question: string;
    action?: string;
    lead?: { open?: string; around?: string; kind?: string; path?: string };
  }) => client.callTool({ name: "alexandria", arguments: { ...args } });
  expect((await call({ question })).isError).toBe(false);
  expect(reads[0]).toEqual({ action: "investigate", value: question, lead: {}, botId: "91" });
  const opened = await call({ question, lead: { open: "301" } });
  expect(opened.content).toEqual([{ type: "text", text: original }]);
  for (const action of ["lexical", "search", "discover", "context", "related"]) {
    const value = action === "context" || action === "related" ? "301" : question;
    expect((await call({ question: value, action })).isError).toBe(false);
    expect(reads.at(-1)).toEqual({ action, value });
  }
  const sql = "SELECT message_id FROM nearest";
  const response = await client.callTool({
    name: "alexandria_sql",
    arguments: { sql, semantic: question },
  });
  expect(response.isError).toBe(false);
  expect(reads.at(-1)).toEqual({ action: "sql", value: sql, semantic: question });
  for (const args of [
    { question, action: "sql" },
    { question, botId: "99" },
    { question, lead: { open: "301", around: "301" } },
    { question, action: "lexical", lead: { kind: "ocr" } },
    { question, action: "context" },
    { question, lead: { path: "attachment" } },
  ])
    expect((await call(args)).isError).toBe(true);
  expect(reads).toHaveLength(8);
  expect(cache.every((header) => header === "no-store")).toBe(true);
  await client.close();
});

test("tool failures omit driver details and secrets, and SQL errors remain errors", async () => {
  const call = (name: string, args: { question: string } | { sql: string }) =>
    send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    );
  const failed = await handleMcp(call("alexandria", { question }), cfg, async () =>
    Result.err(failure("private diagnostic")),
  );
  const text = await failed.text();
  expect(text).toContain('"isError":true');
  expect(text).not.toContain("private diagnostic");
  const denied = await handleMcp(
    call("alexandria_sql", { sql: "DELETE FROM messages" }),
    cfg,
    async () => Result.ok("Submit one SELECT."),
  );
  expect(await denied.text()).toContain('"isError":true');
  const reply = await handleMcp(call("alexandria", { question }), cfg, async () =>
    Result.ok(
      token +
        " Bearer synthetic-secret postgres://user:password@example.invalid/db " +
        "A".repeat(25_000),
    ),
  );
  const rendered = await reply.text();
  expect(rendered).not.toContain("synthetic-secret");
  expect(rendered).not.toContain("password");
  expect(rendered).not.toContain(token);
  expect(rendered).toContain("Some results omitted");
});

test("concurrent XMCP calls keep their own reader and server-side bot exclusion", async () => {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "alexandria", arguments: { question } },
  });
  const calls = ["12345", "67890"].map(async (bot) => {
    const response = await handleMcp(
      send(body),
      { ...cfg, ALEXANDRIA_EXCLUDE_BOT_ID: bot },
      async (input) => {
        await Bun.sleep(2);
        return Result.ok(input.action === "investigate" ? bot + "/" + input.botId : "unexpected");
      },
    );
    return response.text();
  });
  const [first, second] = await Promise.all(calls);
  expect(first).toContain("12345/12345");
  expect(second).toContain("67890/67890");
});
