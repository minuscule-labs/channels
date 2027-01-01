import {DrizzleLibSqlRelayStorage,localRelayLibSqlUrl} from "@minu/channels-relay-storage-drizzle";
import {createSharedExecutionPolicy} from "../src/shared-execution.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationClient, ConversationService, createConversationHttpServer } from "@minu/channels-core";
import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { InMemoryRelayBindingStore, type RuntimePortTurn } from "@minu/channels-relay";
import { LocalAgentHost, type LocalManagedRuntimePort, type ManagedRuntimeStartConfig } from "../src/agent-host.ts";
import { NATIVE_CONVERSATION_TOOLS, nativeHostCall, nativeConversationInput } from "../src/native-conversation-tools.ts";
import { NativeTerminalTools } from "../src/native-terminal-tools.ts";
import { TerminalSessions } from "../src/terminal-sessions.ts";
import { createLocalProductApp } from "../src/local.ts";
import { LocalAgentSessionInspections } from "../src/agent-session-inspection.ts";

async function until(check: () => boolean | Promise<boolean>) {
  const end = Date.now() + 7000;
  while (!await check()) { assert.ok(Date.now() < end, "native condition timed out"); await new Promise(resolve => setTimeout(resolve, 10)); }
}
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
function scriptedRuntime() {
  const now = new Date().toISOString();
  const starts: ManagedRuntimeStartConfig[] = [];
  const sessions = new Map<string, { ownerId: string; status: "idle" | "working" | "offline" }>();
  const turns = new Map<string, { sessionId: string; turn: RuntimePortTurn }>();
  const targets = new Map<string, { origin: string; token: string }>();
  const runtime: LocalManagedRuntimePort = {
    async startManaged(input, ownerId) { starts.push(input); const id = `session-${starts.length}`; sessions.set(id, { ownerId, status: "idle" }); return { id, ownerId }; },
    async start(input) { return this.startManaged!(input, "legacy"); },
    async status(id) { return sessions.get(id)?.status ?? "offline"; },
    async messages() { return []; }, async send() { throw new Error("use turns"); },
    async connectManaged(id, ownerId) { assert.equal(sessions.get(id)?.ownerId, ownerId); return { id, ownerId }; },
    async getManagedSession(id, ownerId) { return sessions.get(id)?.ownerId === ownerId ? { id, ownerId, state: "active" } : undefined; },
    async resume(id, ownerId) { return { id, ownerId }; },
    async configureHostTools(id, ownerId, target) { assert.equal(sessions.get(id)?.ownerId, ownerId); if (target) targets.set(id, target); else targets.delete(id); },
    async forceStopManaged(id) { sessions.get(id)!.status = "offline"; for (const value of turns.values()) if (value.sessionId === id && value.turn.status === "running") value.turn.status = "interrupted"; },
    async suspend(id) { sessions.get(id)!.status = "offline"; },
    async interrupt(id) { sessions.get(id)!.status = "idle"; for (const value of turns.values()) if (value.sessionId === id && value.turn.status === "running") value.turn.status = "interrupted"; },
    async turn(_id, operationId) { return turns.get(operationId)?.turn; },
    async startTurn(sessionId, operationId, input) {
      const turn: RuntimePortTurn = { id: operationId, input, status: "running", createdAt: now, updatedAt: now };
      turns.set(operationId, { sessionId, turn }); sessions.get(sessionId)!.status = "working"; return turn;
    },
  };
  async function invoke(sessionId: string, operationId: string, toolName: string, args: Record<string, unknown>, callId = "native-read") {
    const target = targets.get(sessionId)!;
    const response = await fetch(target.origin + "/invoke", { method: "POST", headers: { authorization: `Bearer ${target.token}`, "content-type": "application/json" },
      body: JSON.stringify({ toolName, operationId, toolCallId: callId, arguments: args }) });
    return { status: response.status, body: await response.json() as any };
  }
  return { starts, sessions, turns, targets, runtime, invoke };
}

async function fixture(options:{terminals?:boolean;shared?:boolean;nativePort?:"same"|"missing"|"foreign"}={}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "native-context-")));
  const server = await createConversationHttpServer({ port: 0 });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const store = new InMemoryRelayBindingStore();
  const owner = await client.createIdentity({ type: "human" });
  const agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "native-context", name: "Native context" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
  const parent = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id], name: "Caller" });
  const other = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id], name: "AT-1654 prior discussion" });
  const denied = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id], name: "DENIED_NAME_SENTINEL" });
  const answer = await client.postMessage(other.id, { participantId: owner.id, to: [], body: "AT-1654 ACTUAL_HISTORY_ANSWER" });
  await client.postMessage(denied.id, { participantId: owner.id, to: [], body: "AT-1654 DENIED_BODY_SENTINEL" });
  const now = new Date().toISOString();
  await store.putWorkspaceConfig({ workspaceId: workspace.id, rootUri: directory, createdAt: now, updatedAt: now });
  const config = { id: "native-config", workspaceId: workspace.id, agentIdentityId: agent.id, runtimeAdapter: "fake", status: "active" as const, createdAt: now, updatedAt: now };
  await store.putAgentConfig(config);
  const errors: Error[] = [];
  const { starts, sessions, turns, targets, runtime, invoke } = scriptedRuntime();
  const privateStore=options.shared?await DrizzleLibSqlRelayStorage.open({url:localRelayLibSqlUrl(join(directory,"private.db"))}):undefined;
  const grants=privateStore?.sharedExecution;
  const policy=options.shared?await createSharedExecutionPolicy({client,bindingStore:store,store:grants!,resources:server.service.storage,
    profiles:[{workspace:(await store.getWorkspaceConfig(workspace.id))!,agent:config,cwd:directory,label:"Builder"}]}):undefined;
  const native=options.nativePort==="foreign"?new ConversationService():options.nativePort==="missing"?undefined:server.service;
  const sessionsForTools = new TerminalSessions();
  const terminalTools = new NativeTerminalTools(sessionsForTools, async () => ({ workspaceId: workspace.id, conversationId: parent.id, cwd: directory }));
  const terminalScope = { identityId: owner.id, workspaceId: workspace.id, conversationId: parent.id };
  const nativeTerminals = options.terminals ? {
    humanId: owner.id, tools: terminalTools,
    async isInteractiveRequest(_conversation: string, _human: string, ids: readonly string[]) { return ids.length === 1; },
    async resolveScope() { return { ...terminalScope, executionAllowed: true }; },
  } : undefined;
  const host = new LocalAgentHost({ client, store, nativeTerminals, runtimes: { fake: runtime }, executionPolicy:policy,nativeConversationService:native,onError: error => errors.push(error) });
  async function begin(conversationId = parent.id) {
    await host.startConversationAgent(conversationId, agent.id, owner.id);
    await client.postMessage(conversationId, { participantId: owner.id, to: [agent.id], body: "Find the prior AT-1654 discussion" });
    await until(() => [...turns.values()].some(value => value.turn.id.startsWith(`conversation:${conversationId}:`)));
    return [...turns.values()].find(value => value.turn.id.startsWith(`conversation:${conversationId}:`))!;
  }
  return { terminalTools, terminalScope, nativeTerminals, directory, client, store, grants, server, owner, agent, workspace, parent, other, denied, answer, config, runtime, host, starts, sessions, turns, targets, errors, invoke, begin,
    complete(id: string, body = "Native context complete") { const value = turns.get(id)!; value.turn.status = "completed"; value.turn.response = { role: "assistant", content: body }; sessions.get(value.sessionId)!.status = "idle"; },
    async close() { for (const value of turns.values()) { if (value.turn.status === "running") value.turn.status = "interrupted"; } await host.close(); await sessionsForTools.close(); await server.close(); await privateStore?.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

test("saved local human conversation can approve a native terminal in the product daemon", { timeout: 15000 }, async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "terminal-product-")));
  const { runtime, turns, invoke } = scriptedRuntime();
  const origin = "http://127.0.0.1:5199";
  const app = await createLocalProductApp({ dataDirectory: join(directory, "data"), workspaceRoot: directory,
    conversationsPort: 0, controlPort: 0, runtimeAdapter: "pi", runtime, webUrl: origin + "/" });
  t.after(async () => {
    for (const { turn } of turns.values()) turn.status = "interrupted";
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  const agent = (await client.listIdentities()).find(i => i.type === "agent")!.id;
  const conversation = app.conversationId!;
  const launch = await fetch(app.issueBrowserLaunchUrl(), { redirect: "manual" });
  const cookie = launch.headers.get("set-cookie")!.split(";", 1)[0]!;
  const request = (path: string, body?: object) => fetch(app.controlEndpoint + "/local/conversations/" + conversation + path, {
    method: body ? "POST" : "GET", headers: { cookie, origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const started = await request(`/agents/${agent}/start`, {});
  assert.equal(started.status, 201, await started.text());
  await client.postMessage(conversation, { participantId: app.humanIdentityId!, to: [agent], body: "Open a shared terminal" });
  await until(() => turns.size === 1);
  const [{ sessionId, turn }] = [...turns.values()];
  const pending = invoke(sessionId, turn.id, "channels_terminal", { action: "open" });
  const shares = async () => (await (await request("/terminals/sharing")).json()).shares;
  await until(async () => (await shares()).length === 1);
  const [share] = await shares();
  assert.equal(share.sessionId, undefined);
  const approved = await request("/terminals/sharing", { id: share.id, decision: "approve" });
  assert.equal(approved.status, 200);
  assert.deepEqual((await pending).body, { opened: true });
  const [session] = (await (await request("/terminals")).json()).sessions;
  assert.equal((await shares())[0].sessionId, session.id);
  assert.equal(session.state, "running");
});

test("local terminal callback checks the trigger source and waits for private human approval", async t => {
  const f = await fixture({ terminals: true }); t.after(() => f.close());
  const current = await f.begin();
  const declarations = f.starts[0].hostTools!;
  assert.equal(declarations.length, 10);
  assert.ok(Buffer.byteLength(JSON.stringify(declarations)) <= 16384);
  const tool = declarations.find(d => d.name === "channels_terminal")!;
  assert.equal(tool.replayPolicy, "revalidate");
  assert.doesNotMatch(JSON.stringify(tool.inputSchema), /conversationId|agentId|sessionId|token|cwd/);
  const call = () => f.invoke(current.sessionId, current.turn.id, tool.name, { action: "open" });
  const interactive = f.nativeTerminals!.isInteractiveRequest;
  f.nativeTerminals!.isInteractiveRequest = async () => false;
  assert.equal((await call()).status, 503);
  assert.deepEqual(f.terminalTools.list(f.terminalScope), []);
  f.nativeTerminals!.isInteractiveRequest = interactive;
  const pending = call();
  await until(() => f.terminalTools.list(f.terminalScope).length === 1);
  const request = f.terminalTools.list(f.terminalScope)[0];
  assert.equal(request.agentName, "@agent");
  assert.equal(request.sessionId, undefined);
  f.terminalTools.decide(f.terminalScope, request.id, "deny", () => true);
  assert.match((await pending).body.error, /declined/);
  f.complete(current.turn.id);
});

test("a background routine cannot use an approved terminal in the same agent session", { timeout: 15000 }, async t => {
  const f = await fixture({ terminals: true }); t.after(() => f.close());
  const human = await f.begin();
  const opening = f.invoke(human.sessionId, human.turn.id, "channels_terminal", { action: "open" });
  await until(() => f.terminalTools.list(f.terminalScope).length === 1);
  const request = f.terminalTools.list(f.terminalScope)[0];
  f.terminalTools.decide(f.terminalScope, request.id, "approve", () => true);
  assert.deepEqual((await opening).body, { opened: true });
  const [share] = f.terminalTools.list(f.terminalScope);
  assert.ok(share.sessionId);
  f.complete(human.turn.id);
  // The visible turn clears before Relay finishes catch-up and frees the private turn slot.
  await f.host["runners"].get(f.parent.id)!.relay.waitForIdle();

  const dispatch = t.mock.method(f.terminalTools, "invoke");
  const result = f.host.checkRoutine({
    id: "check", requestId: "scheduled", workspaceId: f.workspace.id, conversationId: f.parent.id,
    ownerIdentityId: f.owner.id, agentIdentityId: f.agent.id, kind: "prompt", mode: "background",
    instructions: "Check for updates", name: "Check", revision: 1, paused: false, rrule: "", tzid: "UTC",
    firstDueAtMs: 0, nextDueAtMs: 0, endsAtMs: null, delegation: null,
  }, AbortSignal.timeout(10000), async () => {}, true);
  await Promise.race([until(() => f.turns.size === 2), result]);
  const routine = [...f.turns.values()][1];
  assert.equal(routine.sessionId, human.sessionId);
  const allowed = await f.invoke(routine.sessionId, routine.turn.id, "channels_read_messages", { conversationId: f.other.id });
  assert.equal(allowed.body.messages[0].body, f.answer.body);
  for (const action of ["open", "read", "claim", "release", "send"]) {
    const args = action === "send" ? { action, data: "echo unexpected\n", requestId: "unexpected" } : { action };
    const denied = await f.invoke(routine.sessionId, routine.turn.id, "channels_terminal", args, "routine-" + action);
    assert.equal(denied.status, 503, action);
    assert.equal(denied.body.error, "terminal_unavailable");
  }
  assert.equal(dispatch.mock.callCount(), 0);
  assert.deepEqual(f.terminalTools.list(f.terminalScope), [share]);
  f.complete(routine.turn.id, `NO_UPDATE\nEND ${routine.turn.id.split("routine-").at(-1)}`);
  assert.deepEqual(await result, { kind: "quiet" });

  await f.client.postMessage(f.parent.id, { participantId: f.owner.id, to: [f.agent.id], body: "Check the shared terminal" });
  await until(() => f.turns.size === 3);
  const followup = [...f.turns.values()][2];
  assert.equal(followup.sessionId, human.sessionId);
  const read = await f.invoke(followup.sessionId, followup.turn.id, "channels_terminal", { action: "read" });
  assert.equal(read.body.state, "running");
  assert.deepEqual(f.terminalTools.list(f.terminalScope), [share]);
  f.complete(followup.turn.id);
});

test("a saved v4 session keeps existing tools and requires explicit replacement for terminal access", async t => {
  const f = await fixture({ terminals: true }); t.after(() => f.close());
  const inspect = f.store.getSessionInspectionRecords.bind(f.store);
  f.store.getSessionInspectionRecords = async (...args) => {
    const records = await inspect(...args);
    if (records.activation) records.activation.nativeTaskToolVersion = 4;
    return records;
  };
  const current = await f.begin();
  const inspector = new LocalAgentSessionInspections({ client: f.client, store: f.store, runtimes: { fake: f.runtime }, terminalTools: true });
  const { recorded } = await inspector.read(f.parent.id, f.agent.id, f.owner.id);
  assert.equal(recorded?.nativeTools, "requires_new_session");
  assert.equal(recorded?.delegation, "current");
  const read = await f.invoke(current.sessionId, current.turn.id, "channels_read_messages", { conversationId: f.other.id });
  assert.equal(read.body.messages[0].body, f.answer.body);
  assert.equal((await f.invoke(current.sessionId, current.turn.id, "channels_terminal", { action: "read" })).status, 503);
  assert.equal(f.starts.length, 1);
  f.complete(current.turn.id);
});

test("native main discovers, searches, reads and inspects with agent permissions while delegation is disabled", { timeout: 15000 }, async t => {
  const f = await fixture(); t.after(() => f.close());
  const current = await f.begin();
  const call = (tool: string, args: Record<string, unknown>) => f.invoke(current.sessionId, current.turn.id, tool, args);
  assert.equal(f.starts[0].hostTools?.length, 9);
  assert.equal(f.starts[0].hostTools?.filter(tool => tool.replayPolicy === "revalidate").length, 8);
  const discovered = await call("channels_list_conversations", { query: "AT-1654", limit: 1 });
  assert.equal(discovered.status, 200); assert.equal(discovered.body.conversations[0].id, f.other.id);
  const searched = await call("channels_search_messages", { query: "AT-1654" });
  assert.equal(searched.status, 200); assert.ok(searched.body.messages.some((message: any) => message.id === f.answer.id));
  const cursorBefore = await f.client.getCursor(f.other.id, f.agent.id);
  const read = await call("channels_read_messages", { conversationId: f.other.id });
  assert.equal(read.status, 200); assert.equal(read.body.messages[0].body, f.answer.body);
  assert.equal(await f.client.getCursor(f.other.id, f.agent.id), cursorBefore);
  assert.equal((await call("channels_read_messages", { conversationId: f.denied.id })).status, 503);
  const inspected = await call("channels_inspect_conversation", { conversationId: f.parent.id });
  assert.equal(inspected.status, 200); assert.equal(inspected.body.participants.find((p: any) => p.identityId === f.agent.id).runtime.state, "running");
  assert.equal((await call("channels_delegate_task", { requestId: "unauthorized-task-0001" })).status, 503);
  assert.equal((await f.client.listThreads(f.parent.id)).length, 0);
  for (const value of [discovered.body, searched.body, read.body, inspected.body]) assert.doesNotMatch(JSON.stringify(value), /DENIED_|runtimeSessionId|runtimeOwnerId|rootUri|native-config|contextSequence/);
  assert.equal((await call("channels_read_messages", { conversationId: f.other.id, actorIdentityId: f.owner.id })).status, 503);
  assert.equal((await f.invoke(current.sessionId, "forged-operation", "channels_read_messages", { conversationId: f.other.id })).status, 503);
  f.complete(current.turn.id);
});

test("native tools resolve IDs copied from browser paths without widening access", { timeout: 15000 }, async t => {
  const f = await fixture(); t.after(() => f.close());
  const current = await f.begin();
  const compact = (id: string) => conversationBrowserPath(f.workspace.id, id).split("/").at(-1)!;
  const invoke = (tool: string, args: Record<string, unknown>) => f.invoke(current.sessionId, current.turn.id, tool, args);
  const thread = await f.client.createThread(f.other.id, { actorIdentityId: f.owner.id, rootMessageId: f.answer.id });
  const reply = await f.client.postMessage(thread.id, { participantId: f.owner.id, to: [], body: "THREAD_HISTORY_ANSWER" });
  const foreignWorkspace = await f.client.createWorkspace({ slug: "foreign-native", name: "Foreign" });
  await f.client.addWorkspaceMember(foreignWorkspace.id, { identityId: f.owner.id, mentionHandle: "owner", accessRole: "owner" });
  await f.client.addWorkspaceMember(foreignWorkspace.id, { identityId: f.agent.id, mentionHandle: "agent" });
  const foreign = await f.client.createConversation({ workspaceId: foreignWorkspace.id, participantIds: [f.owner.id, f.agent.id] });
  await f.client.postMessage(foreign.id, { participantId: f.owner.id, to: [], body: "FOREIGN_BODY_SENTINEL" });
  const tools = ["channels_read_messages", "channels_search_messages", "channels_list_threads", "channels_inspect_conversation"];
  for (const tool of tools) {
    const args = tool === "channels_search_messages" ? { query: "AT-1654" } : {};
    const result = await invoke(tool, { ...args, conversationId: compact(f.other.id) });
    assert.equal(result.status, 200, tool);
    assert.equal(result.body.conversationId, f.other.id);
    if (tool === "channels_read_messages" || tool === "channels_search_messages") assert.equal(result.body.messages[0].id, f.answer.id);
    if (tool === "channels_list_threads") assert.equal(result.body.threads[0].id, thread.id);
    const missing = await invoke(tool, { ...args, conversationId: "f".repeat(32) });
    for (const denied of [f.denied.id, foreign.id]) {
      const result = await invoke(tool, { ...args, conversationId: compact(denied) });
      assert.equal(result.status, 503, `${tool}: ${denied}`);
      assert.deepEqual(result.body, missing.body, "missing and inaccessible targets remain indistinguishable");
      assert.doesNotMatch(JSON.stringify(result.body), /DENIED_|FOREIGN_BODY_SENTINEL/);
    }
  }
  const threadRead = await invoke("channels_read_messages", { conversationId: compact(thread.id) });
  assert.equal(threadRead.status, 200); assert.equal(threadRead.body.messages[0].id, reply.id);
  await f.client.updateWorkspaceMember(f.workspace.id, f.agent.id, { actorIdentityId: f.owner.id, manageChannels: true });
  const args = { conversationId: compact(f.other.id), requestId: "compact-native-post-0001", body: "COMPACT_WRITE" };
  const posted = await invoke("channels_post_message", args);
  assert.equal(posted.status, 200);
  const replay = await invoke("channels_post_message", { ...args, conversationId: f.other.id });
  assert.equal(replay.status, 200); assert.equal(replay.body.messageId, posted.body.messageId);
  assert.equal((await f.client.listMessages(f.other.id)).filter(message => message.body === args.body).length, 1);
  const created = await invoke("channels_create_thread", { conversationId: compact(f.other.id), rootMessageId: posted.body.messageId });
  assert.equal(created.status, 200);
  const report = await invoke("channels_report_thread", { conversationId: compact(created.body.conversationId), requestId: "compact-native-report-01", body: "COMPACT_REPORT" });
  assert.equal(report.status, 200);
  const crossWorkspaceWrite = await invoke("channels_post_message", { ...args, conversationId: compact(foreign.id), requestId: "compact-foreign-post-001" });
  assert.equal(crossWorkspaceWrite.status, 503);
  assert.ok(!(await f.client.listMessages(foreign.id)).some(message => message.body === args.body));
  await f.client.updateWorkspaceMember(f.workspace.id, f.agent.id, { actorIdentityId: f.owner.id, manageChannels: false });
  const deniedReplay = await invoke("channels_post_message", { ...args, conversationId: compact(f.other.id) });
  assert.equal(deniedReplay.status, 503, "compact ID retries cannot bypass revoked write approval");
  f.complete(current.turn.id);
});

for (const mutation of ["configuration", "lease", "owner", "membership", "target"] as const) {
  test(`native read withholds delayed context after ${mutation} changes`, { timeout: 15000 }, async t => {
    const f = await fixture(); t.after(() => f.close());
    const current = await f.begin();
    const entered = deferred(), release = deferred();
    const read = f.client.readAgentContext.bind(f.client);
    f.client.readAgentContext = async (...args) => {
      const value = await read(...args);
      if (args[2].operation === "messages") { entered.resolve(); await release.promise; }
      return value;
    };
    const result = f.invoke(current.sessionId, current.turn.id, "channels_read_messages", { conversationId: f.other.id });
    await entered.promise;
    if (mutation === "configuration") await f.store.putAgentConfig({ ...f.config, status: "disabled" });
    else if (mutation === "membership") await f.client.updateWorkspaceMember(f.workspace.id, f.agent.id, { actorIdentityId: f.owner.id, status: "disabled" });
    else if (mutation === "target") {
      const other = await f.client.getConversation(f.other.id);
      await f.client.updateConversationParticipants(f.other.id, { actorIdentityId: f.owner.id, expectedRosterRevision: other.rosterRevision, participantIds: [f.owner.id] });
    }
    else {
      const binding = (await f.store.listConversationBindings(f.parent.id))[0]!;
      if (mutation === "lease") {
        await f.store.releaseBindingLease(binding.id, binding.generation, binding.leaseOwner!);
        assert.ok(await f.store.acquireBindingLease(binding.id, "other-host", new Date().toISOString(), new Date(Date.now()+60_000).toISOString()));
      } else {
        assert.ok(await f.store.replaceBindingSession(binding.id, binding.generation, binding.runtimeAdapter, "replacement-session", new Date().toISOString(), "replacement-owner"));
      }
    }
    release.resolve();
    const response = await result;
    assert.equal(response.status, 503); assert.doesNotMatch(JSON.stringify(response.body), /ACTUAL_HISTORY_ANSWER/);
    f.complete(current.turn.id);
  });
}

test("authority rejects a turn retired during the final binding read even when the binding stays connected", { timeout: 15000 }, async t => {
  const f = await fixture(); t.after(() => f.close());
  const current = await f.begin();
  const binding = (await f.store.listConversationBindings(f.parent.id))[0]!;
  const entered = deferred(), release = deferred();
  let reads = 0;
  const get = f.store.getBinding.bind(f.store);
  f.store.getBinding = async id => {
    const value = await get(id);
    if (id === binding.id && ++reads === 2) { entered.resolve(); await release.promise; }
    return value;
  };
  // Exercise the production authority layer directly so the transport's separate
  // cancellation fence cannot conceal a stale-scope authorization bug.
  const authority = f.host as unknown as { nativeReadAuthority(record: typeof binding, operationId: string): Promise<unknown> };
  const pending = authority.nativeReadAuthority(binding, current.turn.id);
  const rejected = assert.rejects(pending, /scope unavailable|turn changed/);
  await entered.promise;
  f.complete(current.turn.id);
  await until(() => f.host.agentWorkSnapshot(f.parent.id, f.agent.id)?.activeTurns === 0);
  assert.equal((await get(binding.id))?.state, "connected");
  release.resolve();
  await rejected;
});

test("ordinary thread sessions receive read tools, retain their own turn scope and lose callbacks after Stop", { timeout: 15000 }, async t => {
  const f = await fixture({ terminals: true }); t.after(() => f.close());
  const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, to: [], body: "Thread root" });
  const thread = await f.client.createThread(f.parent.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
  const current = await f.begin(thread.id);
  assert.equal(f.starts[0].hostTools?.length, 8); assert.ok(!f.starts[0].hostTools?.some(tool => tool.name === "channels_delegate_task"));
  assert.equal((await f.invoke(current.sessionId, current.turn.id, "channels_terminal", { action: "open" })).status, 503);
  const result = await f.invoke(current.sessionId, current.turn.id, "channels_read_messages", { conversationId: f.other.id });
  assert.equal(result.status, 200); assert.equal(result.body.messages[0].body, f.answer.body);
  const inspection = new LocalAgentSessionInspections({ client: f.client, store: f.store, runtimes: { fake: f.runtime } });
  assert.equal((await inspection.read(thread.id, f.agent.id, f.owner.id)).recorded?.nativeTools, "current");
  await f.host.stopConversationAgent(thread.id, f.agent.id, f.owner.id);
  assert.equal((await f.invoke(current.sessionId, current.turn.id, "channels_read_messages", { conversationId: f.other.id })).status, 401);
});

test("focused task sessions use their actual task operation and lease for native reads", { timeout: 15000 }, async t => {
  const f = await fixture(); t.after(() => f.close());
  const root = await f.client.postMessage(f.parent.id, { participantId: f.owner.id, to: [], body: "Read the permitted prior discussion" });
  await f.client.setAgentTaskPolicy(f.parent.id, f.owner.id, "allowed");
  const child = await f.host.createConversationTask(f.parent.id, f.owner.id, { requestId: "native-child-read-0001", agentIdentityId: f.agent.id, rootMessageId: root.id });
  await until(() => [...f.turns.values()].some(value => value.turn.id.startsWith(`focused-task:${child.id}:`)));
  const current = [...f.turns.values()].find(value => value.turn.id.startsWith(`focused-task:${child.id}:`))!;
  assert.equal(f.starts[0].hostTools?.length, 8);
  const response = await f.invoke(current.sessionId, current.turn.id, "channels_read_messages", { conversationId: f.other.id });
  assert.equal(response.status, 200); assert.equal(response.body.messages[0].body, f.answer.body);
  f.complete(current.turn.id, "Confirmed " + f.answer.body);
  await until(async () => (await f.client.getConversation(child.id)).thread?.task?.state === "completed");
  assert.ok((await f.client.listMessages(child.id)).some(message => message.body === "Confirmed " + f.answer.body));
  assert.equal(f.errors.length, 0);
});

test("native tool schemas exclude authority selectors and reject unknown tools/envelopes", () => {
  assert.equal(NATIVE_CONVERSATION_TOOLS.length, 5);
  for (const tool of NATIVE_CONVERSATION_TOOLS) {
    assert.equal(tool.replayPolicy, "revalidate"); assert.equal(tool.inputSchema.additionalProperties, false);
    assert.doesNotMatch(JSON.stringify(tool.inputSchema), /agentIdentityId|workspaceId|operationId|runtimeOwnerId|token/);
  }
  const value = { toolName: "channels_read_messages", operationId: "trusted", toolCallId: "call", arguments: { conversationId: "allowed" } };
  assert.deepEqual(nativeConversationInput(nativeHostCall(value)), { operation: "messages", conversationId: "allowed" });
  assert.throws(() => nativeHostCall({ ...value, principal: "owner" }));
  assert.throws(() => nativeHostCall({ ...value, toolName: "__proto__" }));
  assert.throws(() => nativeConversationInput(nativeHostCall({ ...value, arguments: { ...value.arguments, operation: "inspect" } })));
});

test("a read-capable harness without a supported delegation wait cannot admit a forged task call", { timeout: 15000 }, async t => {
  const f = await fixture(); t.after(() => f.close());
  Object.defineProperty(f.runtime, "hostToolCapabilities", { value: { unboundedWait: false } });
  await f.client.setAgentTaskPolicy(f.parent.id, f.owner.id, "allowed");
  let writes = 0;
  f.client.createFocusedTask = async () => { writes++; throw new Error("Unsupported task must not reach source admission"); };
  const current = await f.begin();
  assert.equal(f.starts[0].hostTools?.length, 8);
  assert.equal((await f.invoke(current.sessionId, current.turn.id, "channels_read_messages", { conversationId: f.other.id })).status, 200);
  assert.equal((await f.invoke(current.sessionId, current.turn.id, "channels_delegate_task", { requestId: "forged-unsupported-task-0001" })).status, 503);
  assert.equal(writes, 0, "read callback authority does not restore unsupported delegation");
  f.complete(current.turn.id);
});


test("approved native agent reviews and updates non-member channels, retries exactly and loses access on revoke", { timeout: 15000 }, async t => {
  const f = await fixture(); t.after(() => f.close());
  const current = await f.begin();
  const target = f.denied;
  const args = { conversationId: target.id, requestId: "native-autonomy-post-0001", body: "Reviewed engineering status", to: [] };
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_post_message",args)).status,503);
  await f.client.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.owner.id,manageChannels:true});
  const discovered = await f.invoke(current.sessionId,current.turn.id,"channels_list_conversations",{sort:"recent"});
  assert.ok(discovered.body.conversations.some((c: {id:string})=>c.id===target.id));
  const posted = await f.invoke(current.sessionId,current.turn.id,"channels_post_message",args);
  assert.equal(posted.status,200);
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_post_message",args)).body.messageId,posted.body.messageId);
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_post_message",{...args,body:"Changed"})).status,503);
  const thread = await f.invoke(current.sessionId,current.turn.id,"channels_create_thread",{conversationId:target.id,rootMessageId:posted.body.messageId});
  assert.equal(thread.status,200);
  const report = await f.invoke(current.sessionId,current.turn.id,"channels_report_thread",{conversationId:thread.body.conversationId,requestId:"native-autonomy-report-001",body:"Reviewed the thread"});
  assert.equal(report.status,200);
  assert.equal(f.starts.length,1,"review and write tools do not start workers");
  assert.ok(!(await f.client.getConversation(target.id)).participants.some(p=>p.id===f.agent.id),"no implicit joining");
  await f.client.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.owner.id,manageChannels:false});
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_post_message",args)).status,503);
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_read_messages",{conversationId:target.id})).status,503);
  f.complete(current.turn.id);
});


async function revokeWorkspaceExecution(f:Awaited<ReturnType<typeof fixture>>){
  assert.equal(await f.grants!.putGrant({workspaceId:f.workspace.id,configId:f.config.id,revision:1,fingerprint:"a".repeat(64),
    state:"revoked",actorIdentityId:f.owner.id,nativeAccess:"full-os-user",updatedAt:new Date().toISOString()},0),true);
}

test("hosted native read revalidates shared grant after final source authorization before releasing context",{timeout:15000},async t=>{
  const f=await fixture({shared:true}),entered=deferred(),release=deferred();t.after(()=>{release.resolve();return f.close();});const current=await f.begin();
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_read_messages",{conversationId:f.other.id},"approved-shared-read")).status,200);
  const authorize=f.client.authorizeAgentContext.bind(f.client);let held=false;
  f.client.authorizeAgentContext=async(...args)=>{const value=await authorize(...args);if(!held){held=true;entered.resolve();await release.promise;}return value;};
  const pending=f.invoke(current.sessionId,current.turn.id,"channels_read_messages",{conversationId:f.other.id});await entered.promise;
  await revokeWorkspaceExecution(f);release.resolve();const result=await pending;assert.equal(result.status,503);assert.doesNotMatch(JSON.stringify(result.body),/ACTUAL_HISTORY_ANSWER/);
});

test("hosted native write rechecks the shared grant at real Core precommit and persists nothing after revoke",{timeout:15000},async t=>{
  const f=await fixture({shared:true}),entered=deferred(),release=deferred();t.after(()=>{release.resolve();return f.close();});
  await f.client.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.owner.id,manageChannels:true});const current=await f.begin();
  assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_post_message",{conversationId:f.other.id,requestId:"shared-approved-write-0001",body:"APPROVED_SHARED_WRITE"},"approved-shared-write")).status,200);
  assert.ok((await f.client.listMessages(f.other.id)).some(message=>message.body==="APPROVED_SHARED_WRITE" && message.participantId===f.agent.id));
  const read=f.server.service.storage.getConversation.bind(f.server.service.storage);let held=false;
  f.server.service.storage.getConversation=async id=>{const value=await read(id);if(id===f.other.id&&!held){held=true;entered.resolve();await release.promise;}return value;};
  const pending=f.invoke(current.sessionId,current.turn.id,"channels_post_message",{conversationId:f.other.id,requestId:"shared-write-revoked-0001",body:"MUST_NOT_COMMIT"});await entered.promise;
  await revokeWorkspaceExecution(f);release.resolve();assert.equal((await pending).status,503);assert.ok(!(await f.client.listMessages(f.other.id)).some(message=>message.body==="MUST_NOT_COMMIT"));
});

test("hosted native writes reject a missing or foreign Core authority port before any mutation",{timeout:15000},async t=>{
  for(const nativePort of["missing","foreign"]as const){
    const f=await fixture({shared:true,nativePort});try{
      await f.client.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.owner.id,manageChannels:true});const current=await f.begin();
      assert.equal((await f.invoke(current.sessionId,current.turn.id,"channels_post_message",{conversationId:f.other.id,requestId:`shared-port-${nativePort}-0001`,body:"FOREIGN_PORT_WRITE"})).status,503);
      assert.ok(!(await f.client.listMessages(f.other.id)).some(message=>message.body==="FOREIGN_PORT_WRITE"));
    }finally{await f.close();}
  }
});
