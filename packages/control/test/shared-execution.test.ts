import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { InMemoryRelayBindingStore, type RuntimePortTurn, type SharedExecutionStore } from "@minu/channels-relay";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { createSharedExecutionPolicy, SharedExecutionDeniedError } from "../src/shared-execution.ts";
import { LocalAgentHost, type LocalManagedRuntimePort } from "../src/agent-host.ts";

async function until(check: () => Promise<boolean> | boolean) {
  const deadline = Date.now() + 6000;
  while (!await check()) { assert.ok(Date.now() < deadline, "condition timed out"); await new Promise(resolve => setTimeout(resolve, 10)); }
}
function gate() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }
async function fixture(t: TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "crew-execution-policy-")));
  const server = await createConversationHttpServer({ port: 0 });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const store = new InMemoryRelayBindingStore();
  const privateStore = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "private.db")) });
  const owner = await client.createIdentity({ type: "human" }), member = await client.createIdentity({ type: "human" }), agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "shared", name: "Shared" });
  for (const [identity, mentionHandle, accessRole] of [[owner, "owner", "owner"], [member, "member", "member"], [agent, "agent", "member"]] as const) await client.addWorkspaceMember(workspace.id, { identityId: identity.id, mentionHandle, accessRole });
  const conversation = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, member.id, agent.id] });
  const now = new Date().toISOString();
  const workspaceConfig = { workspaceId: workspace.id, rootUri: directory, createdAt: now, updatedAt: now };
  const agentConfig = { id: "configured-agent", workspaceId: workspace.id, agentIdentityId: agent.id, runtimeAdapter: "fake", status: "active" as const, createdAt: now, updatedAt: now };
  await store.putWorkspaceConfig(workspaceConfig); await store.putAgentConfig(agentConfig);
  const profile = { workspace: workspaceConfig, agent: agentConfig, cwd: directory, label: "Team builder" };
  const createPolicy = (storage: SharedExecutionStore = privateStore.sharedExecution) => createSharedExecutionPolicy({ client, bindingStore: store, store: storage, profiles: [profile] });
  const policy = await createPolicy();
  const sessions = new Map<string, string>(), turns = new Map<string, RuntimePortTurn>();
  let suspended = false, wakeReadEntered = false, wakeReadGate: ReturnType<typeof gate> | undefined;
  let starts = 0, dispatches = 0, resumes = 0, connects = 0, lookupGate: ReturnType<typeof gate> | undefined, lookupEntered = false;
  const runtime: LocalManagedRuntimePort = {
    async start(config) { return this.startManaged!(config, "legacy"); },
    async startManaged(_config, ownerId) { const id = `session-${++starts}`; sessions.set(id, ownerId); return { id, ownerId }; },
    async status() { return "idle"; }, async messages() { return []; }, async send() { throw new Error("No legacy dispatch expected"); },
    async forceStopManaged() {}, async suspend() {},
    async getManagedSession(id, ownerId) { if (wakeReadGate) { wakeReadEntered = true; await wakeReadGate.promise; } return sessions.get(id) === ownerId ? { id, ownerId, state: suspended ? "suspended" : "active" } : undefined; },
    async connectManaged(id, ownerId) { connects++; return { id, ownerId }; },
    async resume(id, ownerId) { resumes++; suspended = false; return { id, ownerId }; },
    async turn(_id, turnId) { if (lookupGate) { lookupEntered = true; await lookupGate.promise; } return turns.get(turnId); },
    async startTurn(_id, id, input) { dispatches++; const turn: RuntimePortTurn = { id, input, status: "completed", response: { role: "assistant", content: "Approved result" }, createdAt: now, updatedAt: now }; turns.set(id, turn); return turn; },
  };
  const hosts: LocalAgentHost[] = [];
  const host = (executionPolicy = policy) => { const value = new LocalAgentHost({ client, store, runtimes: { fake: runtime }, executionPolicy }); hosts.push(value); return value; };
  const approve = async (actorIdentityId = owner.id, acknowledgeNativeFullAccess = true) => {
    const entry = (await policy.catalog(workspace.id, owner.id))[0]!;
    await policy.changeGrant({ workspaceId: workspace.id, configId: agentConfig.id, actorIdentityId, fingerprint: entry.fingerprint, expectedRevision: entry.revision, state: "approved", acknowledgeNativeFullAccess });
  };
  const revoke = async () => { const entry = (await policy.catalog(workspace.id, owner.id))[0]!; await policy.changeGrant({ workspaceId: workspace.id, configId: agentConfig.id, actorIdentityId: owner.id, fingerprint: entry.fingerprint, expectedRevision: entry.revision, state: "revoked" }); };
  t.after(async () => { lookupGate?.release(); wakeReadGate?.release(); for (const host of hosts) await host.close(); await privateStore.close(); await server.close(); await rm(directory, { recursive: true, force: true }); });
  return { client, store, privateStore, owner, member, agent, workspace, conversation, workspaceConfig, agentConfig, profile, policy, createPolicy, host, approve, revoke,
    setSuspended() { suspended = true; }, holdWakeRead() { wakeReadGate = gate(); }, wakeReadEntered: () => wakeReadEntered, releaseWakeRead() { wakeReadGate?.release(); },
    counts: () => ({ starts, dispatches, resumes, connects }), holdLookup() { lookupGate = gate(); }, releaseLookup() { lookupGate?.release(); }, entered: () => lookupEntered };
}

test("shared execution requires exact designation and owner consent; approved Host launches, dispatches and restores", async t => {
  const f = await fixture(t), host = f.host();
  await assert.rejects(host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id));
  assert.equal(f.counts().starts, 0);
  await assert.rejects(f.approve(f.member.id), SharedExecutionDeniedError);
  await assert.rejects(f.approve(f.owner.id, false), SharedExecutionDeniedError);
  await f.approve();
  await host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
  await f.client.postMessage(f.conversation.id, { participantId: f.member.id, body: "Do approved work", to: [f.agent.id] });
  await until(() => f.counts().dispatches === 1);
  await until(async () => (await f.client.listMessages(f.conversation.id)).some(message => message.body === "Approved result"));
  await host.close();
  const restored = f.host(); await restored.restore();
  assert.equal(f.counts().starts, 1); assert.ok(f.counts().connects >= 2);
  await f.revoke();
  await restored.close(); const revoked = f.host(); const before = f.counts(); await revoked.restore();
  assert.deepEqual(f.counts(), before, "revoked restore cannot reconnect or resume native worker");
  const entry = (await f.policy.catalog(f.workspace.id, f.owner.id))[0]!;
  await assert.rejects(f.policy.changeGrant({ workspaceId: f.workspace.id, configId: f.agentConfig.id, actorIdentityId: f.owner.id, fingerprint: entry.fingerprint, expectedRevision: 0, state: "approved", acknowledgeNativeFullAccess: true }));
});

for (const change of ["revoke", "config drift"] as const) test(`shared execution denies ${change} while native turn lookup is waiting`, async t => {
  const f = await fixture(t); await f.approve(); const host = f.host();
  await host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
  f.holdLookup();
  const trigger = await f.client.postMessage(f.conversation.id, { participantId: f.member.id, body: "Wait for preparation", to: [f.agent.id] });
  await until(f.entered);
  if (change === "revoke") await f.revoke();
  else await f.store.putAgentConfig({ ...f.agentConfig, modelProvider: "provider", modelId: "changed" });
  f.releaseLookup();
  await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) === trigger.sequence);
  assert.equal(f.counts().dispatches, 0);
  assert.equal(f.counts().starts, 1);
});

test("shared execution repeats public admission after delayed private grant I/O", async t => {
  const f = await fixture(t); await f.approve(); const blocker = gate(); t.after(blocker.release); let block = false, entered = false;
  const delayed: SharedExecutionStore = {
    ...f.privateStore.sharedExecution,
    putGrant: (...args) => f.privateStore.sharedExecution.putGrant(...args),
    putSession: session => f.privateStore.sharedExecution.putSession(session),
    getSession: (...args) => f.privateStore.sharedExecution.getSession(...args),
    getGrant: async (...args) => { const value = await f.privateStore.sharedExecution.getGrant(...args); if (block) { entered = true; await blocker.promise; } return value; },
  };
  const policy = await f.createPolicy(delayed); block = true;
  const launch = policy.authorizeLaunch({ conversationId: f.conversation.id, actorIdentityId: f.member.id, workspace: f.workspaceConfig, agent: f.agentConfig, cwd: f.profile.cwd });
  await until(() => entered);
  await f.client.updateWorkspaceMember(f.workspace.id, f.member.id, { actorIdentityId: f.owner.id, status: "disabled" });
  blocker.release(); await assert.rejects(launch, SharedExecutionDeniedError);
});

test("shared execution rejects cross-workspace and changed resolved launch inputs, unrecorded sessions and stale provenance", async t => {
  const f = await fixture(t); await f.approve();
  const input = { conversationId: f.conversation.id, actorIdentityId: f.owner.id, workspace: f.workspaceConfig, agent: f.agentConfig, cwd: f.profile.cwd };
  await assert.rejects(f.policy.authorizeLaunch({ ...input, cwd: "/" }));
  await assert.rejects(f.policy.authorizeLaunch({ ...input, agent: { ...f.agentConfig, modelId: "unapproved" } }));
  await assert.rejects(f.policy.authorizeLaunch({ ...input, workspace: { ...f.workspaceConfig, workspaceId: "other" } }));
  const host = f.host(); await host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id); await host.close();
  const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
  await assert.rejects(f.policy.authorizeBinding({ ...binding, runtimeSessionId: "unrecorded" }));
  await f.store.putAgentConfig({ ...f.agentConfig, modelProvider: "p", modelId: "new" });
  const changed = await createSharedExecutionPolicy({ client: f.client, bindingStore: f.store, store: f.privateStore.sharedExecution, profiles: [{ ...f.profile, agent: { ...f.agentConfig, modelProvider: "p", modelId: "new" } }] });
  const entry = (await changed.catalog(f.workspace.id, f.owner.id))[0]!;
  assert.equal(entry.state, "stale");
  assert.equal(entry.canApprove,true,"current newly designated profile may receive fresh consent");
  assert.equal((await f.policy.catalog(f.workspace.id,f.owner.id))[0]?.canApprove,false,"drift from existing operator snapshot requires operator review");
  await changed.changeGrant({ workspaceId: f.workspace.id, configId: f.agentConfig.id, actorIdentityId: f.owner.id, expectedRevision: entry.revision, fingerprint: entry.fingerprint, state: "approved", acknowledgeNativeFullAccess: true });
  await assert.rejects(changed.authorizeBinding(binding), SharedExecutionDeniedError);
  assert.ok(await f.store.disableBinding(binding.id,binding.generation,new Date().toISOString()));
  const disabled = (await f.store.getBinding(binding.id))!;
  await assert.rejects(f.policy.authorizeBinding(disabled), SharedExecutionDeniedError);
  await assert.rejects(f.policy.authorizeBinding({...disabled,agentIdentityId:f.owner.id}), SharedExecutionDeniedError);
});

test("shared execution rejects duplicate designations, archived workspaces and unavailable grant storage", async t => {
  const f = await fixture(t); await f.approve();
  await assert.rejects(createSharedExecutionPolicy({client:f.client,bindingStore:f.store,store:f.privateStore.sharedExecution,profiles:[f.profile,f.profile]}), SharedExecutionDeniedError);
  const input = {conversationId:f.conversation.id,actorIdentityId:f.owner.id,workspace:f.workspaceConfig,agent:f.agentConfig,cwd:f.profile.cwd};
  const getWorkspace = f.client.getWorkspace.bind(f.client);
  f.client.getWorkspace = async id => ({...await getWorkspace(id),status:"archived"});
  await assert.rejects(f.policy.authorizeLaunch(input), SharedExecutionDeniedError);
  await assert.rejects(f.policy.catalog(f.workspace.id,f.owner.id), SharedExecutionDeniedError);
  f.client.getWorkspace = getWorkspace;
  const unavailable = await f.createPolicy({
    getGrant: async () => {throw new Error("storage offline");},
    putGrant: (...args) => f.privateStore.sharedExecution.putGrant(...args),
    getSession: (...args) => f.privateStore.sharedExecution.getSession(...args),
    putSession: session => f.privateStore.sharedExecution.putSession(session),
  });
  await assert.rejects(unavailable.authorizeLaunch(input), SharedExecutionDeniedError);
});

test("shared execution denies waking a sleeping worker for a removed queued-message actor", async t => {
  const f = await fixture(t); await f.approve(); const host = f.host();
  await host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.id); await host.close();
  const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
  const now = new Date().toISOString();
  assert.ok(await f.store.acquireBindingLease(binding.id,"fixture-sleep",now,new Date(Date.now()+30000).toISOString()));
  assert.ok(await f.store.updateBindingState(binding.id,binding.generation,"fixture-sleep","sleeping",now,now,"connected",{sleptAt:now}));
  await f.store.releaseBindingLease(binding.id,binding.generation,"fixture-sleep");
  f.setSuspended();
  const restored = f.host(); await restored.restore();
  let wakeChecked = false, wakeActor: string | undefined;
  const authorize = f.policy.authorizeBinding.bind(f.policy);
  f.policy.authorizeBinding = async (record, actor) => {
    try { await authorize(record,actor); }
    finally { wakeChecked = true; wakeActor = actor; }
  };
  f.holdWakeRead();
  await f.client.postMessage(f.conversation.id,{participantId:f.member.id,body:"Queued while still admitted",to:[f.agent.id]});
  await until(f.wakeReadEntered);
  await f.client.updateWorkspaceMember(f.workspace.id,f.member.id,{actorIdentityId:f.owner.id,status:"disabled"});
  f.releaseWakeRead();
  await until(()=>wakeChecked);
  assert.equal(wakeActor,f.member.id,"wake admission must use the current trigger's actor");
  await until(async()=> (await f.store.getBinding(binding.id))?.state === "sleeping");
  assert.equal(f.counts().resumes,0);
  assert.equal(f.counts().dispatches,0);
  assert.equal(f.counts().starts,1);
});
