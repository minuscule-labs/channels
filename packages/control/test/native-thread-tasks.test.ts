import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { createSharedExecutionPolicy } from "../src/shared-execution.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { InMemoryRelayBindingStore, type RuntimePortMessage, type RuntimePortTurn } from "@minu/channels-relay";
import { LocalAgentHost, type LocalManagedRuntimePort, type ManagedRuntimeStartConfig } from "../src/agent-host.ts";
import { createNativeThreadTools,nativeTaskCall } from "../src/native-thread-tools.ts";
import { LocalAgentHostConfiguration } from "../src/configuration.ts";
import { LocalAgentSessionInspections } from "../src/agent-session-inspection.ts";

const title = "Focused feature check";
const resultBody = "Focused check failed on fixture revision abc. See [test evidence](https://example.com/check). Full suite not run.";
async function until(check: () => boolean | Promise<boolean>, timeoutMs = 7000) {
  const deadline = Date.now()+timeoutMs;
  while (!await check()) { assert.ok(Date.now()<deadline,"native condition timed out"); await new Promise(resolve=>setTimeout(resolve,10)); }
}
async function fixture(options: { untitled?: boolean; output?: string; leaseMs?: number; sharedExecution?: boolean; childLookup?: { entered(): void; promise: Promise<void> } } = {}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(),"channels-native-task-")));
  const server = await createConversationHttpServer({port:0}); const client = new ConversationClient(server.endpoint,{serviceToken:server.serviceToken});
  const store = new InMemoryRelayBindingStore();
  const owner = await client.createIdentity({type:"human"}), agent = await client.createIdentity({type:"agent"});
  const workspace = await client.createWorkspace({slug:"native",name:"Native"});
  await client.addWorkspaceMember(workspace.id,{identityId:owner.id,mentionHandle:"owner",accessRole:"owner"});
  await client.addWorkspaceMember(workspace.id,{identityId:agent.id,mentionHandle:"agent"});
  const parent = await client.createConversation({workspaceId:workspace.id,participantIds:[owner.id,agent.id]});
  const now = new Date().toISOString();
  await store.putWorkspaceConfig({workspaceId:workspace.id,rootUri:directory,createdAt:now,updatedAt:now});
  await store.putAgentConfig({id:"agent-config",workspaceId:workspace.id,agentIdentityId:agent.id,runtimeAdapter:"fake",status:"active",createdAt:now,updatedAt:now});
  const starts: ManagedRuntimeStartConfig[] = [], turns = new Map<string,RuntimePortTurn>();
  const sessions = new Map<string,{ownerId:string;status:"idle"|"working"|"offline";messages:RuntimePortMessage[]}>();
  const targets = new Map<string,{origin:string;token:string}>(); const parentResults: unknown[] = [], errors: Error[] = [];
  let childReads = 0;
  let holdChild = false, holdParent = false, selectedRootMessageId: string | undefined;
  const runtime: LocalManagedRuntimePort = {
    async start(config) { return this.startManaged!(config,"legacy"); },
    async startManaged(config,ownerId) { starts.push(config); const id=`session-${starts.length}`; sessions.set(id,{ownerId,status:"idle",messages:[]}); return {id,ownerId}; },
    async status(id) { return sessions.get(id)?.status ?? "offline"; }, async messages(id) { return sessions.get(id)?.messages ?? []; },
    async send() { throw new Error("Must use recoverable turn"); },
    async connectManaged(id,ownerId) { assert.equal(sessions.get(id)?.ownerId,ownerId); return {id,ownerId}; },
    async getManagedSession(id,ownerId) { const value=sessions.get(id); return value?.ownerId===ownerId ? {id,ownerId,state:value.status==="offline"?"suspended":"active"} : undefined; },
    async resume(id,ownerId) { assert.equal(sessions.get(id)?.ownerId,ownerId); return {id,ownerId}; },
    async configureHostTools(id,ownerId,target) { assert.equal(sessions.get(id)?.ownerId,ownerId); if(target) targets.set(id,target); else targets.delete(id); },
    async forceStopManaged(id,ownerId) { assert.equal(sessions.get(id)?.ownerId,ownerId); sessions.get(id)!.status="offline"; },
    async suspend(id,ownerId) { assert.equal(sessions.get(id)?.ownerId,ownerId);assert.equal(sessions.get(id)!.status,"idle");sessions.get(id)!.status="offline"; },
    async interrupt(id) { sessions.get(id)!.status="idle"; for(const turn of turns.values())if(turn.status==="running"&&turn.id.includes(parent.id))turn.status="interrupted"; },
    async turn(_id,turnId) { if(turnId.startsWith("focused-task:")) childReads++; if (turnId.startsWith("focused-task:") && options.childLookup) { options.childLookup.entered(); await options.childLookup.promise; } return turns.get(turnId); },
    async startTurn(id,turnId,input) {
      assert.equal(turns.has(turnId),false,"No repeated execution");
      const turn:RuntimePortTurn={id:turnId,input,status:"running",createdAt:now,updatedAt:now}; turns.set(turnId,turn); sessions.get(id)!.status="working";
      if(starts[Number(id.split("-")[1])-1].hostTools?.some(tool => tool.name === "channels_delegate_task")) {
        void (async()=>{
          const target=targets.get(id)!;
          const response=await fetch(target.origin+"/invoke",{method:"POST",headers:{authorization:`Bearer ${target.token}`,"content-type":"application/json"},
            body:JSON.stringify({toolName:"channels_delegate_task",toolCallId:"native-call",operationId:turnId,arguments:{requestId:"native-request-0001",...(options.untitled ? {} : { title }), ...(selectedRootMessageId ? { rootMessageId: selectedRootMessageId } : {})}})});
          const value=await response.json(); parentResults.push(value);
          if(response.ok&&!holdParent){ turn.response={role:"assistant",content:"Main continued after child result"}; turn.status="completed"; sessions.get(id)!.status="idle"; }
          else if(response.ok) { /* Keep the real parent turn boundary open for retry evidence. */ }
          else { turn.status="failed"; sessions.get(id)!.status="idle"; }
        })().catch(error=>errors.push(error));
      } else if(!holdChild) {
        turn.response={role:"assistant",content:options.output ?? resultBody}; turn.status="completed"; sessions.get(id)!.status="idle";
      }
      return turn;
    },
  };
  const privateStore = options.sharedExecution ? await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory,"private.db")) }) : undefined;
  const executionPolicy = privateStore ? await createSharedExecutionPolicy({ client, bindingStore: store, store: privateStore.sharedExecution,
    profiles: [{ workspace: (await store.getWorkspaceConfig(workspace.id))!, agent: (await store.getAgentConfig("agent-config"))!, cwd: directory, label: "Shared native builder" }] }) : undefined;
  const host = new LocalAgentHost({client,store,runtimes:{fake:runtime},executionPolicy,bindingLeaseDurationMs:options.leaseMs,onError:error=>errors.push(error)});
  return {client,store,owner,agent,parent,host,runtime,starts,turns,sessions,targets,parentResults,errors,executionPolicy,childReads:()=>childReads,setRootMessageId(value:string){selectedRootMessageId=value;},setHoldChild(value:boolean){holdChild=value;},setHoldParent(value:boolean){holdParent=value;},
    async close(){await host.close();await privateStore?.close();await server.close();await rm(directory,{recursive:true,force:true});}};
}

test("native main turn delegates child with normal thread context, publishes one result and continues the original session",{timeout:15000},async()=>{
  const f=await fixture();
  try {
    const configuration=new LocalAgentHostConfiguration({client:f.client,store:f.store});
    const policy=await configuration.createAuthoredDocument(f.parent.workspaceId,f.owner.id,{conversationId:f.parent.id,
      kind:"instructions",content:"PUBLISHED_CHANNEL_POLICY_RETAINED: never modify production data."});
    await configuration.updateAuthoredDocument(f.parent.workspaceId,policy.id,f.owner.id,{action:"publish",expectedVersion:1});
    const root=await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"PUBLIC_PARENT_CONTEXT_SENTINEL",to:[]});
    const sibling=await f.client.createThread(f.parent.id,{actorIdentityId:f.owner.id,rootMessageId:root.id});
    await f.client.postMessage(sibling.id,{participantId:f.owner.id,body:"SIBLING_CONTEXT_SENTINEL",to:[]});
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");
    await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    const parentBinding=(await f.store.listConversationBindings(f.parent.id))[0];
    f.sessions.get(parentBinding.runtimeSessionId)!.messages.push({role:"user",content:"PRIVATE_RUNTIME_SENTINEL"});
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Test the selected feature in a focused task",to:[f.agent.id]});
    await until(async()=> (await f.client.listMessages(f.parent.id)).some(m=>m.body==="Main continued after child result"));
    const children=(await f.client.listThreads(f.parent.id)).filter(t=>t.thread.task);
    assert.equal(children.length,1); assert.ok(children[0].thread.context.some(message=>message.id===root.id));
    assert.equal(children[0].thread.task?.state,"completed"); assert.ok(children[0].thread.task?.reportMessageId);
    assert.equal(f.starts.length,2); assert.equal(f.starts[1].hostTools?.length,8); assert.ok(f.starts[1].hostTools?.every(tool=>tool.replayPolicy === "revalidate"));
    assert.equal(f.starts[0].hostTools?.[0].timeoutMs,0,"Control owns the native task deadline");
    const childTurn=[...f.turns.values()].find(t=>t.id.startsWith("focused-task:"))!;
    assert.match(f.starts[1].appendSystemPrompt??"",/PUBLIC_PARENT_CONTEXT_SENTINEL/);
    assert.match(f.starts[1].appendSystemPrompt??"",/\[THREAD ROOT\]/);
    assert.doesNotMatch(childTurn.input+f.starts[1].appendSystemPrompt,/SIBLING_CONTEXT_SENTINEL|PRIVATE_RUNTIME_SENTINEL/);
    assert.equal((await f.store.getSessionInspectionRecords(f.parent.workspaceId,children[0].id,f.agent.id)).activation?.contextMode,"with_context");
    assert.match(f.starts[1].appendSystemPrompt??"",/PUBLISHED_CHANNEL_POLICY_RETAINED/);
    assert.match(childTurn.input,/Test the selected feature in a focused task/);
    assert.doesNotMatch(childTurn.input,/JSON object|acceptanceCriteria|testedState/);
    assert.equal((await f.store.listConversationBindings(f.parent.id))[0].runtimeSessionId,parentBinding.runtimeSessionId);
    assert.equal((f.parentResults[0] as {body:string}).body,resultBody);
    assert.equal((await f.client.listMessages(f.parent.id)).filter(m=>m.body.includes("View thread")).length,1);
    assert.equal(f.errors.length,0,f.errors.map(e=>e.message).join("; "));
    const ownBinding=(await f.store.listConversationBindings(children[0].id))[0];
    const additional={...ownBinding,id:"additional-task-binding",agentIdentityId:"another-agent",runtimeSessionId:"another-session"};
    await f.store.putBinding(additional);
    await assert.rejects(f.host.closeConversationTask(children[0].id,f.owner.id),/Stop other agents/);
    assert.equal(f.sessions.get(ownBinding.runtimeSessionId)?.status,"idle","Close must reject before suspending any worker");
    assert.equal((await f.client.getConversation(children[0].id)).thread?.task?.closedAt,undefined);
    await f.store.deleteBinding(additional.id);
    const suspend = f.runtime.suspend!.bind(f.runtime);
    let receipts = 0, confirmations = 0;
    Object.assign(f.runtime, {
      async suspend(id: string, ownerId: string) { await suspend(id, ownerId); receipts++;
        return { sessionId: id, ownerId, generation: "closed-task-generation", receiptId: "closed-task-receipt" }; },
      async confirmIdleSuspend() { confirmations++; },
    });
    await f.host.closeConversationTask(children[0].id,f.owner.id);
    assert.ok((await f.client.getConversation(children[0].id)).thread?.task?.closedAt);
    assert.equal(receipts, 1); assert.equal(confirmations, 0, "task closure must never grant automatic cold wake");
  } finally {await f.close();}
});

test("restored legacy parent sessions keep their identity but require explicit replacement before message-based delegation", {timeout:15000}, async () => {
  const f = await fixture(); let restored: LocalAgentHost | undefined;
  try {
    await f.client.setAgentTaskPolicy(f.parent.id, f.owner.id, "allowed");
    await f.host.startConversationAgent(f.parent.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.parent.id))[0]!;
    await f.host.close();
    const inspect = f.store.getSessionInspectionRecords.bind(f.store);
    f.store.getSessionInspectionRecords = async (...args) => {
      const records = await inspect(...args);
      // Model an activation created before native declaration versions were recorded.
      if (records.activation?.bindingGeneration === original.generation) records.activation.nativeTaskToolVersion = undefined;
      return records;
    };
    restored = new LocalAgentHost({client:f.client, store:f.store, runtimes:{fake:f.runtime}, onError:error=>f.errors.push(error)});
    await restored.restore();
    const inspector = new LocalAgentSessionInspections({client:f.client, store:f.store, runtimes:{fake:f.runtime}});
    assert.equal((await inspector.read(f.parent.id, f.agent.id, f.owner.id)).recorded?.delegation, "requires_new_session");
    assert.equal((await f.store.listConversationBindings(f.parent.id))[0]!.runtimeSessionId, original.runtimeSessionId);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Delegate this check",to:[f.agent.id]});
    await until(()=>f.parentResults.length === 1);
    assert.equal((f.parentResults[0] as {error:string}).error, "native_task_session_refresh_required");
    assert.equal((await f.client.listThreads(f.parent.id)).length, 0);
    assert.equal(f.starts.length, 1, "reconnect never replaces a saved Runtime session");
    await until(()=>restored!.agentWorkSnapshot(f.parent.id, f.agent.id)?.activeTurns === 0);
    await restored.replaceConversationAgent(f.parent.id, f.agent.id, f.owner.id, "with_context");
    const current = (await f.store.listConversationBindings(f.parent.id))[0]!;
    assert.equal(current.generation, original.generation + 1);
    assert.notEqual(current.runtimeSessionId, original.runtimeSessionId);
    assert.equal((await inspector.read(f.parent.id, f.agent.id, f.owner.id)).recorded?.delegation, "current");
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Delegate using the updated contract",to:[f.agent.id]});
    await until(()=>f.parentResults.length === 2);
    assert.equal((f.parentResults[1] as {state:string}).state,"completed");
    assert.equal((await f.client.listThreads(f.parent.id)).length,1);
    assert.equal(f.starts.filter(config => config.hostTools?.some(tool=>tool.name === "channels_delegate_task")).length,2,"only explicit replacement creates another parent with delegation tools");
    assert.equal((await f.store.listConversationBindings((await f.client.listThreads(f.parent.id))[0]!.id)).length,1);
    await until(()=>restored!.agentWorkSnapshot(f.parent.id, f.agent.id)?.activeTurns === 0);
    assert.deepEqual(f.errors,[]);
  } finally { await restored?.close(); await f.close(); }
});

test("focused dispatch allowance does not extend the overall turn limit or repeat execution", async () => {
  const f = await fixture();
  const dispatch = f.runtime.startTurn!.bind(f.runtime);
  Object.assign(f.runtime, { operationTimeouts: { startTurnMs: 14_000 } });
  let calls = 0;
  f.runtime.startTurn = async (...args) => {
    calls++;
    const turn = await dispatch(...args);
    await new Promise(resolve => setTimeout(resolve, 250));
    return turn;
  };
  try {
    await f.store.putWorkspaceConfig({ ...(await f.store.getWorkspaceConfig(f.parent.workspaceId))!, turnTimeoutMs: 80 });
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "one bounded input", to: [] });
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
      requestId: "bounded-focused-allowance-0001", agentIdentityId: f.agent.id, rootMessageId: root.id,
    });
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, "blocked");
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(calls, 1);
    assert.equal(f.starts.length, 1);
    assert.equal([...f.sessions.values()][0].status, "offline");
  } finally { await f.close(); }
});

test("focused provider authentication failure retains its session and blocked result without forced shutdown or replay", async () => {
  const f = await fixture();
  let calls = 0, stops = 0;
  const stop = f.runtime.forceStopManaged!.bind(f.runtime);
  f.runtime.forceStopManaged = async (...args) => { stops++; return stop(...args); };
  f.runtime.startTurn = async (_id, turnId, input) => {
    calls++;
    const time = new Date().toISOString();
    const turn: RuntimePortTurn = { id: turnId, input, status: "failed", failureCode: "authentication_required", error: "PRIVATE_AUTH_DIAGNOSTIC", createdAt: time, updatedAt: time };
    f.turns.set(turnId, turn); return turn;
  };
  try {
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "Retain this failed task", to: [] });
    const input = { requestId: "auth-focused-request-0001", agentIdentityId: f.agent.id, rootMessageId: root.id };
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, input);
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    const task = (await f.client.getConversation(child.id)).thread!.task!;
    assert.equal(task.state, "blocked");
    const result = (await f.client.listMessages(child.id)).find(message => message.id === task.resultMessageId)!;
    assert.match(result.body, /Provider authentication required/); assert.doesNotMatch(result.body, /PRIVATE_|New session|Restart/);
    const binding = (await f.store.listConversationBindings(child.id))[0];
    assert.equal(f.sessions.get(binding.runtimeSessionId)?.status, "idle");
    await f.host.createConversationTask(f.parent.id, f.owner.id, input);
    assert.equal(calls, 1); assert.equal(stops, 0); assert.equal(f.starts.length, 1);
    assert.equal((await f.store.listConversationBindings(child.id))[0].runtimeSessionId, binding.runtimeSessionId);
  } finally { await f.close(); }
});

test("focused startup renews its binding lease beyond thirty seconds without duplicate dispatch", { timeout: 45000 }, async () => {
  const f = await fixture();
  const dispatch = f.runtime.startTurn!.bind(f.runtime), renew = f.store.renewBindingLease.bind(f.store);
  Object.assign(f.runtime, { operationTimeouts: { startTurnMs: 40_000 } });
  let calls = 0, renewals = 0;
  f.store.renewBindingLease = async (...args) => {
    const renewed = await renew(...args);
    if (renewed) renewals++;
    return renewed;
  };
  f.runtime.startTurn = async (...args) => {
    calls++;
    const before = (await f.store.listConversationBindings((await f.client.listThreads(f.parent.id))[0].id))[0];
    await new Promise(resolve => setTimeout(resolve, 31_000));
    const after = (await f.store.getBinding(before.id))!;
    assert.equal(after.generation, before.generation);
    assert.equal(after.leaseOwner, before.leaseOwner);
    assert.ok(after.leaseExpiresAt! > new Date().toISOString(), "lease remains valid before native dispatch");
    assert.ok(renewals >= 2, "pending startup renews more than once before the original lease expires");
    return dispatch(...args);
  };
  try {
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "one slow focused input", to: [] });
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
      requestId: "slow-focused-allowance-0001", agentIdentityId: f.agent.id, rootMessageId: root.id,
    });
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId), 40_000);
    assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, "completed");
    assert.equal(calls, 1);
    assert.equal((await f.client.listMessages(child.id)).length, 1);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test("focused admission joins the single renewal and cannot outlive a refused proof", { timeout: 5000 }, async () => {
  const f = await fixture({ leaseMs: 900 });
  let releaseSetup!: () => void, releaseRenewal!: (value: boolean) => void;
  const setup = new Promise<void>(resolve => { releaseSetup = resolve; });
  const renewal = new Promise<boolean>(resolve => { releaseRenewal = resolve; });
  const configure = f.runtime.configureHostTools!.bind(f.runtime), dispatch = f.runtime.startTurn!.bind(f.runtime);
  let entered = false, renewals = 0, dispatches = 0;
  f.runtime.configureHostTools = async (...args) => { await configure(...args); entered = true; await setup; };
  f.runtime.startTurn = async (...args) => { dispatches++; return dispatch(...args); };
  f.store.renewBindingLease = async () => { renewals++; return renewal; };
  try {
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "one serialized input", to: [] });
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
      requestId: "serialized-renewal-proof-0001", agentIdentityId: f.agent.id, rootMessageId: root.id,
    });
    await until(() => entered && renewals === 1);
    const binding = (await f.store.listConversationBindings(child.id))[0];
    const scopes = (f.host as unknown as { nativeScopes: Map<string, { verifyExecution?: () => Promise<void> }> }).nativeScopes;
    const verify = scopes.get(`${binding.id}:${binding.generation}`)!.verifyExecution!;
    // Past half-life, the old eager path could launch competing renewals here.
    await new Promise(resolve => setTimeout(resolve, 200));
    const joined = Promise.allSettled([verify(), verify()]);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(renewals, 1);
    releaseRenewal(false);
    const proofs = await joined;
    assert.ok(proofs.every(proof => proof.status === "rejected"));
    releaseSetup();
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, "blocked");
    assert.equal(dispatches, 0);
    assert.equal(f.starts.length, 1);
  } finally { releaseRenewal(false); releaseSetup(); await f.close(); }
});

test("stalled renewal cannot block deadline shutdown or mutate the next route's lease", { timeout: 5000 }, async () => {
  const f = await fixture({ leaseMs: 600 });
  let releaseRenewal!: () => void, releaseDispatch!: () => void;
  const renewalGate = new Promise<void>(resolve => { releaseRenewal = resolve; });
  const dispatchGate = new Promise<void>(resolve => { releaseDispatch = resolve; });
  const renew = f.store.renewBindingLease.bind(f.store), dispatch = f.runtime.startTurn!.bind(f.runtime);
  const stop = f.runtime.forceStopManaged!.bind(f.runtime);
  let renewals = 0, dispatches = 0, stopped = false, lateRenewal: boolean | undefined;
  f.store.renewBindingLease = async (...args) => {
    renewals++;
    await renewalGate;
    lateRenewal = await renew(...args);
    return lateRenewal;
  };
  f.runtime.startTurn = async (...args) => { dispatches++; const turn = await dispatch(...args); await dispatchGate; return turn; };
  f.runtime.forceStopManaged = async (...args) => { stopped = true; return stop(...args); };
  try {
    await f.store.putWorkspaceConfig({ ...(await f.store.getWorkspaceConfig(f.parent.workspaceId))!, turnTimeoutMs: 280 });
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "one deadline input", to: [] });
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
      requestId: "stalled-renewal-deadline-0001", agentIdentityId: f.agent.id, rootMessageId: root.id,
    });
    await until(() => renewals === 1);
    await until(() => stopped, 1500);
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId), 1500);
    assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, "blocked");
    const binding = (await f.store.listConversationBindings(child.id))[0];
    // The normal route on this same host must not reuse the focused renewal token.
    const hostOwner = (f.host as unknown as { leaseOwner: string }).leaseOwner;
    const now = new Date();
    const winner = await f.store.acquireBindingLease(binding.id, hostOwner, now.toISOString(),
      new Date(now.getTime() + 60_000).toISOString(), { generation: binding.generation, state: binding.state });
    assert.ok(winner);
    releaseRenewal(); releaseDispatch();
    await until(() => lateRenewal !== undefined);
    assert.equal(lateRenewal, false);
    const after = (await f.store.getBinding(binding.id))!;
    assert.equal(after.leaseOwner, winner.leaseOwner);
    assert.equal(after.leaseExpiresAt, winner.leaseExpiresAt);
    assert.equal(dispatches, 1);
    assert.equal(renewals, 1);
    assert.equal(f.starts.length, 1);
  } finally { releaseRenewal(); releaseDispatch(); await f.close(); }
});

test("retired focused heartbeat cannot revoke the following normal turn's native tools", { timeout: 10000 }, async t => {
  const f = await fixture({ leaseMs: 9000 });
  const dispatch = f.runtime.startTurn!.bind(f.runtime), read = f.store.getBinding.bind(f.store);
  let focusedCompleted = false, finalProofSeen = false, heartbeatQueued = false;
  let heartbeat: (() => void) | undefined, rejectHeartbeat!: (error: Error) => void;
  const delayedFailure = new Promise<void>((_resolve, reject) => { rejectHeartbeat = reject; });
  void delayedFailure.catch(() => {});
  const clock = performance.now.bind(performance), interval = globalThis.setInterval;
  const host = f.host as unknown as { withTimeout<T>(operation: Promise<T>, ms: number, label: string): Promise<T>;
    nativeScopes: Map<string, { operationId: string; leaseOwner?: string }> };
  const wait = host.withTimeout.bind(host);
  t.mock.method(globalThis, "setInterval", ((callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if (ms === 3000 && !heartbeat) heartbeat = () => callback(...args);
    return interval(callback, ms, ...args);
  }) as typeof setInterval);
  t.mock.method(host, "withTimeout", <T>(operation: Promise<T>, ms: number, label: string): Promise<T> => {
    if (label === "Task lease renewal timed out") {
      void operation.catch(() => {});
      return delayedFailure as Promise<T>;
    }
    return wait(operation, ms, label);
  });
  t.mock.method(performance, "now", () => {
    const now = clock();
    if (finalProofSeen && !heartbeatQueued) {
      heartbeatQueued = true;
      assert.ok(heartbeat);
      heartbeat(); // An admitted heartbeat begins between final proof and task retirement.
    }
    return now;
  });
  f.runtime.startTurn = async (...args) => {
    const turn = await dispatch(...args);
    if (args[1].startsWith("focused-task:")) focusedCompleted = true;
    return turn;
  };
  f.store.getBinding = async id => {
    const value = await read(id);
    if (focusedCompleted && value?.leaseOwner?.includes(":focused:")) finalProofSeen = true;
    return value;
  };
  let normalId: string | undefined, sessionId: string | undefined;
  try {
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "complete one focused task", to: [] });
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
      requestId: "retired-heartbeat-tools-0001", agentIdentityId: f.agent.id, rootMessageId: root.id,
    });
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, "completed");
    assert.ok(heartbeatQueued);
    const binding = (await f.store.listConversationBindings(child.id))[0];
    sessionId = binding.runtimeSessionId;
    f.setHoldChild(true);
    const followup = await f.client.postMessage(child.id, { participantId: f.owner.id, body: "normal Conversation after focused work", to: [f.agent.id] });
    normalId = `conversation:${child.id}:${f.agent.id}:${followup.id}`;
    await until(() => f.turns.has(normalId!));
    const target = f.targets.get(sessionId)!;
    const key = `${binding.id}:${binding.generation}`, scope = host.nativeScopes.get(key)!;
    assert.equal(scope.operationId, normalId);
    assert.equal(scope.leaseOwner, undefined, "the normal route is not the originating task scope");
    const invoke = (toolCallId: string) => fetch(target.origin + "/invoke", { method: "POST",
      headers: { authorization: `Bearer ${target.token}`, "content-type": "application/json" },
      body: JSON.stringify({ toolName: "channels_read_messages", toolCallId, operationId: normalId,
        arguments: { conversationId: child.id, limit: 5 } }) });
    const before = await invoke("normal-before-retired-heartbeat");
    assert.equal(before.status, 200);
    await before.json();
    rejectHeartbeat(new Error("retired heartbeat fixture failure"));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(host.nativeScopes.get(key), scope, "retired failure must not delete the new scope");
    const after = await invoke("normal-after-retired-heartbeat");
    assert.equal(after.status, 200, "normal native capability must remain registered and authorized");
    await after.json();
    assert.equal(f.starts.length, 1, "no replacement session was needed");
    assert.equal([...f.turns.keys()].filter(id => id.startsWith("focused-task:")).length, 1);
  } finally {
    rejectHeartbeat(new Error("fixture cleanup"));
    if (normalId && f.turns.has(normalId)) f.turns.get(normalId)!.status = "interrupted";
    if (sessionId) f.sessions.get(sessionId)!.status = "idle";
    await f.close();
  }
});

test("focused cleanup atomically refuses a lease takeover immediately before pause", async () => {
  const f = await fixture();
  const pause = f.store.pauseBinding.bind(f.store);
  let winner: Awaited<ReturnType<typeof f.store.getBinding>>, calls = 0;
  f.runtime.startTurn = async () => { calls++; throw new Error("Local fixture dispatch failure"); };
  f.store.pauseBinding = async (...args) => {
    const before = (await f.store.getBinding(args[0]))!;
    await f.store.releaseBindingLease(before.id, before.generation, before.leaseOwner!);
    const now = new Date();
    winner = await f.store.acquireBindingLease(before.id, "cleanup-winner", now.toISOString(),
      new Date(now.getTime() + 60_000).toISOString(), { generation: before.generation, state: before.state });
    assert.ok(winner);
    return pause(...args);
  };
  try {
    const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "one failed input", to: [] });
    const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
      requestId: "atomic-focused-cleanup-0001", agentIdentityId: f.agent.id, rootMessageId: root.id,
    });
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    const after = (await f.store.getBinding(winner!.id))!;
    assert.equal(after.state, "connected");
    assert.equal(after.generation, winner!.generation);
    assert.equal(after.leaseOwner, winner!.leaseOwner);
    assert.equal(after.leaseExpiresAt, winner!.leaseExpiresAt);
    assert.equal(await f.store.getCursor(child.id, f.agent.id), 0);
    assert.equal(calls, 1);
    assert.equal(f.starts.length, 1);
  } finally { await f.close(); }
});

for (const loss of ["owner-before-dispatch", "generation-during-dispatch", "renewal-refused"] as const) {
  test(`focused startup respects lease revocation without repeat dispatch: ${loss}`, async () => {
    const f = await fixture({ leaseMs: 300 });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered = false, calls = 0, renewalRefused = false, revocationSeen = false;
    const stops: string[] = [];
    const stop = f.runtime.forceStopManaged!.bind(f.runtime);
    f.runtime.forceStopManaged = async (...args) => { stops.push(args[0]); return stop(...args); };
    const dispatch = f.runtime.startTurn!.bind(f.runtime);
    f.runtime.startTurn = async (...args) => {
      calls++;
      const turn = await dispatch(...args);
      entered = true;
      await gate;
      return turn;
    };
    if (loss === "owner-before-dispatch") {
      const configure = f.runtime.configureHostTools!.bind(f.runtime);
      f.runtime.configureHostTools = async (...args) => { await configure(...args); entered = true; await gate; };
    }
    try {
      const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "one revocable input", to: [] });
      const child = await f.host.createConversationTask(f.parent.id, f.owner.id, {
        requestId: `revoked-focused-${loss}-0001`, agentIdentityId: f.agent.id, rootMessageId: root.id,
      });
      await until(() => entered);
      const before = (await f.store.listConversationBindings(child.id))[0];
      const read = f.store.getBinding.bind(f.store), renew = f.store.renewBindingLease.bind(f.store);
      let winner: typeof before | undefined;
      if (loss === "renewal-refused") {
        f.store.renewBindingLease = async (...args) => {
          if (args[0] === before.id) { renewalRefused = true; return false; }
          return renew(...args);
        };
        await until(() => renewalRefused);
        f.store.renewBindingLease = renew; // A transient refusal must still fence this execution permanently.
      } else {
        let candidate = before;
        if (loss === "generation-during-dispatch") {
          f.sessions.set("replacement-session", { ownerId: before.runtimeOwnerId!, status: "idle", messages: [] });
          candidate = (await f.store.replaceBindingSession(before.id, before.generation, before.runtimeAdapter,
            "replacement-session", new Date().toISOString(), before.runtimeOwnerId))!;
        } else await f.store.releaseBindingLease(before.id, before.generation, before.leaseOwner!);
        const now = new Date();
        const leased = await f.store.acquireBindingLease(candidate.id, "other-focused-host", now.toISOString(),
          new Date(now.getTime() + 60_000).toISOString(), { generation: candidate.generation, state: candidate.state });
        assert.ok(leased);
        winner = leased.state === "replacing"
          ? (await f.store.updateBindingState(leased.id, leased.generation, "other-focused-host", "connected", now.toISOString(), now.toISOString(), "replacing"))!
          : leased;
        f.store.getBinding = async id => {
          const value = await read(id);
          if (id === before.id && value?.leaseOwner === "other-focused-host") revocationSeen = true;
          return value;
        };
        await until(() => revocationSeen);
      }
      await new Promise(resolve => setTimeout(resolve, 10));
      release();
      await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
      assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, "blocked");
      assert.equal(calls, loss === "owner-before-dispatch" ? 0 : 1);
      assert.equal(f.starts.length, 1, "lease loss never starts a replacement");
      assert.deepEqual(stops, [before.runtimeSessionId], "cleanup targets only the original Runtime session");
      assert.ok(!(await f.client.listMessages(child.id)).some(message => message.body === resultBody));
      if (winner) {
        const after = (await read(before.id))!;
        assert.equal(after.generation, winner.generation);
        assert.equal(after.runtimeSessionId, winner.runtimeSessionId);
        assert.equal(after.leaseOwner, winner.leaseOwner, "loser must not release the winner's lease");
        assert.equal(after.leaseExpiresAt, winner.leaseExpiresAt, "loser must not renew the winner's lease");
        assert.equal(after.state, "connected", "loser must not pause the winner's binding");
      }
      if (loss === "generation-during-dispatch") assert.equal(f.sessions.get("replacement-session")!.status, "idle");
    } finally { release(); await f.close(); }
  });
}

test("an untitled native run returns bounded text while retaining the full normal result message", {timeout:15000}, async () => {
  const output = "x".repeat(65536);
  const f = await fixture({ untitled: true, output });
  try {
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");
    await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    const root = await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Review this request",to:[f.agent.id]});
    await until(() => f.parentResults.length === 1);
    const child = (await f.client.listThreads(f.parent.id)).find(thread => thread.thread.task)!;
    assert.equal(child.name, `Thread #${root.sequence}`);
    assert.equal(child.thread.task?.inputMessageId,root.id);
    const receipt = f.parentResults[0] as { state: string; body: string; bodyTruncated: boolean; resultMessageId: string };
    assert.equal(receipt.state,"completed"); assert.equal(receipt.bodyTruncated,true);
    assert.ok(Buffer.byteLength(JSON.stringify(receipt)) < 65536);
    const messages = await f.client.listMessages(child.id);
    assert.equal(messages.length,1); assert.equal(messages[0].id,receipt.resultMessageId); assert.equal(messages[0].body,output);
    // Refresh the metadata because the creation response predates completion.
    const task = (await f.client.getConversation(child.id)).thread!.task!;
    assert.ok(Buffer.byteLength((await f.client.listMessages(f.parent.id)).find(message => message.id === task.reportMessageId)!.body) <= 65536);
  } finally { await f.close(); }
});

test("delegated instructions reuse the starting message, image attachment and artifact link", {timeout:15000}, async () => {
  const f = await fixture();
  try {
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
    const attachment = await f.client.uploadAttachment(f.parent.id,{filename:"evidence.png",mimeType:"image/png",bytes,actorIdentityId:f.owner.id});
    const root = await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Review the attached image and [artifact](https://example.com/evidence)",attachmentIds:[attachment.id],to:[]});
    f.runtime.inputCapabilities = async () => ({version:1,images:true});
    const dispatch = f.runtime.startTurn!.bind(f.runtime);
    let observed: Parameters<NonNullable<typeof f.runtime.startTurn>> | undefined;
    f.runtime.startTurn = async (...args) => { observed = args; return dispatch(...args); };
    const child = await f.host.createConversationTask(f.parent.id,f.owner.id,{requestId:"message-image-task-0001",agentIdentityId:f.agent.id,rootMessageId:root.id});
    await until(async () => Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    assert.equal(child.thread.task?.inputMessageId,root.id);
    assert.match(observed![2],/https:\/\/example.com\/evidence/);
    assert.deepEqual(observed![3],[{type:"image",mimeType:"image/png",data:bytes.toString("base64")}]);
    assert.deepEqual(child.thread.context.find(message => message.id === root.id)?.attachments,root.attachments);
    assert.equal((await f.client.listMessages(child.id)).length,1,"instructions are not copied into a seed message");
  } finally { await f.close(); }
});

for (const foreign of [false,true]) test(`native delegation ${foreign ? "rejects a foreign" : "can select an existing"} starting message`, {timeout:15000}, async () => {
  const f = await fixture();
  try {
    const target = foreign ? await f.client.createConversation({workspaceId:f.parent.workspaceId,participantIds:[f.owner.id,f.agent.id]}) : f.parent;
    const root = await f.client.postMessage(target.id,{participantId:f.owner.id,body:"Selected message contains the bounded request and [artifact](https://example.com/selected)",to:[]});
    f.setRootMessageId(root.id);
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");
    await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Delegate using the selected earlier message",to:[f.agent.id]});
    await until(() => f.parentResults.length === 1);
    const threads = await f.client.listThreads(f.parent.id);
    if (foreign) {
      assert.equal(threads.length,0); assert.equal(f.starts.length,1,"no worker is started for a foreign root");
      assert.equal((f.parentResults[0] as {error:string}).error,"native_task_unavailable");
    } else {
      assert.equal(threads[0].thread.rootMessageId,root.id);
      assert.match([...f.turns.values()].find(turn => turn.id.startsWith("focused-task:"))!.input,/Selected message contains the bounded request/);
      assert.equal(threads[0].thread.task?.state,"completed");
    }
  } finally { await f.close(); }
});

test("policy revocation while child runs retains an unreported result and does not continue main",{timeout:15000},async()=>{
  const f=await fixture();f.setHoldChild(true);
  try {
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Run task",to:[f.agent.id]});
    await until(()=>[...f.turns.keys()].some(id=>id.startsWith("focused-task:")));
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"approval_required");
    const childTurn=[...f.turns.values()].find(turn=>turn.id.startsWith("focused-task:"))!,observations=f.childReads();
    await until(()=>f.childReads()>observations);
    assert.equal(childTurn.status,"running","revocation does not cancel already admitted work during observation");
    assert.equal((await f.client.listThreads(f.parent.id))[0].thread.task?.resultMessageId,undefined);
    // Complete the admitted worker explicitly; full policy checks still fence reporting/continuation.
    childTurn.status="completed";childTurn.response={role:"assistant",content:resultBody};f.sessions.get("session-2")!.status="idle";
    await until(async()=>Boolean((await f.client.listThreads(f.parent.id))[0]?.thread.task?.resultMessageId));
    const child=(await f.client.listThreads(f.parent.id))[0],task=child.thread.task!;
    assert.equal(task.state,"completed");assert.equal(task.reportMessageId,undefined);
    assert.equal((await f.client.listMessages(child.id))[0]?.body,resultBody);
    assert.equal(f.starts.length,2);assert.equal(f.sessions.get("session-2")?.status,"idle");
    await until(()=>f.parentResults.length===1);
    assert.equal((await f.client.listMessages(f.parent.id)).some(m=>m.body.includes("View thread")||m.body==="Main continued after child result"),false);
  } finally {await f.close();}
});

test("native call schema rejects model-selected parent, actor or operation authority",()=>{
  const value={toolName:"channels_delegate_task",toolCallId:"call",operationId:"trusted",arguments:{requestId:"native-request-0001",title}};
  assert.equal(nativeTaskCall(value).title,title);
  assert.equal(nativeTaskCall({...value, arguments:{requestId:"native-request-0001"}}).title,undefined);
  for(const fields of [{parentId:"forged"},{actorIdentityId:"owner"},{operationId:"forged"},{objective:"duplicate instructions"},{constraints:[]},{artifacts:[]}]) assert.throws(()=>nativeTaskCall({...value,arguments:{...value.arguments,...fields}}));
});

test("retry at the same native turn boundary returns the durable child result without new execution or report",{timeout:15000},async()=>{
  const f=await fixture();f.setHoldParent(true);
  try{
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Run task",to:[f.agent.id]});
    await until(()=>f.parentResults.length===1);
    const parentTurn=[...f.turns.values()].find(turn=>turn.id.startsWith(`conversation:${f.parent.id}:`))!;
    const target=f.targets.get("session-1")!;
    const response=await fetch(target.origin+"/invoke",{method:"POST",headers:{authorization:`Bearer ${target.token}`,"content-type":"application/json"},
      body:JSON.stringify({toolName:"channels_delegate_task",toolCallId:"retry-call",operationId:parentTurn.id,arguments:{requestId:"native-request-0001",title}})});
    assert.equal(response.status,200);const replay=await response.json() as {threadId:string;reportMessageId:string;body:string};
    assert.equal(replay.body,resultBody);assert.equal(f.starts.length,2);
    assert.equal([...f.turns.keys()].filter(key=>key.startsWith("focused-task:")).length,1);
    assert.equal((await f.client.listMessages(f.parent.id)).filter(message=>message.body.includes("View thread")).length,1);
    parentTurn.response={role:"assistant",content:"Main continued after child result"};parentTurn.status="completed";f.sessions.get("session-1")!.status="idle";
    await until(async()=>(await f.client.listMessages(f.parent.id)).some(message=>message.body==="Main continued after child result"));
  }finally{await f.close();}
});

test("stopping main during indefinite child work stops the child and retains its result without resuming main",{timeout:15000},async()=>{
  const f=await fixture();f.setHoldChild(true);
  try{
    await f.store.putWorkspaceConfig({...(await f.store.getWorkspaceConfig(f.parent.workspaceId))!,turnTimeoutMs:0});
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Run task",to:[f.agent.id]});
    await until(()=>[...f.turns.keys()].some(key=>key.startsWith("focused-task:")));
    await f.host.stopConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await until(async()=>Boolean((await f.client.listThreads(f.parent.id))[0]?.thread.task?.resultMessageId));
    assert.equal((await f.store.listConversationBindings(f.parent.id))[0].state,"paused");
    assert.equal(f.starts.length,2);assert.equal(f.sessions.get("session-2")?.status,"offline");
    assert.equal((await f.client.listThreads(f.parent.id))[0].thread.task?.reportMessageId,undefined);
    assert.equal((await f.client.listMessages(f.parent.id)).some(message=>message.body==="Main continued after child result"),false);
  }finally{await f.close();}
});

test("native callback transport rejects forged credentials, hosts, origins and extra model authority before effects",async()=>{
  const tools=await createNativeThreadTools();let effects=0;
  const target=tools.register("owned-binding",async()=>{effects++;return {ok:true};});
  const input={toolName:"channels_delegate_task",toolCallId:"native-call",operationId:"trusted-operation",arguments:{requestId:"native-request-0001",title}};
  const headers={authorization:`Bearer ${target.token}`,"content-type":"application/json"};
  const invoke=(extra:Record<string,string>,body:unknown=input)=>new Promise<{status:number;body:unknown}>((resolve,reject)=>{
    const request=httpRequest(target.origin+"/invoke",{method:"POST",agent:false,headers:{...headers,...extra}},response=>{
      const chunks:Buffer[]=[];response.on("data",chunk=>chunks.push(chunk));response.once("error",reject);
      response.once("end",()=>{try{resolve({status:response.statusCode!,body:JSON.parse(Buffer.concat(chunks).toString())});}catch(error){reject(error);}});
    });request.once("error",reject);request.setTimeout(3000,()=>request.destroy(new Error("HTTP test timed out")));request.end(JSON.stringify(body));
  });
  try{
    const rejectedHeaders:Record<string,string>[]=[{authorization:"Bearer forged"},{host:"attacker.example"},{origin:"https://attacker.example"}];
    for(const extra of rejectedHeaders){
      const response=await invoke(extra);assert.equal(response.status,401);
    }
    const forged=await invoke({}, {...input,arguments:{...input.arguments,actorIdentityId:"owner"}});assert.equal(forged.status,503);
    assert.equal(effects,0);
    const accepted=await invoke({});assert.equal(accepted.status,200);assert.deepEqual(accepted.body,{ok:true});assert.equal(effects,1);
    tools.revoke("owned-binding");const revoked=await invoke({});assert.equal(revoked.status,401);assert.equal(effects,1);
  }finally{await tools.close();}
});

for (const indefinite of [false,true]) test(`focused review can complete ${indefinite?"after 120 minutes with an indefinite workspace limit":"after the former three-and-a-half-minute cutoff"}`,{timeout:15000},async t=>{
  let elapsed = 0;
  const wallStarted = Date.now();
  t.mock.method(Date,"now",()=>wallStarted+elapsed);
  t.mock.method(performance,"now",()=>elapsed);
  const f=await fixture();f.setHoldChild(true);
  let observations=0;
  const observe=f.runtime.turn!.bind(f.runtime);
  f.runtime.turn=async(sessionId,turnId)=>{
    const turn=await observe(sessionId,turnId);
    if(turn?.status==="running") observations++;
    return turn;
  };
  try{
    if(indefinite) await f.store.putWorkspaceConfig({...(await f.store.getWorkspaceConfig(f.parent.workspaceId))!,turnTimeoutMs:0});
    const root=await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Run the selected check",to:[]});
    const child=await f.host.createConversationTask(f.parent.id,f.owner.id,
      {requestId:"long-review-request-0001",agentIdentityId:f.agent.id,rootMessageId:root.id});
    await until(()=>observations>0);
    const before=observations;
    elapsed=(indefinite?180:4)*60_000;
    await until(async()=>observations>before||Boolean((await f.client.getConversation(child.id)).thread?.task?.resultMessageId));
    assert.equal((await f.client.getConversation(child.id)).thread?.task?.resultMessageId,undefined);
    const turn=[...f.turns.values()][0];
    turn.response={role:"assistant",content:resultBody};turn.status="completed";
    f.sessions.get("session-1")!.status="idle";
    await until(async()=>Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
    const task=(await f.client.getConversation(child.id)).thread!.task!;
    assert.equal(task.state,"completed");assert.equal((await f.client.listMessages(child.id)).find(message => message.id === task.resultMessageId)?.body,resultBody);
    assert.ok(task.reportMessageId);assert.equal(f.starts.length,1);
  }finally{await f.close();}
});

for(const configuredMinutes of [undefined,30,120]) {
  test(`focused task pins ${configuredMinutes??"default 60"}-minute workspace limit and stops at expiry`,{timeout:15000},async t=>{
    let elapsed=0;
    const wallStarted=Date.now();
    t.mock.method(Date,"now",()=>wallStarted+elapsed);
    t.mock.method(performance,"now",()=>elapsed);
    const f=await fixture();f.setHoldChild(true);
    let observations=0;
    const observe=f.runtime.turn!.bind(f.runtime);
    f.runtime.turn=async(sessionId,turnId)=>{
      const turn=await observe(sessionId,turnId);
      if(turn?.status==="running") observations++;
      return turn;
    };
    try{
      const workspace=(await f.store.getWorkspaceConfig(f.parent.workspaceId))!;
      if(configuredMinutes!==undefined) await f.store.putWorkspaceConfig({...workspace,turnTimeoutMs:configuredMinutes*60_000});
      const root=await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Run the selected check",to:[]});
      const child=await f.host.createConversationTask(f.parent.id,f.owner.id,
        {requestId:`workspace-limit-${configuredMinutes??"default"}-request`,agentIdentityId:f.agent.id,rootMessageId:root.id});
      await until(()=>observations>0);
      // Later policy edits apply to future turns, not to the already admitted execution.
      await f.store.putWorkspaceConfig({...workspace,turnTimeoutMs:(configuredMinutes===30?120:30)*60_000});
      const before=observations;
      elapsed=(configuredMinutes??60)*60_000-1;
      await until(async()=>observations>before||Boolean((await f.client.getConversation(child.id)).thread?.task?.resultMessageId));
      assert.equal((await f.client.getConversation(child.id)).thread?.task?.resultMessageId,undefined,"task remains running until its pinned deadline");
      elapsed++;
      await until(async()=>Boolean((await f.client.getConversation(child.id)).thread?.task?.reportMessageId));
      const task=(await f.client.getConversation(child.id)).thread!.task!;
      assert.equal(task.state,"blocked");assert.equal(task.state,"blocked");
      assert.ok(task.reportMessageId);
      assert.equal(f.sessions.get("session-1")?.status,"offline","timeout confirms worker cleanup");
      assert.equal((await f.store.listConversationBindings(child.id))[0].state,"paused");
      assert.equal(f.starts.length,1,"deadline never launches a replacement");
    }finally{await f.close();}
  });
}

test("an adapter with a mandatory native call limit starts normally without the unbounded delegation tool", async () => {
  const f = await fixture();
  Object.defineProperty(f.runtime, "hostToolCapabilities", { value: { unboundedWait: false } });
  try {
    await f.client.setAgentTaskPolicy(f.parent.id, f.owner.id, "allowed");
    await f.host.startConversationAgent(f.parent.id, f.agent.id, f.owner.id);
    assert.equal(f.starts.length, 1);
    assert.equal(f.starts[0].hostTools?.length, 8); assert.ok(f.starts[0].hostTools?.every(tool=>tool.name !== "channels_delegate_task"));
    const binding = (await f.store.listConversationBindings(f.parent.id))[0];
    assert.equal(f.targets.has(binding.runtimeSessionId), false);
  } finally { await f.close(); }
});

test("a harness with a documented native maximum receives the tool and callback authority", async () => {
  const f = await fixture();
  Object.defineProperty(f.runtime, "hostToolCapabilities", { value: { unboundedWait: false, maxCallMs: 2_147_483_647 } });
  try {
    await f.client.setAgentTaskPolicy(f.parent.id, f.owner.id, "allowed");
    await f.host.startConversationAgent(f.parent.id, f.agent.id, f.owner.id);
    assert.match(f.starts[0].hostTools![0].description, /24\.9 days/);
    await f.client.postMessage(f.parent.id, { participantId: f.owner.id, body: "Delegate a check", to: [f.agent.id] });
    await until(async () => (await f.client.listMessages(f.parent.id)).some(message => message.body === "Main continued after child result"));
    assert.equal((await f.client.listThreads(f.parent.id)).filter(thread => thread.thread.task).length, 1);
    assert.equal(f.starts[1].hostTools?.length, 8);
  } finally { await f.close(); }
});

for (const revoked of [false,true]) test(`shared execution native child ${revoked ? "denies disabled final admission" : "runs default configured profile"}`, {timeout:15000}, async () => {
  let release!: () => void, entered = false;
  const promise = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture({sharedExecution:true,...(revoked ? {childLookup:{entered(){entered=true;},promise}} : {})});
  try {
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");
    await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Perform a delegated shared check",to:[f.agent.id]});
    if (revoked) {
      await until(()=>entered);
      const entry = (await f.executionPolicy!.catalog(f.parent.workspaceId,f.owner.id))[0]!;
      await f.executionPolicy!.changeAvailability({workspaceId:f.parent.workspaceId,configId:entry.configId,actorIdentityId:f.owner.id,
        expectedRevision:entry.revision,enabled:false});
      release();
      await until(async()=> (await f.client.listThreads(f.parent.id)).some(thread=>thread.thread.task?.state==="blocked"));
      assert.equal([...f.turns.keys()].filter(id=>id.startsWith("focused-task:")).length,0);
    } else {
      await until(()=>f.parentResults.length===1);
      assert.equal((f.parentResults[0] as {state:string}).state,"completed");
      assert.equal([...f.turns.keys()].filter(id=>id.startsWith("focused-task:")).length,1);
    }
    assert.equal(f.starts.length,2);
  } finally {release();await f.close();}
});

test("workspace native child progress uses ownership fencing without repeated full policy reads",{timeout:15000},async()=>{
  const f=await fixture({sharedExecution:true});f.setHoldChild(true);
  let checks=0;const original=f.executionPolicy!.authorizeBinding.bind(f.executionPolicy!);
  f.executionPolicy!.authorizeBinding=async(...args)=>{checks++;await original(...args);};
  try{
    await f.client.setAgentTaskPolicy(f.parent.id,f.owner.id,"allowed");await f.host.startConversationAgent(f.parent.id,f.agent.id,f.owner.id);
    await f.client.postMessage(f.parent.id,{participantId:f.owner.id,body:"Observe child progress",to:[f.agent.id]});
    await until(()=>f.childReads()>=2);const before=f.childReads(),admissions=checks;
    await until(()=>f.childReads()>=before+3);assert.equal(checks,admissions,"progress observations do not repeat full membership/config/root admission");
    const entry=(await f.executionPolicy!.catalog(f.parent.workspaceId,f.owner.id))[0]!;
    await f.executionPolicy!.changeAvailability({workspaceId:f.parent.workspaceId,configId:entry.configId,actorIdentityId:f.owner.id,expectedRevision:entry.revision,enabled:false});
    const childTurn=[...f.turns.values()].find(turn=>turn.id.startsWith("focused-task:"))!;
    childTurn.status="completed";childTurn.response={role:"assistant",content:resultBody};f.sessions.get("session-2")!.status="idle";
    await until(async()=>Boolean((await f.client.listThreads(f.parent.id))[0]?.thread.task?.resultMessageId));
    const child=(await f.client.listThreads(f.parent.id))[0]!;
    assert.equal(child.thread.task?.state,"completed");assert.equal((await f.client.listMessages(child.id))[0]?.body,resultBody,"accepted child result remains available");
    assert.equal(child.thread.task?.reportMessageId,undefined);await until(()=>f.parentResults.length===1);
    assert.equal((await f.client.listMessages(f.parent.id)).some(message=>message.body==="Main continued after child result"),false);
    await f.host.stopConversationAgent(f.parent.id,f.agent.id,f.owner.id);
  }finally{await f.close();}
});
