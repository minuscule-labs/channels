import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { LocalRelayDirectory, restoreConversationBindings, type AgentRuntimePort } from "@minu/channels-relay";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { LocalAgentHost } from "../src/agent-host.ts";
import { createServerExecutionHost, startRuntimeSession, type LocalManagedRuntimePort } from "../src/execution-host.ts";
import { LocalControlService } from "../src/server.ts";

test("execution host requires installed operations and verifies managed ownership", async () => {
  const runtime: LocalManagedRuntimePort = {
    async status() { return "idle"; }, async send() {}, async messages() { return []; },
    async start() { return {id: "legacy"}; },
    async startManaged() { return {id: "session", ownerId: "another-owner"}; },
  };
  const host = createServerExecutionHost({test: runtime, partial: {status: runtime.status}});
  assert.equal(host.forLaunch("constructor"), undefined);
  assert.equal(host.forLaunch("partial"), undefined);
  assert.equal(host.relay.runtime("partial"), undefined);
  assert.equal(host.forBinding({runtimeAdapter: "test", executionEnvironmentId: ""}), undefined);
  assert.equal(host.forBinding({runtimeAdapter: "test"}), runtime);
  const installed = host.forLaunch("test")!;
  assert.equal(installed, runtime);
  await assert.rejects(startRuntimeSession(installed, {cwd: "."}, "owner"), /outside its requested owner scope/);
});

async function assignedSession(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "crew-execution-host-"));
  const store = await DrizzleLibSqlRelayStorage.open({url: localRelayLibSqlUrl(join(dir, "relay.db"))});
  const server = await createConversationHttpServer({port: 0});
  t.after(async () => { await server.close(); await store.close(); await rm(dir, {recursive: true, force: true}); });
  const client = new ConversationClient(server.endpoint, {serviceToken: server.serviceToken});
  const owner = await client.createIdentity({type: "human", displayName: "Owner"});
  const agent = await client.createIdentity({type: "agent", displayName: "Builder"});
  const workspace = await client.createWorkspace({slug: "hosts", name: "Hosts"});
  await client.addWorkspaceMember(workspace.id, {identityId: owner.id, mentionHandle: "owner", accessRole: "owner"});
  await client.addWorkspaceMember(workspace.id, {identityId: agent.id, mentionHandle: "builder"});
  const conversation = await client.createConversation({workspaceId: workspace.id, participantIds: [owner.id, agent.id]});
  const directory = new LocalRelayDirectory(client, store);
  await directory.configureWorkspace({workspaceId: workspace.id, rootUri: dir});
  const config = await directory.configureAgent({workspaceId: workspace.id, agentIdentityId: agent.id, runtimeAdapter: "test"});
  const now = new Date().toISOString();
  const binding = await store.putBinding({
    id: "binding", workspaceAgentConfigId: config.id, workspaceId: workspace.id, conversationId: conversation.id,
    agentIdentityId: agent.id, runtimeAdapter: "test", executionEnvironmentId: "host-private",
    runtimeSessionId: "session-private", runtimeOwnerId: "owner-private", generation: 1,
    state: "connected", wakePolicy: "mentions", createdAt: now, updatedAt: now,
  });
  return {store, client, owner, agent, conversation, binding};
}

test("execution host refuses foreign sessions for local status, lifecycle and deletion", async t => {
  const {store, client, owner, agent, conversation, binding} = await assignedSession(t);
  const calls: string[] = [];
  const runtime: LocalManagedRuntimePort = {
    async start() { calls.push("start"); return {id: "other"}; },
    async status() { calls.push("status"); return "idle"; },
    async listManagedSessions() { calls.push("list"); return []; },
    async send() { calls.push("send"); }, async messages() { return []; },
    async forceStopManaged() { calls.push("stop"); },
  };
  const executionHost = createServerExecutionHost({test: runtime});
  const host = new LocalAgentHost({client, store, executionHost, autoResumeOfflineAgents: true});
  try {
    await host.restore();
    const service = new LocalControlService({conversations: client, bindings: store, lifecycle: host, executionHost});
    const status = await service.conversationAgent(conversation.id, agent.id);
    assert.equal(status.identityId, agent.id);
    assert.equal(status.state, "offline");
    assert.ok(Object.values(status.capabilities).every(enabled => !enabled));
    assert.doesNotMatch(JSON.stringify(status), /host-private|session-private|owner-private/);
    await assert.rejects(host.stopConversationAgent(conversation.id, agent.id, owner.id), /execution host is unavailable/);
    await assert.rejects(host.replaceConversationAgent(conversation.id, agent.id, owner.id), /execution host is unavailable/);
    await assert.rejects(host.recoverConversationAgent(conversation.id, agent.id, owner.id, false), /unavailable/);
    await assert.rejects(store.prepareConversationSessionDeletion([conversation.id]), /execution host required/);
    assert.deepEqual(calls, []);
    const saved = await store.getBinding(binding.id);
    assert.equal(saved?.state, "connected");
    assert.equal(saved?.leaseOwner, undefined);
    assert.equal(saved?.executionEnvironmentId, binding.executionEnvironmentId);
  } finally { await host.close(); }
});

test("Relay resolves only the assigned host before probing the exact owned session", async t => {
  const {store, client, conversation, agent, binding} = await assignedSession(t);
  const calls: string[] = [];
  const runtime: AgentRuntimePort = {
    async getManagedSession(id, ownerId) {
      assert.equal(id, binding.runtimeSessionId);
      assert.equal(ownerId, binding.runtimeOwnerId);
      calls.push("lookup");
      return {id, ownerId, state: "active"};
    },
    async connectManaged(id, ownerId) { calls.push("connect"); return {id, ownerId}; },
    async status() { calls.push("status"); return "idle"; },
    async send() {}, async messages() { return []; },
  };
  const options = {client, store, conversationId: conversation.id, leaseOwner: "relay"};
  const resolve = (...args: [string]) => {
    assert.deepEqual(args, ["test"], "adapter selection needs no identity or native credentials");
    calls.push("resolve");
    return runtime;
  };
  const acquire = store.acquireBindingLease.bind(store);
  let leases = 0;
  store.acquireBindingLease = async (...args) => { leases++; return acquire(...args); };
  for (const source of [{runtimes: {test: runtime}}, {executionHost: {executionEnvironmentId: "other-host", runtime: resolve}}] as const) {
    const denied = await restoreConversationBindings({...options, ...source});
    try { assert.equal(denied.outcomes.get(binding.id), "runtime_unavailable"); }
    finally { await denied.close(); }
  }
  assert.equal(leases, 0);
  assert.deepEqual(calls, []);
  const restored = await restoreConversationBindings({...options, executionHost: {
    executionEnvironmentId: binding.executionEnvironmentId, runtime: resolve,
  }});
  try {
    assert.equal(leases, 1);
    assert.equal(restored.bindings[0]?.participantId, agent.id);
    assert.equal(restored.bindings[0]?.runtime, runtime);
    assert.deepEqual(calls, ["resolve", "lookup", "connect", "status"]);
  } finally { await restored.close(); }
});

test("Relay releases the lease if the assigned host changed since discovery", async t => {
  const {store, client, conversation, binding} = await assignedSession(t);
  // Simulate a stale discovery snapshot. The real SQLite lease returns the current host.
  store.listConversationBindings = async () => [{...binding, executionEnvironmentId: "previous-host"}];
  let probes = 0;
  const restored = await restoreConversationBindings({
    client, store, conversationId: conversation.id, leaseOwner: "relay",
    executionHost: {executionEnvironmentId: "previous-host", runtime() { probes++; return undefined; }},
  });
  try {
    assert.equal(restored.outcomes.get(binding.id), "lease_unavailable");
    assert.equal(probes, 0);
    const current = await store.getBinding(binding.id);
    assert.equal(current?.executionEnvironmentId, binding.executionEnvironmentId);
    assert.equal(current?.leaseOwner, undefined);
  } finally { await restored.close(); }
});
