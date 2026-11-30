import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { readFile } from "node:fs/promises";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { AgentConversationAuthorization } from "../src/agent-conversation-authorization.ts";
import { AgentCredentialError, AgentCredentialService } from "../src/agent-credentials.ts";
import { AgentMessageReads, AGENT_MESSAGES_PATH, AGENT_MESSAGE_SEARCH_PATH, AGENT_MESSAGES_BOUNDS, agentMessagesResultSchema, type AgentMessagesResult } from "../src/agent-messages.ts";
import { createMcpInspectionFixture } from "./fixtures/agent-mcp.ts";
import type { ConversationMessage } from "@minu/channels-core/types";

function latch<T = void>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { resolve, promise }; }
async function call(origin: string, key: string, input: unknown, search = false) {
  const response = await fetch(origin + (search ? AGENT_MESSAGE_SEARCH_PATH : AGENT_MESSAGES_PATH), {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(input) });
  const value = await response.json() as AgentMessagesResult & { error?: string };
  return { status: response.status, value, cacheControl: response.headers.get("cache-control") };
}
const denied = (value: unknown) => value instanceof AgentCredentialError && value.status === 503 && value.code === "messages_unavailable";

test("message API: read permission, paging, empty search continuation, thread grants and unchanged cursors", { timeout: 20_000 }, async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.read"], includeThreads: true }); t.after(f.close);
  const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Early CAFÉ release marker", to: [] });
  for (let index = 2; index <= 63; index++) await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: `Context ${index}`, to: [] });
  const thread = await f.client.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
  await f.client.postMessage(thread.id, { participantId: f.owner.id, body: "Thread context", to: [] });
  const before = { messages: await f.client.listMessages(f.conversation.id), cursor: await f.client.getCursor(f.conversation.id, f.agent.id), bindings: await f.store.listConversationBindings(f.conversation.id) };
  const recent = await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id, limit: 2 });
  assert.equal(recent.status, 200); assert.equal(recent.cacheControl, "no-store");
  assert.deepEqual(recent.value.messages.map(m => m.sequence), [62, 63]);
  assert.deepEqual(recent.value.continuation, { beforeSequence: 62 });
  const older = await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id, limit: 2, ...recent.value.continuation });
  assert.deepEqual(older.value.messages.map(m => m.sequence), [60, 61]);
  const forward = await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id, afterSequence: 0, limit: 2 });
  assert.deepEqual(forward.value.messages.map(m => m.sequence), [1, 2]); assert.deepEqual(forward.value.continuation, { afterSequence: 2 });
  const empty = await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id, query: "café" }, true);
  assert.equal(empty.status, 200); assert.deepEqual(empty.value.messages, []); assert.equal(empty.value.scannedMessages, 50);
  assert.equal(empty.value.moreHistory, true); assert.deepEqual(empty.value.continuation, { beforeSequence: 14 });
  const found = await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id, query: "café", ...empty.value.continuation }, true);
  assert.deepEqual(found.value.messages.map(m => m.id), [root.id]); assert.equal(found.value.moreHistory, false);
  // Validate actual wire results and the new error example against the public specification.
  const spec = JSON.parse(await readFile(new URL("../../../../docs/openapi.json", import.meta.url), "utf8"));
  const validator = new AjvJsonSchemaValidator();
  const pageSchema = { $ref: "#/components/schemas/MessagePage", components: spec.components };
  const validate = validator.getValidator(pageSchema);
  for (const value of [recent.value, empty.value, found.value]) assert.equal(validate(value).valid, true);
  const unavailable = spec.components.responses.MessagesUnavailable.content["application/json"];
  assert.equal(validator.getValidator({ ...unavailable.schema, components: spec.components })(unavailable.example).valid, true);
  assert.equal((await call(f.apiOrigin, f.issue.secret, { conversationId: thread.id })).value.messages[0]!.body, "Thread context");
  for (const conversationId of [f.denied.id, "unknown-target"]) {
    const result = await call(f.apiOrigin, f.issue.secret, { conversationId });
    assert.equal(result.status, 404); assert.deepEqual(result.value, { error: "target_unavailable" });
  }
  const credentials = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const statusKey = await credentials.create(f.workspace.id, f.owner.id, { requestId: randomUUID(), name: "Legacy status", capabilities: ["conversation.inspect"], scope: f.issue.credential.scope });
  assert.equal((await call(f.apiOrigin, statusKey.secret, { conversationId: f.conversation.id })).status, 404);
  const direct = await credentials.create(f.workspace.id, f.owner.id, { requestId: randomUUID(), name: "Exact thread", capabilities: ["conversation.read"], scope: { mode: "locked", conversationId: thread.id, includeThreads: false } });
  assert.equal((await call(f.apiOrigin, direct.secret, { conversationId: thread.id })).status, 200);
  assert.equal((await call(f.apiOrigin, direct.secret, { conversationId: f.conversation.id })).status, 404);
  const after = { messages: await f.client.listMessages(f.conversation.id), cursor: await f.client.getCursor(f.conversation.id, f.agent.id), bindings: await f.store.listConversationBindings(f.conversation.id) };
  const content = (messages: ConversationMessage[]) => messages.map(({ delivery: _delivery, ...message }) => message);
  assert.deepEqual({ ...after, messages: content(after.messages) }, { ...before, messages: content(before.messages) });
  assert.deepEqual(after.messages.map(message => message.delivery?.revision ?? 1), before.messages.map(message => message.delivery?.revision ?? 1));
  assert.equal(before.messages.find(message => message.sequence === 2)?.delivery?.state, "pending");
  assert.equal(after.messages.find(message => message.sequence === 2)?.delivery?.state ?? "sealed", "sealed",
    "the tool search admitted the returned pending content without changing its body or cursors");
  await f.revoke(); assert.equal((await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id })).status, 401);
});

test("message API: strict input, byte bounds and no cookie/legacy bearer crossover", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.read"] }); t.after(f.close);
  for (const input of [null, { conversationId: f.conversation.id, url: "http://private" },
    { conversationId: f.conversation.id, beforeSequence: 2, afterSequence: 0 }, { conversationId: f.conversation.id, limit: 21 },
    { conversationId: f.conversation.id, afterSequence: -1 }, { conversationId: "../private" }]) {
    const result = await call(f.apiOrigin, f.issue.secret, input); assert.equal(result.status, 400); assert.deepEqual(result.value, { error: "invalid_request" });
  }
  for (const query of ["", " ", "x".repeat(257), "\0"]) assert.equal((await call(f.apiOrigin, f.issue.secret, { conversationId: f.conversation.id, query }, true)).status, 400);
  const overflow = await fetch(f.apiOrigin + AGENT_MESSAGES_PATH, { method: "POST", headers: { authorization: `Bearer ${f.issue.secret}`, "content-type": "application/json" }, body: " ".repeat(4097) });
  assert.equal(overflow.status, 400); await overflow.json();
  assert.equal((await call(f.apiOrigin, "legacy-service-token", { conversationId: f.conversation.id })).status, 401);
  const cookieOnly = await fetch(f.apiOrigin + AGENT_MESSAGES_PATH, { method: "POST", headers: { cookie: f.cookie, "content-type": "application/json" }, body: JSON.stringify({ conversationId: f.conversation.id }) });
  assert.equal(cookieOnly.status, 401); await cookieOnly.json();
});

function unitReads(source: (input: { afterSequence?: number; beforeSequence?: number; limit?: number; signal?: AbortSignal }) => Promise<ConversationMessage[]>) {
  let enabled = true;
  const reads = new AgentMessageReads({ authorization: {
    async read(_secret, _input, read, release, options) {
      const value = await read({ conversationId: "conv", workspaceId: "workspace", conversation: {} as never });
      if (!enabled) throw new AgentCredentialError(401, "unauthenticated");
      if (options?.signal?.aborted) throw new AgentCredentialError(503, "operation_unavailable");
      release(value);
    },
  }, conversations: { async listMessages(_id, input) { return source(input ?? {}); } } });
  async function read(input: unknown, operation: "list" | "search" = "list", signal?: AbortSignal) {
    let released: AgentMessagesResult | undefined;
    await reads.read("private-key", operation, async () => input, value => { released = value; }, { signal });
    return released!;
  }
  return { reads, read, disable() { enabled = false; } };
}
function message(sequence: number, body = "public"): ConversationMessage {
  return { id: `message_${sequence}`, conversationId: "conv", sequence, participantId: "human", to: [], body, createdAt: "2026-11-28T00:00:00.000Z" };
}

test("content projection preserves full escaped bodies, limits response pages and omits private/attachment URLs", async () => {
  const rows = [message(1, "\0".repeat(64 * 1024)), message(2, "\0".repeat(64 * 1024))];
  Object.assign(rows[1]!, { privateBinding: "PRIVATE_BINDING", authoredInvocationId: "PRIVATE_INVOCATION", attachments: [
    { id: "image", filename: "image.png", mimeType: "image/png", size: 10, contentUrl: "http://private-download/token" },
  ] });
  const f = unitReads(async input => rows.filter(row => row.sequence < (input.beforeSequence ?? 100)).slice(-(input.limit ?? 20)));
  const first = await f.read({ conversationId: "conv" });
  assert.equal(first.messages.length, 1); assert.equal(first.messages[0]!.body, rows[1]!.body);
  assert.deepEqual(first.messages[0]!.attachmentIds, ["image"]); assert.deepEqual(first.continuation, { beforeSequence: 2 });
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= AGENT_MESSAGES_BOUNDS.responseBytes);
  for (const value of ["PRIVATE_BINDING", "PRIVATE_INVOCATION", "private-download", "contentUrl"]) assert.ok(!JSON.stringify(first).includes(value));
  const second = await f.read({ conversationId: "conv", ...first.continuation });
  assert.deepEqual(second.messages.map(m => m.sequence), [1]); assert.equal(second.moreHistory, false);
});

test("content final authorization withholds a held read after credential revocation", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.read"] }); t.after(f.close);
  const gate = latch(), entered = latch();
  const credentials = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const authorization = new AgentConversationAuthorization({ credentials, conversations: f.client, capability: "conversation.read",
    async canAccessTarget(principal, target) { await credentials.authorizeAdministrator(target.workspaceId, principal); return true; } });
  const reads = new AgentMessageReads({ authorization, conversations: { async listMessages() { entered.resolve(); await gate.promise; return []; } } });
  let released = false;
  const pending = reads.read(f.issue.secret, "list", async () => ({ conversationId: f.conversation.id }), () => { released = true; });
  const rejection = assert.rejects(pending, error => error instanceof AgentCredentialError && error.status === 401);
  await entered.promise; await f.revoke(); gate.resolve(); await rejection; assert.equal(released, false);
});

test("canceled content calls retain source slots until actual settlement", async () => {
  const gates = Array.from({ length: 4 }, () => latch<ConversationMessage[]>());
  let calls = 0;
  const f = unitReads(async () => gates[calls++]!.promise);
  try {
    for (let index = 0; index < 4; index++) {
      const controller = new AbortController();
      const pending = f.read({ conversationId: "conv" }, "list", controller.signal);
      const rejected = assert.rejects(pending, denied);
      while (calls <= index) await new Promise(resolve => setImmediate(resolve));
      controller.abort(); await rejected;
    }
    await assert.rejects(f.read({ conversationId: "conv" }), denied); assert.equal(calls, 4);
  } finally {
    for (const gate of gates) gate.resolve([]);
    await new Promise(resolve => setImmediate(resolve));
  }
});

test("content deadline stops parsing waits and prevents source admission after synchronous time elapses", { timeout: 10_000 }, async t => {
  let calls = 0;
  const f = unitReads(async () => { calls++; return []; });
  const gate = latch<unknown>();
  const start = Date.now();
  let released = false;
  await assert.rejects(f.reads.read("key", "list", () => gate.promise, () => { released = true; }), denied);
  assert.ok(Date.now() - start >= AGENT_MESSAGES_BOUNDS.deadlineMs - 100);
  assert.equal(calls, 0); assert.equal(released, false); gate.resolve({ conversationId: "conv" });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  await assert.rejects(f.reads.read("key", "list", async () => { now = 5001; return { conversationId: "conv" }; }, () => { released = true; }), denied);
  assert.equal(calls, 0); assert.equal(released, false);
});

test("MCP context round trip uses content-only grant without implicit inspection", { timeout: 15_000 }, async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.read"] }); t.after(f.close);
  await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Release context marker", to: [] });
  for (let index = 0; index < 3; index++) await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Long context " + "x".repeat(50_000), to: [] });
  const client = new Client({ name: "context-test", version: "1" }); t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/local-cli.js", import.meta.url)), "mcp"], stderr: "pipe",
    env: { CHANNELS_API_KEY: f.issue.secret, CHANNELS_API_URL: f.apiOrigin } }));
  const read = await client.callTool({ name: "conversation_messages", arguments: { conversationId: f.conversation.id } });
  assert.notEqual(read.isError, true); const value = agentMessagesResultSchema.parse(read.structuredContent);
  assert.equal(value.messages[0]!.body, "Release context marker");
  assert.ok(Buffer.byteLength(JSON.stringify(value)) > 128 * 1024, "Content pages use their own larger bound without changing inspection limits");
  const search = await client.callTool({ name: "conversation_search", arguments: { conversationId: f.conversation.id, query: "RELEASE" } });
  assert.notEqual(search.isError, true); assert.equal(agentMessagesResultSchema.parse(search.structuredContent).messages.length, 1);
  assert.equal((await client.callTool({ name: "conversation_inspect", arguments: { conversationId: f.conversation.id } })).isError, true);
});
