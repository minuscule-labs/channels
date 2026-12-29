import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { agentMcpConfiguration, createAgentInspectionMcpServer, AGENT_MCP_TOOL, AGENT_MCP_TIMEOUT_MS } from "../src/agent-mcp.ts";
import { createMcpInspectionFixture } from "./fixtures/agent-mcp.ts";

const fakeKey = `chak_${"a".repeat(32)}_${"b".repeat(43)}`;
const cli = fileURLToPath(new URL("../src/local-cli.js", import.meta.url));
function latch() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { resolve, promise }; }
async function mockApi(t: test.TestContext, handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const address = server.address(); assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}
async function memoryClient(t: test.TestContext, apiOrigin: string) {
  const server = createAgentInspectionMcpServer({ apiOrigin, apiKey: fakeKey });
  const client = new Client({ name: "mcp-contract-test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  return client;
}
const invoke = async (client: Client, conversationId = "permitted") => CallToolResultSchema.parse(await client.callTool({ name: AGENT_MCP_TOOL, arguments: { conversationId } }));

test("MCP configuration: only numeric loopback origins and privately supplied inspection keys", () => {
  assert.deepEqual(agentMcpConfiguration({ CHANNELS_API_KEY: fakeKey }), { apiKey: fakeKey, apiOrigin: "http://127.0.0.1:47411" });
  assert.equal(agentMcpConfiguration({ CHANNELS_API_KEY: fakeKey, CHANNELS_API_URL: "http://[::1]:47100/" }).apiOrigin, "http://[::1]:47100");
  for (const source of ["https://example.com", "http://localhost:47411", "http://0.0.0.0", "http://127.0.0.1/local",
    "http://127.0.0.1?key=private", "http://secret@127.0.0.1", "http://127.0.0.1/#private", " http://127.0.0.1"])
    assert.throws(() => agentMcpConfiguration({ CHANNELS_API_KEY: fakeKey, CHANNELS_API_URL: source }), { message: "CHANNELS_API_URL must be a numeric-loopback HTTP origin." });
  for (const key of [undefined, "private-credential", fakeKey + "\n"])
    assert.throws(() => agentMcpConfiguration({ CHANNELS_API_KEY: key }), { message: "Set CHANNELS_API_KEY privately to an active MinuCrew API key." });
});

test("MCP CLI setup diagnostics do not echo private environment values", { timeout: 10_000 }, async () => {
  const child = spawn(process.execPath, [cli, "mcp"], { env: { ...process.env,
    CHANNELS_API_URL: "http://private-user:private-password@example.com", CHANNELS_API_KEY: fakeKey } });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
  const [code] = await once(child, "exit");
  assert.equal(code, 1); assert.equal(stdout, "");
  assert.ok(stderr.includes("CHANNELS_API_URL must be a numeric-loopback HTTP origin."));
  for (const secret of ["private-user", "private-password", "example.com", fakeKey]) assert.ok(!stderr.includes(secret));
});

test("MCP stdio: real daemon and key permissions, strict schema, no data mutation, revocation and clean close", { timeout: 20_000 }, async t => {
  const fixture = await createMcpInspectionFixture(); t.after(fixture.close);
  const client = new Client({ name: "real-stdio-test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], stderr: "pipe",
    env: { CHANNELS_API_URL: fixture.apiOrigin, CHANNELS_API_KEY: fixture.issue.secret } });
  let stderr = ""; transport.stderr?.on("data", chunk => { stderr += chunk; });
  t.after(() => client.close());
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), [AGENT_MCP_TOOL, "conversation_messages", "conversation_search", "conversation_thread_create",
    "routine_list", "routine_runs", "routine_create", "routine_change"]);
  assert.equal(tools[0]!.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(tools[0]!.inputSchema.properties!), ["conversationId"]);
  const before = { messages: await fixture.client.listMessages(fixture.conversation.id),
    cursor: await fixture.client.getCursor(fixture.conversation.id, fixture.agent.id), bindings: await fixture.store.listConversationBindings(fixture.conversation.id) };
  const result = await invoke(client, fixture.conversation.id);
  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent!.conversationId, fixture.conversation.id);
  assert.equal((result.structuredContent!.participants as Array<{ runtime?: { state: string } }>)[1]!.runtime!.state, "unbound");
  const denied = await invoke(client, fixture.denied.id);
  assert.equal(denied.isError, true); assert.deepEqual(denied.structuredContent, { error: "target_unavailable" });
  const malformed = await client.callTool({ name: AGENT_MCP_TOOL, arguments: { conversationId: fixture.conversation.id, url: "http://other", token: "MODEL_SUPPLIED_SENTINEL" } });
  assert.equal(malformed.isError, true); assert.ok(!JSON.stringify(malformed).includes("MODEL_SUPPLIED_SENTINEL"));
  assert.equal((await client.callTool({ name: "agent_start", arguments: {} })).isError, true);
  await fixture.revoke();
  const revoked = await invoke(client, fixture.conversation.id);
  assert.equal(revoked.isError, true); assert.deepEqual(revoked.structuredContent, { error: "unauthenticated" });
  assert.deepEqual({ messages: await fixture.client.listMessages(fixture.conversation.id),
    cursor: await fixture.client.getCursor(fixture.conversation.id, fixture.agent.id), bindings: await fixture.store.listConversationBindings(fixture.conversation.id) }, before);
  assert.ok(!JSON.stringify([tools, result, denied, revoked]).includes(fixture.issue.secret));
  assert.ok(!stderr.includes(fixture.issue.secret));
  await client.close();
  assert.equal(transport.pid, null);
});

test("MCP HTTP boundary: no redirect, private error reflection, invalid success or oversized output", { timeout: 20_000 }, async t => {
  let redirectedRequests = 0;
  const target = await mockApi(t, (_request, response) => { redirectedRequests++; response.end("private"); });
  let mode = "error";
  let requests = 0;
  const origin = await mockApi(t, (request, response) => {
    requests++; assert.equal(request.url, "/api/agent/v1/conversation/inspect");
    assert.equal(request.headers.authorization, `Bearer ${fakeKey}`); assert.equal(request.headers.cookie, undefined);
    if (mode === "redirect") { response.writeHead(307, { location: target }); response.end(); return; }
    response.setHeader("content-type", "application/json");
    if (mode === "error") { response.statusCode = 503; response.end(JSON.stringify({ error: fakeKey })); }
    if (mode === "invalid") response.end(JSON.stringify({ version: 1, secret: fakeKey }));
    if (mode === "oversized") { response.write('"'); response.end("x".repeat(128 * 1024)); }
    if (mode === "wrong-target") response.end(JSON.stringify({ version: 1, conversationId: "other", sampledAt: new Date().toISOString(), participants: [] }));
  });
  const client = await memoryClient(t, origin);
  for (const value of ["error", "redirect", "invalid", "oversized", "wrong-target"]) {
    mode = value;
    const result = await invoke(client);
    assert.equal(result.isError, true); assert.deepEqual(result.structuredContent, { error: "inspection_unavailable" });
    assert.ok(!JSON.stringify(result).includes(fakeKey));
  }
  assert.equal(requests, 5); assert.equal(redirectedRequests, 0);
});

async function within(promise: Promise<void>, label: string, ms = 3000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

test("MCP cancellation aborts an actual upstream read", { timeout: 15_000 }, async t => {
  const started = latch(), closed = latch();
  const origin = await mockApi(t, (_request, response) => {
    response.once("close", closed.resolve);
    response.writeHead(200, { "content-type": "application/json" }); response.write('{"version":'); started.resolve();
  });
  const client = await memoryClient(t, origin);
  const controller = new AbortController();
  const pending = client.callTool({ name: AGENT_MCP_TOOL, arguments: { conversationId: "permitted" } }, CallToolResultSchema, { signal: controller.signal });
  const rejection = assert.rejects(pending);
  await within(started.promise, "Cancellation request never reached upstream");
  controller.abort(); await rejection;
  await within(closed.promise, "Canceled HTTP body remained open");
});

test("MCP deadline aborts a partial HTTP body without a late success", { timeout: 15_000 }, async t => {
  if (!global.gc) {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, ["--expose-gc", "--test", "--test-name-pattern=^MCP deadline aborts", fileURLToPath(import.meta.url)],
      { env, stdio: ["ignore", "pipe", "pipe"] });
    t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { output += chunk; });
    const [code] = await once(child, "exit");
    assert.equal(code, 0, output);
    assert.match(output, /# tests 1\b/);
    assert.match(output, /# pass 1\b/);
    return;
  }
  // Reproduces the CI-only hang: the pending body must remain abortable through collection.
  const collector = setInterval(() => global.gc!(), 50);
  t.after(() => clearInterval(collector));
  // Fresh origin/connection: the deadline proof is independent of the canceled request's pool state.
  const started = latch(), closed = latch();
  const origin = await mockApi(t, (_request, response) => {
    response.once("close", closed.resolve);
    response.writeHead(200, { "content-type": "application/json" }); response.write('{"version":'); started.resolve();
  });
  const client = await memoryClient(t, origin);
  const timestamp = Date.now();
  const pending = invoke(client);
  await within(started.promise, "Deadline request never reached upstream");
  const timed = await pending;
  assert.equal(timed.isError, true); assert.deepEqual(timed.structuredContent, { error: "inspection_unavailable" });
  assert.ok(Date.now() - timestamp >= AGENT_MCP_TIMEOUT_MS - 200);
  await within(closed.promise, "Deadline expired but partial HTTP body remained open");
});

test("MCP CLI EOF cancels an in-flight HTTP call and exits without protocol noise or secrets", { timeout: 20_000 }, async t => {
  const started = latch(), closed = latch();
  const origin = await mockApi(t, (_request, response) => { response.once("close", closed.resolve); started.resolve(); });
  const child = spawn(process.execPath, [cli, "mcp"], { env: { ...process.env, CHANNELS_API_URL: origin, CHANNELS_API_KEY: fakeKey }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
  const exited = once(child, "exit");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "eof-test", version: "1" } } }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: AGENT_MCP_TOOL, arguments: { conversationId: "permitted" } } }) + "\n");
  await within(started.promise, "EOF request never reached upstream"); child.stdin.end();
  const [code] = await Promise.race([exited, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("EOF did not stop MCP")), 3000).unref())]);
  assert.equal(code, 0); await within(closed.promise, "EOF left its HTTP request open");
  for (const line of stdout.trim().split("\n")) assert.equal(JSON.parse(line).jsonrpc, "2.0");
  assert.ok(!(stdout + stderr).includes(fakeKey));
});

for (const state of ["sleeping", "waking"] as const) test(`MCP preserves sanitized ${state} status from the shared projection`, async t => {
  const snapshot = { version: 1, conversationId: "permitted", sampledAt: new Date().toISOString(),
    participants: [{ identityId: "agent", handle: "builder", type: "agent", membershipStatus: "active", runtime: { state } }] };
  const apiOrigin = await mockApi(t, (_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(snapshot));
  });
  const client = await memoryClient(t, apiOrigin);
  const result = await invoke(client);
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, snapshot);
});
