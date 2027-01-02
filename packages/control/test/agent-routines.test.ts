import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";
import { AgentCredentialService } from "../src/agent-credentials.ts";
import { createAgentMcpServer } from "../src/agent-mcp.ts";
import { delegatedRoutineName } from "../src/agent-routines.ts";
import { routinePaths, routineResults } from "../src/routine-contract.ts";
import { RoutineService } from "../src/routines.ts";
import { createMcpInspectionFixture } from "./fixtures/agent-mcp.ts";

type Operation = keyof typeof routinePaths;
async function setup(t: test.TestContext) {
  let now = Date.now();
  const f = await createMcpInspectionFixture({
    capabilities: ["routine.read", "routine.create", "routine.manage"], now: () => new Date(now) });
  t.after(f.close);
  const conversationId = f.conversation.id;
  const definition = { name: "Check", kind: "prompt", instructions: "Check progress.", firstDueAtMs: now + 60_000,
    rrule: "FREQ=MINUTELY;INTERVAL=15", tzid: "UTC", endsAtMs: now + 3_600_000 };
  const create = { ...definition, conversationId, agentIdentityId: f.agent.id, paused: true, requestId: randomUUID() };
  const call = async (operation: Operation, body: unknown, secret = f.issue.secret) => {
    const response = await fetch(f.apiOrigin + routinePaths[operation], { method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, value: await response.json() };
  };
  return { ...f, call, create, definition, conversationId, at: (ms: number) => { now = ms; } };
}

test("routine MCP and OpenAPI: full lifecycle through the real Agent API, revision and request guards, exclusive expiry", async t => {
  const f = await setup(t);
  const { conversationId, definition } = f;
  const server = createAgentMcpServer({ apiOrigin: f.apiOrigin, apiKey: f.issue.secret });
  const client = new Client({ name: "routine-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  t.after(async () => { await client.close(); await server.close(); });
  const spec = JSON.parse(await readFile(new URL("../../../../docs/openapi.json", import.meta.url), "utf8"));
  const validator = new AjvJsonSchemaValidator();
  const invoke = async (op: Operation, args: object, error?: string) => {
    const result = CallToolResultSchema.parse(await client.callTool({ name: `routine_${op}`, arguments: { conversationId, ...args } }));
    if (error) {
      assert.equal(result.isError, true); assert.deepEqual(result.structuredContent, { error });
      return {};
    }
    assert.ok(!result.isError, JSON.stringify(result.structuredContent));
    const endpoint = spec.paths[routinePaths[op]].post;
    assert.deepEqual(endpoint.security, [{ AgentApiKey: [] }]);
    for (const [schema, data] of [[endpoint.requestBody, { conversationId, ...args }], [endpoint.responses[200], result.structuredContent]]) {
      const check = validator.getValidator({ ...schema.content["application/json"].schema, components: spec.components })(data);
      assert.equal(check.valid, true, JSON.stringify(check));
    }
    assert.doesNotMatch(JSON.stringify(result), /deliveryKey|credentialId|ownerIdentityId|delegation|secretHash/);
    return result.structuredContent!;
  };
  const { routineId } = routineResults.create.parse(await invoke("create", f.create));
  await invoke("create", f.create, "routine_conflict");
  const change = (action: string, expectedRevision: number, extra = {}, error?: string) =>
    invoke("change", { routineId, change: { action, expectedRevision, ...extra } }, error);
  await change("turn_on", 1);
  await change("turn_off", 1, {}, "routine_conflict");
  await change("turn_off", 2);
  const { endsAtMs, ...edit } = definition;
  await change("edit", 3, { definition: { ...edit, name: "Updated" } });
  const [row] = routineResults.list.parse(await invoke("list", {})).routines;
  assert.equal(row.mode, "background");
  assert.equal(row.name, "Updated"); assert.equal(row.endsAtMs, endsAtMs); assert.equal(row.paused, true);
  const manual = { requestId: randomUUID() };
  assert.equal(routineResults.change.parse(await change("run_now", 4, manual)).outcome, "agent_unavailable");
  await change("run_now", 4, manual, "routine_conflict");
  const history = routineResults.runs.parse(await invoke("runs", { routineId })).runs;
  assert.equal(history.length, 1); assert.equal(history[0].dueAtMs, null);
  f.at(endsAtMs);
  await change("run_now", 4, { requestId: randomUUID() }, "routine_conflict");
  await change("turn_on", 4, {}, "routine_conflict");
  await change("edit", 4, { definition: { ...edit, endsAtMs: null } });
  assert.equal(routineResults.list.parse(await invoke("list", {})).routines[0].paused, true);
  await change("turn_on", 5);
  await change("delete", 6);
  assert.deepEqual(routineResults.runs.parse(await invoke("runs", {})).runs, []);
  // A monitoring agent can use its returned reference to stop, then explicitly remove, just its check.
  const monitor = routineResults.create.parse(await invoke("create", {
    ...f.create, requestId: randomUUID(), mode: "background", paused: false,
    firstDueAtMs: endsAtMs + 60_000, endsAtMs: endsAtMs + 3_600_000,
  }));
  const ref = { routineId: monitor.routineId };
  await invoke("change", { ...ref, change: { action: "turn_off", expectedRevision: monitor.revision } });
  const [stopped] = routineResults.list.parse(await invoke("list", {})).routines;
  assert.equal(stopped.id, monitor.routineId);
  assert.equal(stopped.mode, "background");
  assert.equal(stopped.paused, true);
  await invoke("change", { ...ref, change: { action: "delete", expectedRevision: stopped.revision } });
  assert.deepEqual(routineResults.list.parse(await invoke("list", {})).routines, []);
  await f.revoke(); await invoke("list", {}, "unauthenticated");
});

test("routine API: exact owner and conversation, separate grants, no thread inheritance or authority overrides", async t => {
  const f = await setup(t);
  const { call, conversationId, create } = f;
  const keys = new AgentCredentialService({ client: f.client, store: f.store.agentCredentials });
  const issue = (capabilities: typeof f.issue.credential.capabilities, actor = f.owner.id) => keys.create(f.workspace.id, actor, {
    requestId: randomUUID(), name: "Scoped", capabilities, scope: { ...f.issue.credential.scope, includeThreads: true } });
  const read = await issue(["routine.read"]);
  const write = await issue(["routine.create"]);
  const old = await issue(["conversation.inspect", "conversation.read", "conversation.thread.create"]);
  assert.equal((await call("create", create, read.secret)).status, 404);
  for (const key of [old, write]) assert.equal((await call("list", { conversationId }, key.secret)).status, 404);
  assert.equal((await call("create", { ...create, ownerIdentityId: f.owner.id })).status, 400);
  const { routineId } = routineResults.create.parse((await call("create", create, write.secret)).value);
  const change = { conversationId, routineId, change: { expectedRevision: 1, action: "delete" } };
  for (const key of [read, write, old]) assert.equal((await call("change", change, key.secret)).status, 404);
  const root = await f.client.postMessage(conversationId, { participantId: f.owner.id, body: "Root", to: [] });
  const thread = await f.client.createThread(conversationId, { rootMessageId: root.id, actorIdentityId: f.owner.id });
  for (const id of [thread.id, f.denied.id, "missing"]) assert.equal((await call("list", { conversationId: id }, read.secret)).status, 404);
  const another = await keys.create(f.workspace.id, f.owner.id, { requestId: randomUUID(), name: "Other conversation",
    capabilities: ["routine.manage", "routine.read"], scope: { mode: "locked", conversationId: f.denied.id, includeThreads: false } });
  assert.equal((await call("change", { ...change, conversationId: f.denied.id }, another.secret)).status, 404);
  assert.equal((await call("runs", { conversationId: f.denied.id, routineId }, another.secret)).status, 404);
  assert.deepEqual((await call("list", { conversationId: f.denied.id }, another.secret)).value.routines, []);
  const other = await f.client.createIdentity({ type: "human" });
  await f.client.addWorkspaceMember(f.workspace.id, { identityId: other.id, mentionHandle: "other", accessRole: "admin" });
  const outsider = await issue(["routine.read", "routine.manage"], other.id);
  assert.equal((await call("list", { conversationId }, outsider.secret)).status, 404);
  assert.equal((await call("change", change, outsider.secret)).status, 404);
  const local = await fetch(`${f.apiOrigin}/local/workspaces/${f.workspace.id}/routines`, { headers: { cookie: f.cookie } });
  assert.equal(local.status, 200); assert.doesNotMatch(await local.text(), /delegation|credentialId/);
  for (let i = 0; i < 5; i++) assert.equal((await call("create", { ...create, requestId: randomUUID() })).status, 200);
  const page = routineResults.list.parse((await call("list", { conversationId }, read.secret)).value);
  assert.equal(page.routines.length, 5); assert.ok(page.after);
  const last = routineResults.list.parse((await call("list", { conversationId, after: page.after }, read.secret)).value);
  assert.equal(last.routines.length, 1); assert.equal(last.after, undefined);
  assert.equal(new Set([...page.routines, ...last.routines].map(r => r.id)).size, 6);
});

test("delegated schedules report as the executing agent across scheduler restart and recheck revocation at message admission", async t => {
  const f = await setup(t);
  const { routineId } = routineResults.create.parse((await f.call("create", { ...f.create, paused: false })).value);
  let now = f.definition.firstDueAtMs;
  let revoke = false;
  const scheduler = new RoutineService({ client: f.client, store: f.store.routines, now: () => new Date(now),
    delegatedName: async row => delegatedRoutineName(row, await f.store.agentCredentials.get(row.delegation!.credentialId), now),
    agentStatus: async () => ({ state: "idle", wakePolicy: "mentions" }),
    background: { check: async () => ({ kind: "report", summary: "Progress confirmed.", complete: false }) },
    createMessage: async (id, input, idempotencyKey, admit) => {
      if (revoke) await f.revoke();
      await admit!();
      return f.client.postMessage(id, input, { idempotencyKey });
    },
  });
  assert.equal(await scheduler.tick(), 0);
  await scheduler.waitForBackground();
  const [message] = await f.client.listMessages(f.conversationId);
  assert.equal(message.body, "Routine · Check\n\nProgress confirmed.");
  assert.equal(message.participantId, f.create.agentIdentityId);
  revoke = true; now += 15 * 60_000;
  assert.equal(await scheduler.tick(), 0);
  await scheduler.waitForBackground();
  assert.equal((await f.client.listMessages(f.conversationId)).length, 1);
  assert.equal((await scheduler.list(f.workspace.id, f.owner.id))[0].paused, true);
  assert.deepEqual((await scheduler.history(f.workspace.id, f.owner.id, routineId)).map(r => r.outcome), ["access_revoked", "reported"]);
});
