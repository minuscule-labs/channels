import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AgentCredentialService, AgentCredentialError } from "../src/agent-credentials.ts";
import { AgentThreadCreates, AGENT_THREAD_CREATE_PATH, agentThreadResultSchema } from "../src/agent-threads.ts";
import { createMcpInspectionFixture } from "./fixtures/agent-mcp.ts";

function latch() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { resolve, promise }; }
async function call(origin: string, secret: string, input: unknown) {
  const response = await fetch(origin + AGENT_THREAD_CREATE_PATH, { method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(input) });
  return { status: response.status, value: await response.json(), cache: response.headers.get("cache-control") };
}

test("thread API: explicit write permission, one parent/root, safe response and no posting/start/read grant", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.thread.create"] }); t.after(f.close);
  const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Private root context", to: [] });
  const before = { messages: await f.client.listMessages(f.conversation.id), cursor: await f.client.getCursor(f.conversation.id, f.agent.id), bindings: await f.store.listConversationBindings(f.conversation.id) };
  const input = { conversationId: f.conversation.id, rootMessageId: root.id };
  const result = await call(f.apiOrigin, f.issue.secret, input);
  assert.equal(result.status, 200); assert.equal(result.cache, "no-store");
  const value = agentThreadResultSchema.parse(result.value);
  assert.deepEqual(result.value, { version: 1, conversationId: f.conversation.id, threadId: value.threadId });
  const spec = JSON.parse(await readFile(new URL("../../../../docs/openapi.json", import.meta.url), "utf8"));
  const validator = new AjvJsonSchemaValidator();
  const referenceSchema = { $ref: "#/components/schemas/ThreadReference", components: spec.components };
  assert.equal(validator.getValidator(referenceSchema)(result.value).valid, true);
  const unavailable = spec.components.responses.ThreadCreateUnavailable.content["application/json"];
  assert.equal(validator.getValidator({ ...unavailable.schema, components: spec.components })(unavailable.example).valid, true);
  assert.equal(spec.paths[AGENT_THREAD_CREATE_PATH].post["x-max-response-bytes"], 2048);
  assert.equal(spec.paths["/api/agent/v1/conversation/messages/list"].post["x-max-response-bytes"], 512 * 1024);
  assert.deepEqual((await call(f.apiOrigin, f.issue.secret, input)).value, value);
  assert.equal((await f.client.listThreads(f.conversation.id)).length, 1);
  const thread = await f.client.getConversation(value.threadId);
  assert.deepEqual(thread.thread?.context.map(m => m.body), ["Private root context"]);
  assert.deepEqual(thread.thread?.createdBy, { identityId: f.issue.credential.externalAgent!.id, source: "api", externalAgent: f.issue.credential.externalAgent, authorizedByIdentityId: f.owner.id, transport: "api" });
  assert.deepEqual(await f.client.listMessages(value.threadId), []);
  assert.deepEqual(await f.store.listConversationBindings(value.threadId), []);
  for (const path of ["/api/agent/v1/conversation/inspect", "/api/agent/v1/conversation/messages/list"]) {
    const denied = await fetch(f.apiOrigin + path, { method: "POST", headers: { authorization: `Bearer ${f.issue.secret}`, "content-type": "application/json" }, body: JSON.stringify({ conversationId: f.conversation.id }) });
    assert.equal(denied.status, 404); await denied.json();
  }
  const keys = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const read = await keys.create(f.workspace.id, f.owner.id, { requestId: randomUUID(), name: "Read only", capabilities: ["conversation.inspect", "conversation.read"], scope: f.issue.credential.scope });
  assert.equal((await call(f.apiOrigin, read.secret, input)).status, 404);
  for (const conversationId of [f.denied.id, value.threadId, "unavailable"]) assert.equal((await call(f.apiOrigin, f.issue.secret, { ...input, conversationId })).status, 404);
  assert.deepEqual({ messages: await f.client.listMessages(f.conversation.id), cursor: await f.client.getCursor(f.conversation.id, f.agent.id), bindings: await f.store.listConversationBindings(f.conversation.id) }, {
    ...before, messages: before.messages.map(message => ({ ...message,
      delivery: { ...message.delivery!, state: "sealed", editable: false } })),
  });
  assert.equal(before.messages[0]?.delivery?.state, "pending", "Thread capture seals its source revision");
  assert.ok(!JSON.stringify(value).includes(f.issue.secret));
  await f.revoke(); assert.equal((await call(f.apiOrigin, f.issue.secret, input)).status, 401);
});

test("thread API: strict arguments and HTTP credentials, current parent participation and archive", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.thread.create"] }); t.after(f.close);
  const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Root", to: [] });
  const input = { conversationId: f.conversation.id, rootMessageId: root.id };
  for (const invalid of [null, {}, { ...input, actorIdentityId: f.agent.id }, { ...input, seed: "unexpected" }, { ...input, rootMessageId: "../root" }]) {
    assert.equal((await call(f.apiOrigin, f.issue.secret, invalid)).status, 400);
  }
  for (const headers of [{ cookie: f.cookie }, { authorization: "Bearer legacy-owner-secret" }] as Array<Record<string, string>>) {
    const response = await fetch(f.apiOrigin + AGENT_THREAD_CREATE_PATH, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(input) });
    assert.equal(response.status, 401); await response.json();
  }
  const oversized = await fetch(f.apiOrigin + AGENT_THREAD_CREATE_PATH, { method: "POST", headers: { authorization: `Bearer ${f.issue.secret}`, "content-type": "application/json" }, body: " ".repeat(4097) });
  assert.equal(oversized.status, 400); await oversized.json();
  const origin = await fetch(f.apiOrigin + AGENT_THREAD_CREATE_PATH, { method: "POST", headers: { origin: "http://evil.invalid", authorization: `Bearer ${f.issue.secret}`, "content-type": "application/json" }, body: JSON.stringify(input) });
  assert.equal(origin.status, 403); await origin.json();
  const query = await fetch(f.apiOrigin + AGENT_THREAD_CREATE_PATH + "?unexpected=1", { method: "POST", headers: { authorization: `Bearer ${f.issue.secret}`, "content-type": "application/json" }, body: JSON.stringify(input) });
  assert.equal(query.status, 400); await query.json();
  assert.equal((await call(f.apiOrigin, f.issue.secret, { ...input, rootMessageId: "missing-root" })).status, 503);
  assert.equal((await f.client.listThreads(f.conversation.id)).length, 0);
  await f.client.updateConversationLifecycle(f.conversation.id, { actorIdentityId: f.owner.id, state: "settled" });
  assert.equal((await call(f.apiOrigin, f.issue.secret, input)).status, 503);
  await f.client.updateConversationLifecycle(f.conversation.id, { actorIdentityId: f.owner.id, state: "active" });
  const outsider = await f.client.createIdentity({ type: "human" });
  await f.client.addWorkspaceMember(f.workspace.id, { identityId: outsider.id, mentionHandle: "other-admin", accessRole: "admin" });
  const keys = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const outsiderKey = await keys.create(f.workspace.id, outsider.id, { requestId: randomUUID(), name: "Nonparticipant", capabilities: ["conversation.thread.create"], scope: f.issue.credential.scope });
  assert.equal((await call(f.apiOrigin, outsiderKey.secret, input)).status, 404);
  assert.equal((await f.client.listThreads(f.conversation.id)).length, 0);
});

test("thread admission: revocation before final admission prevents a write; post-admission revocation does not cancel it", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.thread.create"] }); t.after(f.close);
  const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Root", to: [] });
  const credentials = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const entered = latch(), resume = latch();
  const service = new AgentThreadCreates({ credentials, conversations: f.client, async canCreateTarget() { entered.resolve(); await resume.promise; return true; } });
  let released = false;
  const pending = service.create(f.issue.secret, async () => ({ conversationId: f.conversation.id, rootMessageId: root.id }), () => { released = true; });
  await entered.promise; await f.revoke(); resume.resolve();
  await assert.rejects(pending, (e: unknown) => e instanceof AgentCredentialError && e.status === 401);
  assert.equal(released, false); assert.equal((await f.client.listThreads(f.conversation.id)).length, 0);
  const issued = await credentials.create(f.workspace.id, f.owner.id, { requestId: randomUUID(), name: "Write admission", capabilities: ["conversation.thread.create"], scope: f.issue.credential.scope });
  const admitted = latch(), commit = latch();
  const write = new AgentThreadCreates({ credentials, canCreateTarget: async () => true, conversations: {
    getConversation: f.client.getConversation.bind(f.client), async createThread(id, input) { admitted.resolve(); await commit.promise; return f.client.createThread(id, input); },
  } });
  let result: unknown;
  const accepted = write.create(issued.secret, async () => ({ conversationId: f.conversation.id, rootMessageId: root.id }), value => { result = value; });
  await admitted.promise;
  await credentials.mutate(f.workspace.id, f.owner.id, issued.credential.id, "revoke", { expectedRevision: 1 });
  commit.resolve(); await accepted;
  assert.equal(agentThreadResultSchema.parse(result).conversationId, f.conversation.id);
  assert.equal((await f.client.listThreads(f.conversation.id)).length, 1);
});

test("thread writes: cancellation preserves actual source slots and retry can recover the committed result", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.thread.create"] }); t.after(f.close);
  const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Root", to: [] });
  const credentials = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const all = latch(), commit = latch(); let writes = 0;
  const service = new AgentThreadCreates({ credentials, canCreateTarget: async () => true, conversations: {
    getConversation: f.client.getConversation.bind(f.client), async createThread(id, input) { if (++writes === 4) all.resolve(); await commit.promise; return f.client.createThread(id, input); },
  } });
  const input = { conversationId: f.conversation.id, rootMessageId: root.id };
  const aborts = Array.from({ length: 4 }, () => new AbortController());
  const results = aborts.map(c => service.create(f.issue.secret, async () => input, () => assert.fail("Cancelled response released"), { signal: c.signal }).catch(e => e));
  await all.promise; for (const c of aborts) c.abort();
  assert.ok((await Promise.all(results)).every(e => e instanceof AgentCredentialError && e.status === 503));
  await assert.rejects(service.create(f.issue.secret, async () => input, () => assert.fail()), AgentCredentialError);
  assert.equal(writes, 4);
  commit.resolve();
  // Core operations are held independently of the abandoned callers.
  for (let n = 0; n < 200 && (await f.client.listThreads(f.conversation.id)).length === 0; n++) await new Promise(done => setTimeout(done, 5));
  const recovered = await call(f.apiOrigin, f.issue.secret, input);
  assert.equal(recovered.status, 200); assert.equal((await f.client.listThreads(f.conversation.id)).length, 1);
});

test("thread MCP: actual SDK stdio caller creates one durable message thread and safely retries", async t => {
  const f = await createMcpInspectionFixture({ capabilities: ["conversation.thread.create"], persistentConversations: true }); t.after(f.close);
  const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "MCP root", to: [] });
  const client = new Client({ name: "thread-write-test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/local-cli.js", import.meta.url)), "mcp"],
    env: { CHANNELS_API_URL: f.apiOrigin, CHANNELS_API_KEY: f.issue.secret }, stderr: "pipe" });
  t.after(() => client.close()); await client.connect(transport);
  const tool = (await client.listTools()).tools.find(tool => tool.name === "conversation_thread_create")!;
  assert.equal(tool.annotations?.readOnlyHint, false); assert.equal(tool.annotations?.idempotentHint, true);
  const input = { conversationId: f.conversation.id, rootMessageId: root.id };
  const call = () => client.callTool({ name: tool.name, arguments: input });
  const first = await call(), second = await call();
  assert.notEqual(first.isError, true); assert.deepEqual(second.structuredContent, first.structuredContent);
  assert.equal((await f.client.listThreads(f.conversation.id)).length, 1);
  const created = await f.client.getConversation(agentThreadResultSchema.parse(first.structuredContent).threadId);
  assert.deepEqual(created.thread?.createdBy, { identityId: f.issue.credential.externalAgent!.id, source: "api",
    externalAgent: f.issue.credential.externalAgent, authorizedByIdentityId: f.owner.id, transport: "mcp" });
  assert.deepEqual(await f.client.listMessages(created.id), []);
  const invalid = await client.callTool({ name: tool.name, arguments: { ...input, actorIdentityId: f.agent.id } });
  assert.equal(invalid.isError, true);
  await f.revoke(); assert.equal((await call()).isError, true);
  await client.close(); assert.equal(transport.pid, null);
});


test("thread deadline covers parsing and admits no late write", { timeout: 7000 }, async () => {
  let writes = 0, authority = 0;
  const service = new AgentThreadCreates({ credentials: { async authenticate() { authority++; throw new Error("must not authorize"); }, async authorizeAdministrator() {} },
    conversations: { async getConversation() { throw new Error("must not read"); }, async createThread() { writes++; throw new Error("must not write"); } }, canCreateTarget: async () => true });
  await assert.rejects(service.create("unused", () => new Promise(() => undefined), () => assert.fail("late release")),
    (error: unknown) => error instanceof AgentCredentialError && error.status === 503);
  assert.equal(authority, 0); assert.equal(writes, 0);
});
