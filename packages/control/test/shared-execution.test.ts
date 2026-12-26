import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { InMemoryRelayBindingStore, restoreConversationBindings, type AgentRuntimePort, type RuntimePortTurn, type SharedExecutionStore } from "@minu/channels-relay";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { createSharedExecutionPolicy, SharedExecutionDeniedError } from "../src/shared-execution.ts";
import { LocalAgentHost, type LocalAgentHostOptions, type LocalManagedRuntimePort } from "../src/agent-host.ts";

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
  const launches: import("../src/agent-host.ts").ManagedRuntimeStartConfig[] = [];
  const sessions = new Map<string, string>(), turns = new Map<string, RuntimePortTurn>();
  let holdResult = false;
  let suspended = false, wakeReadEntered = false, wakeReadGate: ReturnType<typeof gate> | undefined;
  let starts = 0, dispatches = 0, resumes = 0, connects = 0, lookupGate: ReturnType<typeof gate> | undefined, lookupEntered = false;
  const runtime: LocalManagedRuntimePort & AgentRuntimePort = {
    async start(config) { return this.startManaged!(config, "legacy"); },
    async startManaged(config, ownerId) { launches.push(structuredClone(config)); const id = `session-${++starts}`; sessions.set(id, ownerId); return { id, ownerId }; },
    async status() { return "idle"; }, async messages() { return []; }, async send() { throw new Error("No legacy dispatch expected"); },
    async forceStopManaged() {}, async suspend() {},
    async getManagedSession(id, ownerId) { if (wakeReadGate) { wakeReadEntered = true; await wakeReadGate.promise; } return sessions.get(id) === ownerId ? { id, ownerId, state: suspended ? "suspended" : "active" } : undefined; },
    async connectManaged(id, ownerId) { connects++; return { id, ownerId }; },
    async resume(id, ownerId) { resumes++; suspended = false; return { id, ownerId }; },
    async turn(_id, turnId) { if (lookupGate) { lookupEntered = true; await lookupGate.promise; } return turns.get(turnId); },
    async startTurn(_id, id, input) { dispatches++; const turn: RuntimePortTurn = { id, input, status: holdResult ? "running" : "completed", ...(holdResult ? {} : {response: { role: "assistant" as const, content: "Approved result" }}), createdAt: now, updatedAt: now }; turns.set(id, turn); return turn; },
  };
  const hosts: LocalAgentHost[] = [];
  const host = (executionPolicy = policy, options: Pick<LocalAgentHostOptions, "idleSleepTimeoutMs" | "idleSleepCheckIntervalMs"> = {}) => {
    const value = new LocalAgentHost({ client, store, runtimes: { fake: runtime }, ...options, executionPolicy }); hosts.push(value); return value;
  };
  const availability = async (enabled: boolean, actorIdentityId = owner.id) => {
    const entry = (await policy.catalog(workspace.id, owner.id))[0]!;
    await policy.changeAvailability({workspaceId:workspace.id,configId:agentConfig.id,actorIdentityId,expectedRevision:entry.revision,enabled});
  };
  t.after(async () => { lookupGate?.release(); wakeReadGate?.release(); for (const host of hosts) await host.close(); await privateStore.close(); await server.close(); await rm(directory, { recursive: true, force: true }); });
  return { client, store, privateStore, owner, member, agent, workspace, conversation, workspaceConfig, agentConfig, profile, policy, createPolicy, host, availability,
    setSuspended() { suspended = true; }, holdWakeRead() { wakeReadGate = gate(); }, wakeReadEntered: () => wakeReadEntered, releaseWakeRead() { wakeReadGate?.release(); },
    runtime,launches,holdResult(){holdResult=true;},completeResult(){for(const turn of turns.values())if(turn.status==="running"){turn.status="completed";turn.response={role:"assistant",content:"ACCEPTED_RESULT_AFTER_DISABLE"};}},
    counts: () => ({ starts, dispatches, resumes, connects }), holdLookup() { lookupGate = gate(); }, releaseLookup() { lookupGate?.release(); }, entered: () => lookupEntered };
}

test("configured workspace agents default enabled, retain admin-only availability and restore without approval", async t => {
  const f=await fixture(t),host=f.host();
  assert.equal((await f.policy.catalog(f.workspace.id,f.owner.id))[0]?.state,"enabled");
  assert.equal(await f.privateStore.sharedExecution.getGrant(f.workspace.id,f.agentConfig.id),undefined);
  await assert.rejects(f.availability(false,f.member.id),SharedExecutionDeniedError);
  await host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.id);
  await f.client.postMessage(f.conversation.id,{participantId:f.member.id,body:"Do configured work",to:[f.agent.id]});
  await until(()=>f.counts().dispatches===1);await until(async()=> (await f.client.listMessages(f.conversation.id)).some(message=>message.body==="Approved result"));
  await host.close();const restored=f.host();await restored.restore();assert.equal(f.counts().starts,1);
  await f.availability(false);await restored.close();const disabled=f.host(),before=f.counts();await disabled.restore();
  assert.deepEqual(f.counts(),before,"disabled restore cannot reconnect or resume");
  await assert.rejects(f.policy.changeAvailability({workspaceId:f.workspace.id,configId:f.agentConfig.id,actorIdentityId:f.owner.id,expectedRevision:0,enabled:true}));
  await f.availability(true);await disabled.restore();assert.equal(f.counts().starts,1);
});

for(const change of ["disable","membership loss"] as const)test(`workspace agents deny ${change} during asynchronous turn preparation`,async t=>{
  const f=await fixture(t),host=f.host();await host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.id);f.holdLookup();
  const trigger=await f.client.postMessage(f.conversation.id,{participantId:f.member.id,body:"Wait for preparation",to:[f.agent.id]});await until(f.entered);
  if(change==="disable")await f.availability(false);
  else await f.client.updateWorkspaceMember(f.workspace.id,f.member.id,{actorIdentityId:f.owner.id,status:"disabled"});
  f.releaseLookup();await until(async()=>await f.store.getCursor(f.conversation.id,f.agent.id)===trigger.sequence);assert.equal(f.counts().dispatches,0);
});

test("routine settings do not reapprove or relabel existing session launches, including recomposed policy",async t=>{
  const f=await fixture(t),host=f.host();await host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.id);
  const binding=(await f.store.listConversationBindings(f.conversation.id))[0]!,session=await f.privateStore.sharedExecution.getSession(binding.runtimeAdapter,binding.runtimeSessionId);
  assert.ok(session?.assignmentFingerprint);f.holdLookup();
  await f.client.postMessage(f.conversation.id,{participantId:f.member.id,body:"Use existing session",to:[f.agent.id]});await until(f.entered);
  const changedAgent={...f.agentConfig,modelProvider:"provider",modelId:"new-model",personaPrompt:"Updated persona",skillIds:["new-skill"]};
  const changedWorkspace={...f.workspaceConfig,turnTimeoutMs:20000,notesFolderId:"notes",updatedAt:new Date().toISOString()};
  await f.store.putAgentConfig(changedAgent);await f.store.putWorkspaceConfig(changedWorkspace);f.releaseLookup();await until(()=>f.counts().dispatches===1);
  assert.equal(f.launches[0]?.model,undefined);assert.equal(f.launches[0]?.skillIds,undefined);
  assert.deepEqual(await f.privateStore.sharedExecution.getSession(binding.runtimeAdapter,binding.runtimeSessionId),session,"actual launch provenance remains immutable");
  assert.equal(await f.privateStore.sharedExecution.getGrant(f.workspace.id,f.agentConfig.id),undefined);
  await host.close();
  const rebuilt=await createSharedExecutionPolicy({client:f.client,bindingStore:f.store,store:f.privateStore.sharedExecution,profiles:[{...f.profile,workspace:changedWorkspace,agent:changedAgent,label:"Updated label"}]});
  await rebuilt.authorizeBinding((await f.store.getBinding(binding.id))!,f.member.id);
  await assert.rejects(rebuilt.authorizeLaunch({conversationId:f.conversation.id,actorIdentityId:f.owner.id,workspace:f.workspaceConfig,agent:f.agentConfig,cwd:f.profile.cwd}));
  const next=await rebuilt.authorizeLaunch({conversationId:f.conversation.id,actorIdentityId:f.owner.id,workspace:changedWorkspace,agent:changedAgent,cwd:f.profile.cwd});
  assert.equal(next.assignmentFingerprint,session!.assignmentFingerprint);assert.notEqual(next.fingerprint,session!.fingerprint);
});

test("workspace admission follows delayed availability I/O with current membership",async t=>{
  const f=await fixture(t),blocker=gate();t.after(blocker.release);let block=false,entered=false;
  const base=f.privateStore.sharedExecution;
  const delayed:SharedExecutionStore={putGrant:(...args)=>base.putGrant(...args),putSession:value=>base.putSession(value),getSession:(...args)=>base.getSession(...args),
    getGrant:async(...args)=>{const value=await base.getGrant(...args);if(block){entered=true;await blocker.promise;}return value;}};
  const policy=await f.createPolicy(delayed);block=true;
  const pending=policy.authorizeLaunch({conversationId:f.conversation.id,actorIdentityId:f.member.id,workspace:f.workspaceConfig,agent:f.agentConfig,cwd:f.profile.cwd});
  await until(()=>entered);await f.client.updateWorkspaceMember(f.workspace.id,f.member.id,{actorIdentityId:f.owner.id,status:"disabled"});
  blocker.release();await assert.rejects(pending,SharedExecutionDeniedError);
});

test("workspace session authority rejects foreign mapping, disabled bindings and execution-assignment drift",async t=>{
  const f=await fixture(t),host=f.host();await host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.id);await host.close();
  const binding=(await f.store.listConversationBindings(f.conversation.id))[0]!;
  const getSession=f.privateStore.sharedExecution.getSession.bind(f.privateStore.sharedExecution);
  f.privateStore.sharedExecution.getSession=async(...args)=>{const session=await getSession(...args);assert.ok(session);return {...session,assignmentFingerprint:undefined};};
  await f.policy.authorizeBinding(binding,f.owner.id); // Exact baseline proves legacy launch mapping without rewriting it.
  f.privateStore.sharedExecution.getSession=async(...args)=>{const session=await getSession(...args);assert.ok(session);return {...session,assignmentFingerprint:undefined,fingerprint:"0".repeat(64)};};
  await assert.rejects(f.policy.authorizeBinding(binding));
  f.privateStore.sharedExecution.getSession=getSession;
  for(const altered of [{...binding,runtimeSessionId:"unrecorded"},{...binding,runtimeOwnerId:"other-owner"},{...binding,generation:binding.generation+1},{...binding,agentIdentityId:f.owner.id}])await assert.rejects(f.policy.authorizeBinding(altered));
  const changedRoot=join(f.profile.cwd,"other");await mkdir(changedRoot);await f.store.putWorkspaceConfig({...f.workspaceConfig,rootUri:changedRoot});
  await assert.rejects(f.policy.authorizeBinding(binding));await f.store.putWorkspaceConfig(f.workspaceConfig);
  await f.store.putAgentConfig({...f.agentConfig,runtimeAdapter:"other"});await assert.rejects(f.policy.authorizeBinding(binding));await f.store.putAgentConfig(f.agentConfig);
  assert.ok(await f.store.disableBinding(binding.id,binding.generation,new Date().toISOString()));await assert.rejects(f.policy.authorizeBinding((await f.store.getBinding(binding.id))!));
});

test("legacy revoked records remain disabled after recomposition; missing authority fails closed",async t=>{
  const f=await fixture(t);
  await f.privateStore.sharedExecution.putGrant({workspaceId:f.workspace.id,configId:f.agentConfig.id,fingerprint:"a".repeat(64),revision:1,state:"revoked",actorIdentityId:f.owner.id,nativeAccess:"full-os-user",updatedAt:new Date().toISOString()},0);
  const rebuilt=await f.createPolicy();assert.equal((await rebuilt.catalog(f.workspace.id,f.owner.id))[0]?.state,"disabled");
  await assert.rejects(f.host(rebuilt).startConversationAgent(f.conversation.id,f.agent.id,f.owner.id));
  await assert.rejects(createSharedExecutionPolicy({client:f.client,bindingStore:f.store,store:f.privateStore.sharedExecution,profiles:[f.profile,f.profile]}));
  const unavailable=await f.createPolicy({getGrant:async()=>{throw new Error("offline");},putGrant:(...args)=>f.privateStore.sharedExecution.putGrant(...args),getSession:(...args)=>f.privateStore.sharedExecution.getSession(...args),putSession:value=>f.privateStore.sharedExecution.putSession(value)});
  await assert.rejects(unavailable.authorizeLaunch({conversationId:f.conversation.id,actorIdentityId:f.owner.id,workspace:f.workspaceConfig,agent:f.agentConfig,cwd:f.profile.cwd}));
  const get=f.client.getWorkspace.bind(f.client);f.client.getWorkspace=async id=>({...await get(id),status:"archived"});await assert.rejects(rebuilt.catalog(f.workspace.id,f.owner.id));
});

test("shared execution denies waking a sleeping worker for a removed queued-message actor", async t => {
  const f = await fixture(t); const host = f.host();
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

test("disabling prevents future work without discarding an already admitted result",async t=>{
  const f=await fixture(t),host=f.host();await host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.id);f.holdResult();
  const trigger=await f.client.postMessage(f.conversation.id,{participantId:f.member.id,body:"Complete after availability change",to:[f.agent.id]});
  await until(()=>f.counts().dispatches===1);await f.availability(false);f.completeResult();
  await until(async()=>await f.store.getCursor(f.conversation.id,f.agent.id)===trigger.sequence);
  assert.equal(f.counts().dispatches,1);assert.equal((await f.client.listMessages(f.conversation.id)).some(message=>message.body.includes("ACCEPTED_RESULT_AFTER_DISABLE")),true);
});

for (const phase of ["connect", "resume"] as const) for (const change of ["none", "disable", "removed actor", "lease takeover"] as const) {
  test(`queued lifecycle admission: ${phase}, ${change}`, { timeout: 15_000 }, async t => {
    const f = await fixture(t), host = f.host();
    await host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await host.close();
    const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    if (phase === "resume") f.setSuspended();
    const trigger = await f.client.postMessage(f.conversation.id, { participantId: f.member.id, body: "Keep this exact queued input", to: [f.agent.id] });
    const before = f.counts(), proof = gate();
    let authorized = false, actor: string | undefined;
    f.holdWakeRead();
    const restoring = restoreConversationBindings({ client: f.client, store: f.store, conversationId: f.conversation.id,
      bindingIds: [binding.id], expectedBinding: binding, runtimes: { fake: f.runtime }, leaseOwner: "queued-policy-controller", resumeQueued: true,
      actorIdentityId: f.member.id, authorizeExecution: async (record, actorId) => {
        actor = actorId;
        await f.policy.authorizeBinding(record, actorId);
        if (change === "lease takeover") { authorized = true; await proof.promise; }
      } });
    try {
      await until(f.wakeReadEntered);
      if (change === "disable") await f.availability(false);
      if (change === "removed actor") await f.client.updateWorkspaceMember(f.workspace.id, f.member.id, { actorIdentityId: f.owner.id, status: "disabled" });
      f.releaseWakeRead();
      if (change === "lease takeover") {
        await until(() => authorized);
        await f.store.releaseBindingLease(binding.id, binding.generation, "queued-policy-controller");
        assert.ok(await f.store.acquireBindingLease(binding.id, "winning-controller", new Date().toISOString(), new Date(Date.now() + 30_000).toISOString()));
        proof.release();
      }
      const restored = await restoring;
      assert.equal(actor, f.member.id);
      assert.equal(restored.bindings.length, change === "none" ? 1 : 0);
      assert.equal(f.counts().connects - before.connects, change === "none" && phase === "connect" ? 1 : 0);
      assert.equal(f.counts().resumes - before.resumes, change === "none" && phase === "resume" ? 1 : 0);
      assert.equal(f.counts().starts, 1); assert.equal(f.counts().dispatches, 0);
      assert.ok(await f.store.getCursor(f.conversation.id, f.agent.id) < trigger.sequence);
      const current = (await f.store.getBinding(binding.id))!;
      assert.equal(current.runtimeSessionId, binding.runtimeSessionId); assert.equal(current.generation, binding.generation);
      if (change === "lease takeover") assert.equal(current.leaseOwner, "winning-controller");
    } finally {
      proof.release(); f.releaseWakeRead();
      await (await restoring).close();
    }
  });
}

for (const revoked of [false, true]) test(`idle receipt admission rechecks execution policy after suspension (revoked=${revoked})`, { timeout: 15_000 }, async t => {
  const f = await fixture(t), returned = gate();
  let issued = 0, confirmations = 0, pending = false;
  const inventory = f.runtime.getManagedSession!.bind(f.runtime);
  f.runtime.suspend = async (id, ownerId) => {
    f.setSuspended(); pending = true; issued++;
    await returned.promise;
    return { sessionId: id, ownerId, generation: "native-generation", receiptId: "private-idle-receipt" };
  };
  f.runtime.getManagedSession = async (...args) => {
    const session = await inventory(...args);
    return session && pending && !confirmations ? { ...session, state: "unavailable" } : session;
  };
  f.runtime.confirmIdleSuspend = async () => { confirmations++; };
  const host = f.host(undefined, { idleSleepTimeoutMs: 100, idleSleepCheckIntervalMs: 10 });
  try {
    await host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await until(() => issued === 1);
    if (revoked) await f.availability(false);
    returned.release();
    await until(() => host.workSnapshot().pendingLifecycle === 0);
    assert.equal(confirmations, revoked ? 0 : 1);
    const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    assert.equal(binding.state, "sleeping");
    assert.equal(Boolean(binding.sleptAt), !revoked);
    assert.equal(f.counts().starts, 1); assert.equal(f.counts().resumes, 0); assert.equal(f.counts().dispatches, 0);
  } finally { returned.release(); }
});

test("trusted profile registration validates atomically and fences an admission awaiting replacement",async t=>{
  const f=await fixture(t),blocked=gate();t.after(blocked.release);let waiting=false,entered=false;
  const base=f.privateStore.sharedExecution;
  const delayed:SharedExecutionStore={putGrant:(...args)=>base.putGrant(...args),putSession:value=>base.putSession(value),getSession:(...args)=>base.getSession(...args),
    getGrant:async(...args)=>{const record=await base.getGrant(...args);if(waiting){entered=true;await blocked.promise;}return record;}};
  const policy=await f.createPolicy(delayed);
  await assert.rejects(policy.replaceProfiles([f.profile,f.profile]));assert.equal((await policy.catalog(f.workspace.id,f.owner.id)).length,1,"failed replacement preserves registry");
  waiting=true;const launch=policy.authorizeLaunch({conversationId:f.conversation.id,actorIdentityId:f.owner.id,workspace:f.workspaceConfig,agent:f.agentConfig,cwd:f.profile.cwd});
  await until(()=>entered);await policy.replaceProfiles([{...f.profile,label:"Updated trusted slot"}]);blocked.release();await assert.rejects(launch,SharedExecutionDeniedError);
});
