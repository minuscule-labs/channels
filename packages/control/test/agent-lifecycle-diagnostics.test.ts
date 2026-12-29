import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { mkdtemp, realpath, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Worker } from "node:worker_threads";
import { EventEmitter } from "node:events";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { InMemoryRelayBindingStore, type ManagedRuntimeSessionSummary } from "@minu/channels-relay";
import { DiagnosticJournal, DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { LocalAgentHost, type ManagedRuntimeStartConfig, type LocalManagedRuntimePort } from "../src/agent-host.ts";
import { LocalAgentHostConfiguration, LocalConfigurationRequestError } from "../src/configuration.ts";
import { LocalControlService, LocalControlBrowserSessions, createLocalControlHttpServer } from "../src/server.ts";
import { DiagnosticRecorder } from "../src/diagnostics-recorder.ts";
import { createLocalControlDaemon } from "../src/daemon.ts";
import type { LifecycleDiagnostics } from "../src/lifecycle-diagnostics.ts";
import { LifecycleCollector } from "./lifecycle-observer.ts";

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}
async function until(check: () => boolean | Promise<boolean>, timeout = 5_000) {
  const end = performance.now() + timeout;
  while (!await check()) {
    if (performance.now() >= end) throw new Error("Lifecycle fixture condition timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
class ObservedFakeRuntime {
  starts = 0;
  startConfigs: ManagedRuntimeStartConfig[] = [];
  sentInputs: Array<{ id: string; input: string }> = [];
  getManagedSession?: (id: string, ownerId: string) => Promise<ManagedRuntimeSessionSummary | undefined>;
  interrupts = 0;
  forceStops: string[] = [];
  forceStopFailure = false;
  forceStopGate?: ReturnType<typeof gate>;
  resumeFailure = false;
  resumes = 0;
  destructions: string[] = [];
  interruptFailure = false;
  interruptGate?: ReturnType<typeof gate>;
  sendGate?: ReturnType<typeof gate>;
  private sessions = new Map<string, { ownerId?: string; status: "idle" | "working" | "offline"; messages: Array<{ role: "assistant"; content: string }> }>();
  async start(config: ManagedRuntimeStartConfig) {
    this.startConfigs.push(config);
    const id = `fake-session-${++this.starts}`;
    this.sessions.set(id, { status: "idle", messages: [] });
    return { id };
  }
  async startManaged(config: ManagedRuntimeStartConfig, ownerId: string) {
    const { id } = await this.start(config);
    this.sessions.get(id)!.ownerId = ownerId;
    return { id, ownerId };
  }
  unreachable = new Set<string>();
  async status(id: string) { return this.unreachable.has(id) ? "offline" as const : this.sessions.get(id)?.status ?? "offline" as const; }
  setWorking(id: string) { this.sessions.get(id)!.status = "working"; }
  async messages(id: string) { return this.sessions.get(id)?.messages ?? []; }
  async send(id: string, input: string) {
    this.sentInputs.push({ id, input });
    const session = this.sessions.get(id)!;
    session.status = "working";
    await this.sendGate?.promise;
    session.status = "idle";
    session.messages.push({ role: "assistant", content: "fixture response" });
  }
  async interrupt(id: string) {
    this.interrupts++;
    if (this.interruptFailure) throw new Error("SECRET_RAW_RUNTIME_ERROR");
    this.sessions.get(id)!.status = "idle";
    this.sendGate?.release();
    await this.interruptGate?.promise;
  }
  async listManagedSessions(ownerId: string): Promise<ManagedRuntimeSessionSummary[]> {
    return [...this.sessions].filter(([, session]) => session.ownerId === ownerId)
      .map(([id, session]) => ({ id, ownerId, state: session.status === "offline" ? "suspended" as const : "active" as const }));
  }
  async forceStopManaged(id: string, ownerId: string) {
    assert.equal(this.sessions.get(id)?.ownerId, ownerId);
    this.forceStops.push(id);
    await this.forceStopGate?.promise;
    if (this.forceStopFailure) throw new Error("SECRET_RUNTIME_SHUTDOWN_ERROR");
    this.sendGate?.release();
    await Promise.resolve();
    this.sessions.get(id)!.status = "offline";
    this.unreachable.delete(id);
  }
  async resume(id: string, ownerId: string) {
    this.resumes++;
    if (this.resumeFailure) throw new Error("SECRET_RESUME_ERROR");
    assert.equal(this.sessions.get(id)?.ownerId, ownerId);
    this.sessions.get(id)!.status = "idle";
    return { id, ownerId };
  }
  async suspend(id: string, ownerId: string) { assert.equal(this.sessions.get(id)?.ownerId, ownerId); this.sessions.get(id)!.status = "offline"; }
  async destroy(id: string, ownerId: string) {
    assert.equal(this.sessions.get(id)?.ownerId, ownerId);
    this.destructions.push(id); this.sessions.delete(id);
  }
}
async function fixture(diagnostics?: LifecycleDiagnostics, store: InMemoryRelayBindingStore | DrizzleLibSqlRelayStorage = new InMemoryRelayBindingStore()) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "channels-lifecycle-observation-")));
  const server = await createConversationHttpServer({ port: 0 });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const owner = await client.createIdentity({ type: "human", displayName: "Owner" });
  const agent = await client.createIdentity({ type: "agent", displayName: "Builder" });
  const workspace = await client.createWorkspace({ slug: "diagnostics", name: "Diagnostics" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "builder" });
  const conversation = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
  const now = new Date().toISOString();
  await store.putWorkspaceConfig({ workspaceId: workspace.id, rootUri: directory, createdAt: now, updatedAt: now });
  await store.putAgentConfig({ id: "fixture-config", workspaceId: workspace.id, agentIdentityId: agent.id, runtimeAdapter: "fake",
    status: "active", createdAt: now, updatedAt: now });
  const runtime = new ObservedFakeRuntime();
  let host = new LocalAgentHost({ client, store, runtimes: { fake: runtime }, diagnostics });
  return { directory, server, client, owner, agent, workspace, conversation, store, runtime,
    get host() { return host; },
    async useDiagnostics(value?: LifecycleDiagnostics, managedSessionWakeTimeoutMs?: number) { await host.close(); host = new LocalAgentHost({ client, store, runtimes: { fake: runtime }, diagnostics: value, managedSessionWakeTimeoutMs }); },
    scope: { workspaceId: workspace.id, conversationId: conversation.id, participantIdentityId: agent.id },
    async close() { runtime.sendGate?.release(); runtime.interruptGate?.release(); await host.close(); await store.close(); await server.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

test("provider auth diagnostics project fixed native sign-in guidance without private errors", async () => {
  const f = await fixture();
  try {
    for (const [index, code] of (["sign_in_claude", "sign_in_codex", "sign_in_pi", "sign_in_runtime"] as const).entries()) {
      const time = new Date().toISOString();
      await f.store.recordTurnFailure({ conversationId: f.conversation.id, participantId: f.agent.id,
        triggerMessageId: `auth-trigger-${index}`, triggerSequence: index + 1, startedAt: time, failedAt: time, elapsedMs: 1,
        attemptCount: 1, causeCategory: "authentication_required", remediationCode: code });
    }
    const result = await f.host.listConversationTurnFailures(f.conversation.id, f.owner.id, 20);
    assert.equal(result.diagnostics.length, 4);
    for (const value of result.diagnostics) {
      assert.equal(value.causeCategory, "authentication_required");
      assert.match(value.remediation.label, /new request/);
      if (value.remediation.code === "sign_in_claude") assert.match(value.remediation.label, /claude/);
      if (value.remediation.code === "sign_in_codex") assert.match(value.remediation.label, /codex login/);
      if (value.remediation.code === "sign_in_pi") assert.match(value.remediation.label, /\/login/);
    }
    assert.doesNotMatch(JSON.stringify(result), /auth-trigger-|PRIVATE_|Restart|New session/);
  } finally { await f.close(); }
});

for (const backend of ["memory", "sqlite"] as const) {
  test(`${backend}: selected shared skills refresh only for newly created and replacement Runtime sessions`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "channels-account-skill-session-"));
    const url = localRelayLibSqlUrl(join(directory, "relay.db"));
    const store = backend === "memory" ? new InMemoryRelayBindingStore() : await DrizzleLibSqlRelayStorage.open({ url });
    const f = await fixture(undefined, store);
    try {
      const configuration = new LocalAgentHostConfiguration({ client: f.client, store });
      const content = { kind: "skill" as const, name: "Review", description: "Selected account procedure", content: "SHARED_SKILL_V1" };
      const skill = await configuration.createAccountLibraryItem(f.owner.id, content);
      const instructions = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { action: "commit", kind: "instructions", content: "WORKSPACE_PIN_V1" });
      await configuration.updateWorkspaceAgentConfiguration(f.workspace.id, f.agent.id, f.owner.id, { accountSkillIds: [skill.id] });
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      const original = (await store.listSessionHistory(f.conversation.id))[0]!;
      assert.equal(original.authoredContext?.accountSkills?.[0]?.revision, 1);
      assert.match(f.runtime.startConfigs[0]!.appendSystemPrompt!, /SHARED_SKILL_V1/);
      await configuration.updateAccountLibraryItem(skill.id, f.owner.id, { action: "save", expectedVersion: 1, content: { ...content, content: "SHARED_SKILL_V2" } });
      assert.equal(f.runtime.starts, 1);
      assert.match(f.runtime.startConfigs[0]!.appendSystemPrompt!, /SHARED_SKILL_V1/);
      assert.deepEqual((await store.listSessionHistory(f.conversation.id))[0]!.authoredContext, original.authoredContext);
      await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      assert.equal(f.runtime.starts, 1, "Resuming the same session cannot adopt shared edits");
      const sibling = await f.client.createConversation({ workspaceId: f.workspace.id, participantIds: [f.owner.id, f.agent.id] });
      await f.host.startConversationAgent(sibling.id, f.agent.id, f.owner.id);
      assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /SHARED_SKILL_V2/);
      await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
      assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /SHARED_SKILL_V2/);
      const replacement = (await store.getSessionInspectionRecords(f.workspace.id, f.conversation.id, f.agent.id)).activation!;
      assert.equal(replacement.authoredContext?.accountSkills?.[0]?.revision, 2);
      await configuration.updateAccountLibraryItem(skill.id, f.owner.id, { action: "save", expectedVersion: 2, content: { ...content, content: "SHARED_SKILL_V3" } });
      await configuration.updateAuthoredDocument(f.workspace.id, instructions.id, f.owner.id, { action: "commit", expectedVersion: 1, content: "WORKSPACE_PENDING_V2" });
      const oldBinding = (await store.listConversationBindings(f.conversation.id))[0]!;
      const inventory = f.runtime.listManagedSessions.bind(f.runtime);
      f.runtime.getManagedSession = async (id, ownerId) => id === oldBinding.runtimeSessionId
        ? { id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }
        : (await inventory(ownerId)).find(session => session.id === id);
      await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
      assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /SHARED_SKILL_V3/);
      assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /WORKSPACE_PIN_V1/);
      assert.doesNotMatch(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /WORKSPACE_PENDING_V2/);
      if (backend === "sqlite") {
        const reopened = await DrizzleLibSqlRelayStorage.open({ url });
        try { assert.deepEqual(await reopened.listSessionHistory(f.conversation.id), await store.listSessionHistory(f.conversation.id)); }
        finally { await reopened.close(); }
      }
      await configuration.updateAccountLibraryItem(skill.id, f.owner.id, { action: "archive", expectedVersion: 3 });
      const starts = f.runtime.starts;
      await assert.rejects(f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh"), /Published instruction context is unavailable/);
      assert.equal(f.runtime.starts, starts);
      assert.equal((await store.listSessionHistory(sibling.id))[0]!.authoredContext?.accountSkills?.[0]?.revision, 2);
      assert.doesNotMatch(JSON.stringify(await f.client.getConversation(f.conversation.id)), /SHARED_SKILL|WORKSPACE_PIN/);
    } finally { await f.close(); await rm(directory, { recursive: true, force: true }); }
  });
}

test("independent account skill copies remain selectable workspace procedures without changing their shared source", async () => {
  const f = await fixture();
  try {
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store: f.store });
    const content = { kind: "skill" as const, name: "Shared review", description: "Review procedure", content: "SHARED_SOURCE_V1" };
    const source = await configuration.createAccountLibraryItem(f.owner.id, content);
    const copy = await configuration.copyAccountSkillToWorkspace(f.workspace.id, source.id, f.owner.id, { expectedVersion: 1 });
    assert.notEqual(copy.id, source.id);
    await configuration.updateAuthoredDocument(f.workspace.id, copy.id, f.owner.id, { action: "commit", expectedVersion: 1, name: "Local review", description: "Local procedure", content: "LOCAL_COPY_V2" });
    assert.deepEqual(await configuration.getAccountLibraryItem(source.id, f.owner.id), source);
    await configuration.updateWorkspaceAgentConfiguration(f.workspace.id, f.agent.id, f.owner.id, { accountSkillIds: [], workspaceSkillIds: [copy.id] });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /LOCAL_COPY_V2/);
    assert.doesNotMatch(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /SHARED_SOURCE_V1/);
    await configuration.updateAccountLibraryItem(source.id, f.owner.id, { action: "save", expectedVersion: 1, content: { ...content, content: "SHARED_SOURCE_V2" } });
    assert.equal((await configuration.getAuthoredDocument(f.workspace.id, copy.id, f.owner.id)).content, "LOCAL_COPY_V2");
    await configuration.updateAuthoredDocument(f.workspace.id, copy.id, f.owner.id, { action: "commit", expectedVersion: 2, name: "Local review", description: "Local procedure", content: "LOCAL_COPY_V3" });
    assert.match(f.runtime.startConfigs[0]!.appendSystemPrompt!, /LOCAL_COPY_V2/);
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /LOCAL_COPY_V3/);
    assert.doesNotMatch(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /SHARED_SOURCE_V2/);
  } finally { await f.close(); }
});

test("authored launch instructions inherit workspace/channel scope and pin through resume and New session", async () => {
  const f = await fixture();
  try {
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store: f.store });
    const workspaceDoc = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", content: "WORKSPACE_DEFAULT_V1" });
    await configuration.updateAuthoredDocument(f.workspace.id, workspaceDoc.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    const channelDoc = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", conversationId: f.conversation.id, content: "CHANNEL_DEFAULT" });
    await configuration.updateAuthoredDocument(f.workspace.id, channelDoc.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    const skill = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "skill", name: "Playbook", description: "Use explicitly", content: "SKILL_BODY_NOT_STANDING" });
    await configuration.updateAuthoredDocument(f.workspace.id, skill.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "skill", name: "Draft", content: "UNPUBLISHED_DRAFT" });
    const sibling = await f.client.createConversation({ workspaceId: f.workspace.id, participantIds: [f.owner.id, f.agent.id] });
    const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "PUBLIC_THREAD_ROOT", to: [] });
    const thread = await f.client.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.host.startConversationAgent(sibling.id, f.agent.id, f.owner.id);
    await f.host.startConversationAgent(thread.id, f.agent.id, f.owner.id, "fresh");
    const [channel, other, freshThread] = f.runtime.startConfigs;
    assert.match(channel!.appendSystemPrompt!, /WORKSPACE_DEFAULT_V1/);
    assert.match(channel!.appendSystemPrompt!, /CHANNEL_DEFAULT/);
    assert.match(other!.appendSystemPrompt!, /WORKSPACE_DEFAULT_V1/);
    assert.doesNotMatch(other!.appendSystemPrompt!, /CHANNEL_DEFAULT/);
    assert.match(freshThread!.appendSystemPrompt!, /WORKSPACE_DEFAULT_V1/);
    assert.match(freshThread!.appendSystemPrompt!, /CHANNEL_DEFAULT/);
    assert.doesNotMatch(freshThread!.appendSystemPrompt!, /PUBLIC_THREAD_ROOT/);
    for (const config of f.runtime.startConfigs) assert.doesNotMatch(config.appendSystemPrompt!, /SKILL_BODY_NOT_STANDING|UNPUBLISHED_DRAFT/);
    const activation = (await f.store.listSessionHistory(f.conversation.id))[0]!;
    assert.equal(activation.authoredContext?.documents.length, 3);
    assert.equal((await f.store.listSessionHistory(thread.id))[0]?.authoredContext?.channelId, f.conversation.id);
    await configuration.updateAuthoredDocument(f.workspace.id, workspaceDoc.id, f.owner.id, { action: "save", expectedVersion: 2, content: "WORKSPACE_DEFAULT_V2" });
    await configuration.updateAuthoredDocument(f.workspace.id, workspaceDoc.id, f.owner.id, { action: "publish", expectedVersion: 3 });
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    assert.equal(f.runtime.starts, 3, "Retained Start resumes instead of adopting newly published content");
    assert.deepEqual((await f.store.listSessionHistory(f.conversation.id))[0]?.authoredContext, activation.authoredContext);
    await f.useDiagnostics();
    await f.host.restore();
    assert.equal(f.runtime.starts, 3, "Host recovery preserves the same sessions");
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /WORKSPACE_DEFAULT_V2/);
    assert.doesNotMatch(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /WORKSPACE_DEFAULT_V1/);
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /CHANNEL_DEFAULT/);
    const current = (await f.store.getSessionInspectionRecords(f.workspace.id, f.conversation.id, f.agent.id)).activation!;
    assert.equal(current.authoredContext?.documents.find(ref => ref.documentId === workspaceDoc.id)?.revision, 2);
    assert.doesNotMatch(JSON.stringify(await f.client.getConversation(thread.id)), /WORKSPACE_DEFAULT|CHANNEL_DEFAULT|SKILL_BODY/);
  } finally { await f.close(); }
});

test("legacy recovery does not silently adopt instructions published after the original session", async () => {
  const f = await fixture();
  try {
    const session = await f.runtime.startManaged({ cwd: f.directory }, "legacy-owner");
    const now = new Date().toISOString();
    await f.store.putBinding({ id: "legacy-binding", workspaceAgentConfigId: "fixture-config", workspaceId: f.workspace.id, conversationId: f.conversation.id,
      agentIdentityId: f.agent.id, runtimeAdapter: "fake", runtimeSessionId: session.id, runtimeOwnerId: "legacy-owner", generation: 1,
      state: "connected", wakePolicy: "mentions", createdAt: now, updatedAt: now });
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store: f.store });
    const document = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", content: "NEW_POST_LEGACY_INSTRUCTIONS" });
    await configuration.updateAuthoredDocument(f.workspace.id, document.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    const inventory = f.runtime.listManagedSessions.bind(f.runtime);
    f.runtime.getManagedSession = async (id, ownerId) => id === session.id
      ? { id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }
      : (await inventory(ownerId)).find(candidate => candidate.id === id);
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    assert.equal(f.runtime.starts, 2);
    assert.doesNotMatch(f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "", /NEW_POST_LEGACY_INSTRUCTIONS/);
    assert.ok((await f.store.listSessionHistory(f.conversation.id)).every(record => record.authoredContext === undefined));
  } finally { await f.close(); }
});

test("missing pinned publication fences recovery rather than silently loading latest instructions", async () => {
  const f = await fixture();
  try {
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store: f.store });
    const document = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", content: "PRIVATE_PINNED" });
    await configuration.updateAuthoredDocument(f.workspace.id, document.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.getManagedSession = async (id, ownerId) => ({ id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" });
    f.store.listAuthoredDocumentRevisions = async () => [];
    await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true),
      error => error instanceof LocalConfigurationRequestError && error.message === "Published instruction context is unavailable");
    assert.equal(f.runtime.starts, 1);
    assert.equal((await f.store.getBinding(original.id))?.state, "stopping");
    assert.equal((await f.store.getBinding(original.id))?.runtimeSessionId, original.runtimeSessionId);
  } finally { await f.close(); }
});


test("corrupt non-NULL persisted manifests fence recovery before any replacement worker", async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-corrupt-authored-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const store = await DrizzleLibSqlRelayStorage.open({ url });
  const { createClient } = createRequire(import.meta.resolve("@minu/channels-relay-storage-drizzle"))("@libsql/client");
  const raw = createClient({ url });
  const f = await fixture(undefined, store);
  let original: Awaited<ReturnType<typeof store.getBinding>>;
  let snapshot: unknown;
  try {
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store });
    const document = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", content: "PINNED_REQUIRED_INSTRUCTION" });
    await configuration.updateAuthoredDocument(f.workspace.id, document.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    original = (await store.listConversationBindings(f.conversation.id))[0]!;
    snapshot = (await store.listSessionHistory(f.conversation.id))[0]!.authoredContext;
    assert.match(f.runtime.startConfigs[0]!.appendSystemPrompt!, /PINNED_REQUIRED_INSTRUCTION/);
    const inventory = f.runtime.listManagedSessions.bind(f.runtime);
    f.runtime.getManagedSession = async (id, ownerId) => id === original!.runtimeSessionId
      ? { id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }
      : (await inventory(ownerId)).find(candidate => candidate.id === id);
    const corrupt = ["false", "0", '""', "null", "true", "not-json", "{}", "[]",
      JSON.stringify({ schemaVersion: 1, workspaceId: f.workspace.id, channelId: f.conversation.id, documents: false }),
      JSON.stringify({ schemaVersion: 1, workspaceId: "foreign", channelId: f.conversation.id, documents: [] }),
      JSON.stringify({ schemaVersion: 1, workspaceId: f.workspace.id, channelId: f.conversation.id, documents: [null] })];
    for (const serialized of corrupt) {
      await raw.execute({ sql: "UPDATE conversation_agent_session_history SET authored_context = ? WHERE binding_id = ? AND binding_generation = 1",
        args: [serialized, original.id] });
      await assert.rejects(configuration.getConversationAuthoredContext(f.conversation.id, f.owner.id), /Published instruction context is unavailable/);
      await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true), /Published instruction context is unavailable/);
      assert.equal(f.runtime.starts, 1, "Corruption must never launch unpinned replacement work");
      assert.equal((await store.getBinding(original.id))?.generation, 1);
    }
  } finally {
    if (original) await raw.execute({ sql: "UPDATE conversation_agent_session_history SET authored_context = ? WHERE binding_id = ? AND binding_generation = 1",
      args: [JSON.stringify(snapshot), original.id] });
    raw.close();
    await f.close();
    await rm(directory, { recursive: true, force: true });
  }
});

for (const legacy of [true, false]) test(`persistent ${legacy ? "SQL NULL legacy" : "known-empty"} manifests retain their distinct recovery semantics`, async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-empty-authored-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const store = await DrizzleLibSqlRelayStorage.open({ url });
  const { createClient } = createRequire(import.meta.resolve("@minu/channels-relay-storage-drizzle"))("@libsql/client");
  const raw = createClient({ url });
  const f = await fixture(undefined, store);
  try {
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store });
    const document = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", content: "POST_MANIFEST_INSTRUCTIONS" });
    await configuration.updateAuthoredDocument(f.workspace.id, document.id, f.owner.id, { action: "publish", expectedVersion: 1 });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await store.listConversationBindings(f.conversation.id))[0]!;
    const empty = { schemaVersion: 1, workspaceId: f.workspace.id, channelId: f.conversation.id, documents: [] };
    await raw.execute({ sql: "UPDATE conversation_agent_session_history SET authored_context = ? WHERE binding_id = ? AND binding_generation = 1",
      args: [legacy ? null : JSON.stringify(empty), original.id] });
    const before = await configuration.getConversationAuthoredContext(f.conversation.id, f.owner.id);
    assert.equal(before.agents[0]?.status, legacy ? "legacy" : "pending");
    const inventory = f.runtime.listManagedSessions.bind(f.runtime);
    f.runtime.getManagedSession = async (id, ownerId) => id === original.runtimeSessionId
      ? { id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }
      : (await inventory(ownerId)).find(candidate => candidate.id === id);
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    assert.equal(f.runtime.starts, 2);
    assert.doesNotMatch(f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "", /POST_MANIFEST_INSTRUCTIONS/);
    const current = (await store.getSessionInspectionRecords(f.workspace.id, f.conversation.id, f.agent.id)).activation!;
    assert.deepEqual(current.authoredContext, legacy ? undefined : empty);
  } finally { raw.close(); await f.close(); await rm(directory, { recursive: true, force: true }); }
});

for (const code of ["claude_skills_unavailable", "claude_skill_discovery_failed"] as const) {
  test(`Claude launch reports only the bounded ${code} reason before binding`, async () => {
    const collector = new LifecycleCollector();
    const f = await fixture(collector);
    try {
      f.runtime.startManaged = async () => {
        throw Object.assign(new Error("SECRET /private/skill session-id"), { name: "ClaudeCodeSkillSelectionError", code });
      };
      await assert.rejects(f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id), error =>
        error instanceof LocalConfigurationRequestError && !/SECRET|private|session-id/.test(error.message)
          && (code === "claude_skills_unavailable" ? /Review the agent’s Skills/ : /Retry discovery/).test(error.message));
      const op = collector.operations.find(op => op.action === "start")!;
      assert.ok(op.events.some(([stage, result, options]) => stage === "launch_requested" && result === "failed" && options?.reasonCode === code));
      assert.doesNotMatch(JSON.stringify(op.events), /SECRET|private|session-id/);
      assert.deepEqual(await f.store.listConversationBindings(f.conversation.id), []);
    } finally { await f.close(); }
  });
}

test("correcting a stale skill profile after failed resume requires explicit replacement and never replays pending work", async () => {
  const f = await fixture();
  try {
    const config = (await f.store.getAgentConfig("fixture-config"))!;
    await f.store.putAgentConfig({ ...config, skillIds: ["gone"], handoffSummaryTokens: 0 });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.runtime.suspend(original.runtimeSessionId, original.runtimeOwnerId!);
    f.runtime.resumeFailure = true;
    await assert.rejects(f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id), /not replaced/);
    assert.equal((await f.store.getBinding(original.id))!.state, "paused");
    const queued = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "@builder queued", to: [f.agent.id] });
    const configuration = new LocalAgentHostConfiguration({ client: f.client, store: f.store });
    await configuration.updateWorkspaceAgentConfiguration(f.workspace.id, f.agent.id, f.owner.id, { personaPrompt: "updated" });
    assert.deepEqual((await f.store.getAgentConfig(config.id))!.skillIds, ["gone"]);
    await configuration.updateWorkspaceAgentConfiguration(f.workspace.id, f.agent.id, f.owner.id, { skillIds: null });
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "with_context");
    const replacement = (await f.store.getBinding(original.id))!;
    assert.equal(replacement.generation, original.generation + 1);
    assert.notEqual(replacement.runtimeSessionId, original.runtimeSessionId);
    assert.equal(replacement.runtimeOwnerId, original.runtimeOwnerId);
    assert.equal(f.runtime.resumes, 1);
    assert.equal(f.runtime.starts, 2);
    assert.equal(f.runtime.startConfigs[1]!.skillIds, undefined);
    assert.equal(await f.store.getCursor(f.conversation.id, f.agent.id), queued.sequence);
    assert.deepEqual(f.runtime.sentInputs, []);
    assert.equal((await f.store.listSessionHistory(f.conversation.id, f.agent.id)).length, 2);
  } finally { await f.close(); }
});

test("Runtime resume allowance covers slow verified reopen without replacement or replay", { timeout: 45000 }, async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const before = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.runtime.suspend(before.runtimeSessionId, before.runtimeOwnerId!);
    Object.assign(f.runtime, { operationTimeouts: { resumeMs: 40_000 } });
    const resume = f.runtime.resume.bind(f.runtime);
    f.runtime.resume = async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 31_000));
      return resume(...args);
    };
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const after = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    assert.equal(after.runtimeSessionId, before.runtimeSessionId);
    assert.equal(after.runtimeOwnerId, before.runtimeOwnerId);
    assert.equal(after.generation, before.generation);
    assert.equal(f.runtime.starts, 1);
    assert.equal(f.runtime.resumes, 1);
    assert.deepEqual(f.runtime.sentInputs, []);
  } finally { await f.close(); }
});

for (const reason of ["session_metadata_unavailable", "session_transcript_invalid", "session_resume_failed"] as const) {
  test(`explicit resume records safe ${reason} evidence without replacing or losing the saved session`, async () => {
    const collector = new LifecycleCollector();
    const f = await fixture(collector);
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
      const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
      await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      const list = f.runtime.listManagedSessions.bind(f.runtime);
      if (reason === "session_resume_failed") {
        await f.runtime.suspend(original.runtimeSessionId, original.runtimeOwnerId!);
        f.runtime.resumeFailure = true;
      } else if (reason === "session_metadata_unavailable") {
        f.runtime.listManagedSessions = async () => [];
      } else {
        f.runtime.listManagedSessions = async ownerId => (await list(ownerId)).map(session => ({ ...session, state: "unavailable", unavailableReason: reason }));
      }
      await assert.rejects(f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id), error =>
        error instanceof LocalConfigurationRequestError && /session.*not.*replaced/.test(error.message) && !error.message.includes("SECRET"));
      const current = (await f.store.listConversationBindings(f.conversation.id))[0]!;
      assert.equal(current.state, "paused"); assert.equal(current.runtimeSessionId, original.runtimeSessionId); assert.equal(current.generation, original.generation);
      assert.equal(f.runtime.starts, 1); assert.deepEqual(f.runtime.destructions, []);
      assert.equal((await f.store.listSessionHistory(f.conversation.id, f.agent.id)).length, 1);
      const operation = collector.operations.filter(item => item.action === "resume").at(-1)!;
      assert.ok(operation.events.some(([stage, result, options]) => stage === "resume_requested" && result === "failed" && options?.reasonCode === reason));
      assert.doesNotMatch(JSON.stringify(operation.events), /SECRET|PRIVATE|sessionFile|ownerId/);
    } finally { await f.close(); }
  });
}

async function queuedFixture(options: { leaseMs?: number; now?: () => Date; idleMs?: number; idleIntervalMs?: number } = {}) {
  const f = await fixture();
  await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
  const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
  await f.host.close();
  const host = new LocalAgentHost({ client: f.client, store: f.store, runtimes: { fake: f.runtime },
    autoResumeOfflineAgents: true, recoveryBackoffMs: [20, 40, 80], bindingLeaseDurationMs: options.leaseMs,
    now: options.now, idleSleepTimeoutMs: options.idleMs, idleSleepCheckIntervalMs: options.idleIntervalMs });
  const service = new LocalControlService({ conversations: f.client, bindings: f.store, runtimes: { fake: f.runtime }, lifecycle: host,
    configuration: new LocalAgentHostConfiguration({ client: f.client, store: f.store }) });
  const send = () => service.postConversationMessage(f.conversation.id, f.owner.id,
    { participantId: f.owner.id, to: [f.agent.id], body: "queued question" }, "queued-question");
  const messages = f.runtime.messages.bind(f.runtime);
  f.runtime.messages = async id => [...await messages(id)];
  return { ...f, runtime: f.runtime as ObservedFakeRuntime & LocalManagedRuntimePort, host, binding, send, async close() { await host.close(); await f.close(); } };
}

for (const expiry of ["before admission", "after persistence"] as const) {
  test(`browser auth expiry ${expiry} preserves the same queued request and Runtime session`, async () => {
    const f = await queuedFixture();
    exactQueuedTurns(f);
    f.runtime.resumeFailure = true;
    await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    let clock = Date.now();
    const sessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5174/", currentHumanIdentityId: f.owner.id,
      sessionKey: Buffer.alloc(32, 7), sessionTtlMs: 1_000, now: () => new Date(clock) });
    const service = new LocalControlService({ conversations: f.client, bindings: f.store, runtimes: { fake: f.runtime }, lifecycle: f.host,
      configuration: new LocalAgentHostConfiguration({ client: f.client, store: f.store }) });
    const save = service.postConversationMessage.bind(service);
    let expireAfterSave = expiry === "after persistence";
    service.postConversationMessage = async (...args) => {
      const message = await save(...args);
      if (expireAfterSave) { expireAfterSave = false; clock += 2_000; }
      return message;
    };
    const server = await createLocalControlHttpServer({ service, port: 0, browserSessions: sessions, allowedOrigins: [sessions.browserOrigin] });
    const signIn = async () => {
      const response = await fetch(sessions.issueLaunchUrl(server.endpoint), { redirect: "manual" });
      assert.equal(response.status, 303);
      return response.headers.get("set-cookie")!.split(";", 1)[0]!;
    };
    const send = (cookie: string) => fetch(`${server.endpoint}/local/conversations/${f.conversation.id}/messages`, {
      method: "POST", headers: { cookie, origin: sessions.browserOrigin, "content-type": "application/json", "idempotency-key": "auth-expiry-original-request" },
      body: JSON.stringify({ participantId: f.owner.id, to: [f.agent.id], body: "Original authentication expiry question" }),
    });
    try {
      await f.host.restore();
      const cookie = await signIn(), originalScope = sessions.authenticate(cookie)!.scope;
      if (expiry === "before admission") clock += 2_000;
      const failed = await send(cookie);
      assert.equal(failed.status, 401);
      assert.deepEqual(await failed.json(), { error: "Local browser session required" });
      const saved = (await f.client.listMessages(f.conversation.id)).filter(message => message.body === "Original authentication expiry question");
      assert.equal(saved.length, expiry === "after persistence" ? 1 : 0);
      assert.equal(await f.store.getCursor(f.conversation.id, f.agent.id), 0);
      assert.deepEqual(f.runtime.sentInputs, []);
      assert.equal(sessions.authenticate(cookie), undefined, "expired credentials never regain authority");

      const renewed = await signIn();
      assert.notEqual(sessions.authenticate(renewed)!.scope, originalScope);
      f.runtime.resumeFailure = false;
      const retried = await send(renewed);
      assert.equal(retried.status, 201);
      const { message } = await retried.json();
      if (saved.length) assert.equal(message.id, saved[0]!.id, "a 401 after commit is not proof the send failed");
      await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= message.sequence);
      assert.equal((await f.client.listMessages(f.conversation.id)).filter(item => item.body === "Original authentication expiry question").length, 1);
      assert.equal(f.runtime.sentInputs.length, 1);
      const current = (await f.store.getBinding(f.binding.id))!;
      assert.equal(current.runtimeSessionId, f.binding.runtimeSessionId); assert.equal(current.runtimeOwnerId, f.binding.runtimeOwnerId);
      assert.equal(current.generation, f.binding.generation);
      assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.interrupts, 0);
      assert.deepEqual(f.runtime.forceStops, []); assert.deepEqual(f.runtime.destructions, []);
    } finally { await server.close(); await f.close(); }
  });
}

function exactQueuedTurns(f: Awaited<ReturnType<typeof queuedFixture>>) {
  const turns = new Map<string, { id: string; input: string; status: "completed"; response: { role: "assistant"; content: string } }>();
  Object.assign(f.runtime, {
    async turn(id: string, turnId: string) {
      if (await f.runtime.status(id) === "offline") throw new Error("disconnected");
      return turns.get(turnId);
    },
    async startTurn(id: string, turnId: string, input: string) {
      if (turns.has(turnId)) return turns.get(turnId)!;
      await f.runtime.send(id, input);
      const turn = { id: turnId, input, status: "completed" as const, response: { role: "assistant" as const, content: "one recovered reply" } };
      turns.set(turnId, turn);
      return turn;
    },
  });
  return turns;
}

for (const mode of ["attachment", "later retry"] as const) test(`queued recovery: disconnect during ${mode} is not stranded`, async () => {
  const f = await queuedFixture();
  exactQueuedTurns(f);
  let disconnected = false, reads = 0;
  const read = f.runtime.turn!.bind(f.runtime);
  f.runtime.turn = async (...args) => {
    reads++;
    if (mode === "later retry" && reads === 1) throw new Error("temporary observation failure");
    if (mode === "later retry" && reads === 2) {
      disconnected = true;
      await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    }
    return read(...args);
  };
  try {
    let trigger;
    if (mode === "attachment") {
      trigger = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, to: [f.agent.id], body: "waiting during attachment" });
      const update = f.store.updateBindingState.bind(f.store);
      f.store.updateBindingState = async (...args) => {
        if (!disconnected && args[0] === f.binding.id && args[3] === "connected") {
          disconnected = true;
          await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
          await until(() => reads > 0);
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        return update(...args);
      };
      await f.host.restore();
    } else { await f.host.restore(); trigger = await f.send(); }
    await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(f.runtime.sentInputs.length, 1);
    assert.equal(f.runtime.resumes, 1);
    assert.equal(f.runtime.starts, 1);
    assert.equal((await f.store.getBinding(f.binding.id))?.generation, f.binding.generation);
    assert.deepEqual((await f.client.listMessages(f.conversation.id)).filter(message => message.replyTo === trigger.id).map(message => message.body), ["one recovered reply"]);
  } finally { await f.close(); }
});

test("queued recovery: local send repairs a stale event stream without replacing the Runtime", async () => {
  const f = await queuedFixture();
  exactQueuedTurns(f);
  const events = f.client.events.bind(f.client);
  f.client.events = async function* (...args) {
    for await (const event of events(...args)) if (event.type !== "message.created") yield event;
  };
  try {
    await f.host.restore();
    const trigger = await f.send();
    await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(f.runtime.sentInputs.length, 1);
    assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.resumes, 0);
    assert.deepEqual(f.runtime.forceStops, []);
  } finally { await f.close(); }
});

test("queued recovery: idle sleep wakes the same session without overriding Runtime Stop", async () => {
  const f = await queuedFixture({ idleMs: 30, idleIntervalMs: 10 });
  exactQueuedTurns(f);
  const resume = f.runtime.resume.bind(f.runtime);
  f.runtime.resume = async (id, owner, options?: { allowStopped?: boolean }) => {
    assert.equal((await f.store.getBinding(f.binding.id))?.state, "waking");
    assert.equal(options?.allowStopped, undefined, "automatic wake must preserve Runtime's explicit-stop guard");
    return resume(id, owner);
  };
  try {
    await f.host.restore();
    await until(async () => (await f.store.getBinding(f.binding.id))?.state === "sleeping");
    const trigger = await f.send();
    await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(f.runtime.resumes, 1); assert.equal(f.runtime.starts, 1);
    assert.equal(f.runtime.sentInputs.length, 1);
    assert.equal((await f.store.getBinding(f.binding.id))?.runtimeSessionId, f.binding.runtimeSessionId);
    assert.equal((await f.store.getBinding(f.binding.id))?.generation, f.binding.generation);
  } finally { await f.close(); }
});

for (const mode of ["success", "lost suspension return", "missing receipt", "wrong receipt", "failed confirmation", "lost confirmation return"] as const) {
  test(`idle confirmation handshake: ${mode}`, async () => {
    const f = await queuedFixture({ idleMs: 100, idleIntervalMs: 10 });
    exactQueuedTurns(f);
    const suspend = f.runtime.suspend.bind(f.runtime), resume = f.runtime.resume.bind(f.runtime), inventory = f.runtime.listManagedSessions.bind(f.runtime);
    let issued = 0, confirmations = 0, pending = false, granted = false;
    Object.assign(f.runtime, {
      async suspend(id: string, owner: string) {
        await suspend(id, owner); pending = true; granted = false; issued++;
        if (mode === "lost suspension return") throw new Error("fixture lost suspension return");
        if (mode === "missing receipt") return;
        return { sessionId: mode === "wrong receipt" ? "wrong-session" : id, ownerId: owner,
          generation: `native-generation-${issued}`, receiptId: `private-receipt-${issued}` };
      },
      async confirmIdleSuspend(id: string, owner: string, receipt: { sessionId: string; ownerId: string }) {
        confirmations++;
        assert.equal(receipt.sessionId, id); assert.equal(receipt.ownerId, owner);
        assert.equal((await f.store.getBinding(f.binding.id))?.state, "sleeping");
        if (mode === "failed confirmation") throw new Error("fixture confirmation failed before commit");
        granted = true;
        if (mode === "lost confirmation return") throw new Error("fixture lost confirmation return after commit");
      },
      async listManagedSessions(owner: string) {
        return (await inventory(owner)).map(session => pending && !granted ? { ...session, state: "unavailable" as const } : session);
      },
      async resume(id: string, owner: string, options?: { allowStopped?: boolean }) {
        assert.equal(options?.allowStopped, undefined);
        if (pending && !granted) throw new Error("fixture unconfirmed suspension is fenced");
        const result = await resume(id, owner); pending = false; granted = false; return result;
      },
    });
    try {
      await f.host.restore();
      await until(() => issued === 1 && f.host.workSnapshot().pendingLifecycle === 0);
      const succeeds = mode === "success" || mode === "lost confirmation return";
      if (succeeds) await until(async () => Boolean((await f.store.getBinding(f.binding.id))?.sleptAt));
      const trigger = await f.send();
      if (succeeds) {
        await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
        assert.equal(f.runtime.sentInputs.length, 1); assert.equal(f.runtime.resumes, 1);
      } else {
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(await f.store.getCursor(f.conversation.id, f.agent.id), 0);
        assert.deepEqual(f.runtime.sentInputs, []); assert.equal((await f.store.getBinding(f.binding.id))?.sleptAt, undefined);
      }
      assert.equal(confirmations, ["success", "failed confirmation", "lost confirmation return"].includes(mode) ? 1 : 0);
      assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.interrupts, 0); assert.deepEqual(f.runtime.forceStops, []);
    } finally { await f.close(); }
  });
}

test("idle confirmation requires current delivery ownership after the suspension return", async () => {
  const f = await queuedFixture({ idleMs: 100, idleIntervalMs: 10 });
  const suspend = f.runtime.suspend.bind(f.runtime), entered = gate(), returned = gate();
  let confirmations = 0;
  Object.assign(f.runtime, {
    async suspend(id: string, owner: string) { await suspend(id, owner); entered.release(); await returned.promise;
      return { sessionId: id, ownerId: owner, generation: "native-generation", receiptId: "private-receipt" }; },
    async confirmIdleSuspend() { confirmations++; },
  });
  try {
    await f.host.restore(); await entered.promise;
    const held = (await f.store.getBinding(f.binding.id))!;
    await f.store.releaseBindingLease(held.id, held.generation, held.leaseOwner!);
    assert.ok(await f.store.acquireBindingLease(held.id, "idle-confirmation-winner", new Date().toISOString(),
      new Date(Date.now() + 30_000).toISOString(), { generation: held.generation, state: "sleeping" }));
    returned.release();
    await until(() => f.host.workSnapshot().pendingLifecycle === 0);
    assert.equal(confirmations, 0);
    assert.equal((await f.store.getBinding(held.id))?.leaseOwner, "idle-confirmation-winner");
  } finally { returned.release(); await f.close(); }
});

test("retired-session cleanup discards suspension receipts without idle confirmation", async () => {
  const f = await fixture();
  const suspend = f.runtime.suspend.bind(f.runtime);
  let issued = 0, confirmations = 0;
  Object.assign(f.runtime, {
    async suspend(id: string, owner: string) { await suspend(id, owner); issued++;
      return { sessionId: id, ownerId: owner, generation: "retired-generation", receiptId: "retired-receipt" }; },
    async confirmIdleSuspend() { confirmations++; },
  });
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await until(() => issued === 1);
    assert.equal(confirmations, 0);
  } finally { await f.close(); }
});

for (const state of ["live", "sleeping", "disconnected"] as const) test(`computer sleep: expired ${state} route reconnects with its queued message intact`, async () => {
  let clockOffset = 0, subscriptions = 0;
  const f = await queuedFixture({ leaseMs: 120, now: () => new Date(Date.now() + clockOffset),
    ...(state === "sleeping" ? { idleMs: 30, idleIntervalMs: 10 } : {}) });
  exactQueuedTurns(f);
  const events = f.client.events.bind(f.client);
  f.client.events = (...args) => { subscriptions++; return events(...args); };
  try {
    await f.host.restore();
    if (state === "sleeping") await until(async () => (await f.store.getBinding(f.binding.id))?.state === "sleeping");
    const before = (await f.store.getBinding(f.binding.id))!;
    clockOffset = 60_000; // Simulate a process resuming after the delivery lease expired while asleep.
    assert.ok(before.leaseExpiresAt! < new Date(Date.now() + clockOffset).toISOString());
    if (state === "disconnected") await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    // No browser-send hint: durable catch-up must survive retirement and a fresh subscription.
    const trigger = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, to: [f.agent.id], body: "queued across computer sleep" });
    await until(async () => subscriptions >= 2 && await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    const current = (await f.store.getBinding(f.binding.id))!;
    assert.equal(current.runtimeSessionId, before.runtimeSessionId); assert.equal(current.generation, before.generation);
    assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.resumes, state === "live" ? 0 : 1);
    assert.equal(f.runtime.sentInputs.length, 1); assert.equal(f.runtime.interrupts, 0); assert.deepEqual(f.runtime.forceStops, []);
    assert.deepEqual((await f.client.listMessages(f.conversation.id)).filter(message => message.replyTo === trigger.id).map(message => message.body), ["one recovered reply"]);
  } finally { await f.close(); }
});

test("computer sleep: an accepted busy turn is reconciled without interruption or redispatch", async () => {
  let clockOffset = 0, dispatches = 0, subscriptions = 0;
  const f = await queuedFixture({ leaseMs: 120, now: () => new Date(Date.now() + clockOffset) });
  const finished = gate();
  let accepted: { id: string; status: "running" | "completed"; response?: { role: "assistant"; content: string } } | undefined;
  f.runtime.sendGate = finished;
  const events = f.client.events.bind(f.client);
  f.client.events = (...args) => { subscriptions++; return events(...args); };
  Object.assign(f.runtime, {
    async turn(_id: string, turnId: string) { if (accepted) assert.equal(turnId, accepted.id); return accepted; },
    async startTurn(id: string, turnId: string, input: string) {
      dispatches++;
      accepted = { id: turnId, status: "running" };
      void f.runtime.send(id, input).then(() => { accepted!.status = "completed"; accepted!.response = { role: "assistant", content: "original busy result" }; });
      return accepted;
    },
  });
  try {
    await f.host.restore();
    const trigger = await f.send();
    await until(() => dispatches === 1);
    clockOffset = 60_000;
    await until(() => !f.host.isAttached(f.conversation.id, f.agent.id));
    assert.equal(await f.runtime.status(f.binding.runtimeSessionId), "working");
    assert.equal(f.runtime.resumes, 0); assert.equal(f.runtime.interrupts, 0); assert.deepEqual(f.runtime.forceStops, []);
    finished.release();
    await until(async () => subscriptions >= 2 && await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(dispatches, 1); assert.equal(f.runtime.sentInputs.length, 1); assert.equal(f.runtime.starts, 1);
    assert.deepEqual((await f.client.listMessages(f.conversation.id)).filter(message => message.replyTo === trigger.id).map(message => message.body), ["original busy result"]);
  } finally { finished.release(); await f.close(); }
});

for (const change of ["Stop", "lease takeover"] as const) test(`idle wake: ${change} during inventory lookup cannot authorize a late resume`, { timeout: 10_000 }, async () => {
  const f = await queuedFixture({ idleMs: 30, idleIntervalMs: 10 });
  exactQueuedTurns(f);
  const observed = gate(), ack = gate();
  let stop: Promise<void> | undefined;
  try {
    await f.host.restore();
    await until(async () => (await f.store.getBinding(f.binding.id))?.state === "sleeping");
    const inventory = f.runtime.listManagedSessions.bind(f.runtime);
    f.runtime.listManagedSessions = async owner => {
      const sessions = await inventory(owner);
      if ((await f.store.getBinding(f.binding.id))?.state === "waking") { observed.release(); await ack.promise; }
      return sessions;
    };
    const trigger = await f.send();
    await observed.promise;
    if (change === "Stop") {
      stop = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
      await until(() => f.runtime.forceStops.length === 1);
    } else {
      const held = (await f.store.getBinding(f.binding.id))!;
      await f.store.releaseBindingLease(held.id, held.generation, held.leaseOwner!);
      assert.ok(await f.store.acquireBindingLease(held.id, "wake-winner", new Date().toISOString(),
        new Date(Date.now() + 30_000).toISOString(), { generation: held.generation, state: "waking" }));
    }
    ack.release();
    if (stop) await stop;
    await until(() => f.host.workSnapshot().activeTurns === 0);
    assert.equal(f.runtime.resumes, 0); assert.equal(f.runtime.starts, 1); assert.deepEqual(f.runtime.sentInputs, []);
    const current = (await f.store.getBinding(f.binding.id))!;
    if (change === "Stop") assert.equal(current.state, "paused");
    else {
      assert.equal(current.leaseOwner, "wake-winner");
      assert.ok(await f.store.getCursor(f.conversation.id, f.agent.id) < trigger.sequence);
    }
  } finally { ack.release(); await stop?.catch(() => {}); await f.close(); }
});

for (const mode of ["live", "suspended", "lost while attached"] as const) {
  test(`queued recovery: ${mode} reconnects the exact session and answers once`, async () => {
    const f = await queuedFixture();
    try {
      const { runtimeSessionId: id, runtimeOwnerId: owner } = f.binding;
      if (mode === "lost while attached") await f.host.restore();
      if (mode !== "live") await f.runtime.suspend(id, owner!);
      const resume = f.runtime.resume.bind(f.runtime);
      let attempts = 0;
      f.runtime.resume = async (session, actor, options?: { allowStopped?: boolean }) => {
        assert.equal(options?.allowStopped, undefined);
        assert.equal(session, id); assert.equal(actor, owner);
        if (++attempts === 1) throw new Error("temporary disconnect");
        return resume(session, actor);
      };
      let connects = 0;
      Object.assign(f.runtime, {
        async connectManaged(session: string, ownerId: string) { connects++; return { id: session, ownerId }; },
        async turn(session: string) { if (await f.runtime.status(session) === "offline") throw new Error("disconnected"); },
        async startTurn(session: string, turnId: string, input: string) {
          await f.runtime.send(session, input);
          return { id: turnId, input, status: "completed", response: { role: "assistant", content: "answered once" } };
        },
      });
      const trigger = await f.send();
      assert.equal((await f.send()).id, trigger.id);
      await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
      assert.deepEqual(f.runtime.sentInputs.map(call => call.id), [id]);
      assert.equal(attempts, mode === "live" ? 0 : 2);
      if (mode === "live") assert.equal(connects, 1);
      assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.interrupts, 0); assert.deepEqual(f.runtime.forceStops, []);
      assert.equal((await f.store.getBinding(f.binding.id))?.generation, f.binding.generation);
      assert.deepEqual((await f.client.listMessages(f.conversation.id)).filter(m => m.replyTo === trigger.id).map(m => m.body), ["answered once"]);
    } finally { await f.close(); }
  });
}

test("queued recovery: a busy worker finishes before the queued message without interruption", async () => {
  const f = await queuedFixture();
  try {
    const id = f.binding.runtimeSessionId;
    f.runtime.setWorking(id);
    let working = true, checks = 0;
    f.runtime.status = async () => { checks++; return working ? "working" : "idle"; };
    await f.send();
    await until(() => checks >= 2);
    assert.equal(f.runtime.sentInputs.length, 0);
    working = false;
    await until(() => f.runtime.sentInputs.length === 1);
    assert.equal(f.runtime.resumes, 0); assert.equal(f.runtime.interrupts, 0); assert.deepEqual(f.runtime.forceStops, []);
  } finally { await f.close(); }
});

test("queued recovery: a lost dispatch acknowledgement reconciles the original turn without a resume", async () => {
  const f = await queuedFixture();
  try {
    await f.host.restore();
    let accepted: string | undefined;
    Object.assign(f.runtime, {
      async turn(id: string, turnId: string) {
        if (!accepted) return undefined;
        assert.equal(turnId, accepted);
        f.runtime.unreachable.delete(id);
        return { id: turnId, status: "completed", response: { role: "assistant", content: "original answer" } };
      },
      async startTurn(id: string, turnId: string, input: string) {
        accepted = turnId;
        await f.runtime.send(id, input);
        f.runtime.unreachable.add(id);
        throw new Error("lost acknowledgement");
      },
    });
    const trigger = await f.send();
    await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(f.runtime.resumes, 0); assert.equal(f.runtime.sentInputs.length, 1);
    assert.deepEqual((await f.client.listMessages(f.conversation.id)).filter(m => m.replyTo === trigger.id).map(m => m.body), ["original answer"]);
  } finally { await f.close(); }
});

test("queued recovery: a delayed renewal success cannot authorize resume after takeover", { timeout: 5000 }, async () => {
  const f = await queuedFixture();
  const ack = gate(), renewed = gate(), retired = gate();
  const renew = f.store.renewBindingLease.bind(f.store), release = f.store.releaseBindingLease.bind(f.store);
  try {
    await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    f.store.renewBindingLease = async (...args) => {
      const ok = await renew(...args);
      if (ok) { renewed.release(); await ack.promise; }
      return ok;
    };
    f.store.releaseBindingLease = async (...args) => { await release(...args); retired.release(); };
    await f.send();
    await renewed.promise;
    const held = (await f.store.getBinding(f.binding.id))!;
    await release(held.id, held.generation, held.leaseOwner!);
    assert.ok(await f.store.acquireBindingLease(held.id, "winner", new Date().toISOString(),
      new Date(Date.now() + 30_000).toISOString(), { generation: held.generation, state: held.state }));
    ack.release();
    await retired.promise;
    assert.equal(f.runtime.resumes, 0);
    assert.equal((await f.store.getBinding(held.id))?.leaseOwner, "winner");
    assert.equal(await f.store.getCursor(f.conversation.id, f.agent.id), 0);
    assert.deepEqual(f.runtime.sentInputs, []);
  } finally { ack.release(); await f.close(); }
});

test("queued recovery: a competing lease prevents resume and cursor advancement", async () => {
  const f = await queuedFixture();
  try {
    await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    assert.ok(await f.store.acquireBindingLease(f.binding.id, "other-host", new Date().toISOString(), new Date(Date.now() + 30_000).toISOString()));
    await f.send();
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal((await f.store.getBinding(f.binding.id))?.leaseOwner, "other-host");
    assert.equal(f.runtime.resumes, 0); assert.equal(f.runtime.starts, 1); assert.deepEqual(f.runtime.sentInputs, []);
    assert.equal(await f.store.getCursor(f.conversation.id, f.agent.id), 0);
  } finally { await f.close(); }
});

test("queued recovery: startup cannot resume an offline binding leased to a different host", async () => {
  const f = await queuedFixture();
  try {
    const { id, generation, runtimeSessionId, runtimeOwnerId } = f.binding;
    await f.runtime.suspend(runtimeSessionId, runtimeOwnerId!);
    const now = new Date().toISOString();
    assert.ok(await f.store.acquireBindingLease(id, "other-host", now, new Date(Date.now() + 30_000).toISOString()));
    assert.ok(await f.store.updateBindingState(id, generation, "other-host", "offline", undefined, now, "connected"));
    await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, to: [f.agent.id], body: "waiting" });
    await f.host.restore();
    assert.equal(f.runtime.resumes, 0); assert.deepEqual(f.runtime.sentInputs, []);
    assert.equal((await f.store.getBinding(id))?.leaseOwner, "other-host");
  } finally { await f.close(); }
});

test("queued recovery: a saved message survives a failed same-session resume on host startup", async () => {
  const f = await queuedFixture();
  try {
    await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    const trigger = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, to: [f.agent.id], body: "waiting" });
    f.runtime.resumeFailure = true;
    await f.host.restore();
    assert.equal(f.runtime.resumes, 1);
    f.runtime.resumeFailure = false;
    await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(f.runtime.resumes, 2); assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.sentInputs.length, 1);
  } finally { await f.close(); }
});

test("queued recovery: exhausted attempts leave the original request pending without replacing or resending", async () => {
  const f = await queuedFixture();
  try {
    await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    f.runtime.resumeFailure = true;
    const trigger = await f.send();
    await until(() => f.runtime.resumes === 3);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(f.runtime.resumes, 3); assert.equal(f.runtime.starts, 1);
    assert.equal(await f.store.getCursor(f.conversation.id, f.agent.id), 0);
    assert.deepEqual(f.runtime.sentInputs, []);
    f.runtime.resumeFailure = false;
    await f.host.reconnectConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await until(async () => await f.store.getCursor(f.conversation.id, f.agent.id) >= trigger.sequence);
    assert.equal(f.runtime.sentInputs.length, 1);
  } finally { await f.close(); }
});

test("queued recovery: Stop during backoff wins and a saved send cannot undo it", async () => {
  const f = await queuedFixture();
  try {
    await f.runtime.suspend(f.binding.runtimeSessionId, f.binding.runtimeOwnerId!);
    f.runtime.resumeFailure = true;
    await f.send();
    await until(() => f.runtime.resumes === 1);
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
    f.runtime.resumeFailure = false;
    await f.send();
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await f.store.getBinding(f.binding.id))?.state, "paused");
    assert.equal(f.runtime.resumes, 1); assert.equal(f.runtime.starts, 1); assert.deepEqual(f.runtime.sentInputs, []);
  } finally { await f.close(); }
});

test("startup retains an unavailable owned session instead of silently creating a replacement", async () => {
  const f = await fixture();
  let restored: LocalAgentHost | undefined;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    await f.host.close();
    const now = new Date().toISOString();
    assert.ok(await f.store.acquireBindingLease(original.id, "fixture-offline", now, new Date(Date.now() + 30_000).toISOString()));
    assert.ok(await f.store.updateBindingState(original.id, original.generation, "fixture-offline", "offline", original.lastVerifiedAt, now));
    await f.store.releaseBindingLease(original.id, original.generation, "fixture-offline");
    f.runtime.listManagedSessions = async ownerId => [{ id: original.runtimeSessionId, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }];
    restored = new LocalAgentHost({ client: f.client, store: f.store, runtimes: { fake: f.runtime }, autoResumeOfflineAgents: true });
    await restored.restore();
    const current = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    assert.equal(current.runtimeSessionId, original.runtimeSessionId); assert.equal(current.generation, original.generation); assert.equal(current.state, "offline");
    assert.equal(restored.isAttached(f.conversation.id, f.agent.id), false);
    assert.equal(f.runtime.starts, 1); assert.deepEqual(f.runtime.destructions, []);
    assert.equal((await f.store.listSessionHistory(f.conversation.id, f.agent.id)).length, 1);
  } finally { await restored?.close(); await f.close(); }
});

for (const persistent of [false, true]) {
  test(`explicit Runtime recovery handles uncertain sleeping bindings without status, preserving binding and activation (persistent=${persistent})`, async () => {
    const collector = new LifecycleCollector();
    const databaseDirectory = await mkdtemp(join(tmpdir(), "channels-recovery-db-"));
    const store = persistent ? await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(databaseDirectory, "relay.db")) }) : new InMemoryRelayBindingStore();
    const f = await fixture(collector, store);
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
      const original = (await store.listConversationBindings(f.conversation.id))[0]!;
      await f.useDiagnostics(collector);
      const now = new Date().toISOString();
      assert.ok(await store.acquireBindingLease(original.id, "fixture-recovery", now, new Date(Date.now() + 30_000).toISOString()));
      assert.ok(await store.updateBindingState(original.id, original.generation, "fixture-recovery", "sleeping", original.lastVerifiedAt, now));
      await store.releaseBindingLease(original.id, original.generation, "fixture-recovery");
      f.runtime.status = async () => { throw new Error("PRIVATE_STATUS_TIMEOUT"); };
      const service = new LocalControlService({ conversations: f.client, bindings: store, runtimes: { fake: f.runtime }, lifecycle: f.host });
      const status = await service.conversationAgent(f.conversation.id, f.agent.id);
      assert.equal(status.state, "uncertain"); assert.equal(status.capabilities.recover, true);
      assert.equal(status.capabilities.stop, false); assert.equal(status.capabilities.replace, false);
      await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
      assert.equal((await store.getBinding(original.id))?.state, "paused");
      assert.equal(f.runtime.resumes, 0);
      f.runtime.status = async () => "idle";
      await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
      const recovered = (await store.getBinding(original.id))!;
      assert.equal(recovered.state, "connected"); assert.equal(recovered.id, original.id);
      assert.equal(recovered.generation, original.generation);
      assert.equal(recovered.runtimeSessionId, original.runtimeSessionId);
      assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.resumes, 1);
      assert.deepEqual(f.runtime.forceStops, [original.runtimeSessionId, original.runtimeSessionId]);
      const history = await store.listSessionHistory(f.conversation.id, f.agent.id);
      assert.equal(history.length, 1); assert.equal(history[0]?.contextMode, "fresh");
      assert.ok(collector.operations.some(operation => operation.action === "runtime_stop" && operation.outcome === "succeeded"));
      assert.ok(collector.operations.some(operation => operation.action === "runtime_restart" && operation.outcome === "succeeded"));
    } finally { await f.close(); await rm(databaseDirectory, { recursive: true, force: true }); }
  });
}

test("unconfirmed Runtime shutdown remains durably fenced across host restart; an explicit retry can recover", async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const target = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.forceStopFailure = true;
    await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true), error =>
      error instanceof LocalConfigurationRequestError && error.actionOutcome === "unconfirmed" && !error.message.includes("SECRET"));
    assert.equal((await f.store.getBinding(target.id))?.state, "stopping");
    assert.equal(f.runtime.resumes, 0); assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
    await f.useDiagnostics(); await f.host.restore();
    assert.equal(f.runtime.resumes, 0); assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
    f.runtime.forceStopFailure = false;
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    assert.equal((await f.store.getBinding(target.id))?.state, "connected");
    assert.equal(f.runtime.resumes, 1);
    f.runtime.resumeFailure = true;
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    assert.equal((await f.store.getBinding(target.id))?.state, "connected");
    assert.equal((await f.store.getBinding(target.id))?.generation, target.generation + 1);
    assert.equal(f.runtime.starts, 2);
  } finally { await f.close(); }
});

for (const persistent of [false, true]) {
  test(`restart replaces an unusable session without losing its Conversation or Fresh boundary (persistent=${persistent})`, async () => {
    const databaseDirectory = await mkdtemp(join(tmpdir(), "channels-replacement-recovery-"));
    const store = persistent ? await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(databaseDirectory, "relay.db")) }) : new InMemoryRelayBindingStore();
    const collector = new LifecycleCollector();
    const f = await fixture(collector, store);
    try {
      const configuration = new LocalAgentHostConfiguration({ client: f.client, store });
      const instructions = await configuration.createAuthoredDocument(f.workspace.id, f.owner.id, { kind: "instructions", content: "PINNED_INSTRUCTIONS_V1" });
      await configuration.updateAuthoredDocument(f.workspace.id, instructions.id, f.owner.id, { action: "publish", expectedVersion: 1 });
      await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "EXCLUDED_BEFORE_FRESH" });
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
      const original = (await store.listConversationBindings(f.conversation.id))[0]!;
      await f.useDiagnostics(collector);
      await configuration.updateAuthoredDocument(f.workspace.id, instructions.id, f.owner.id, { action: "save", expectedVersion: 2, content: "PENDING_INSTRUCTIONS_V2" });
      await configuration.updateAuthoredDocument(f.workspace.id, instructions.id, f.owner.id, { action: "publish", expectedVersion: 3 });
      await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "RECENT_PUBLIC_DECISION" });
      const before = await f.client.listMessages(f.conversation.id);
      const inventory = f.runtime.listManagedSessions.bind(f.runtime);
      f.runtime.getManagedSession = async (id, ownerId) => id === original.runtimeSessionId
        ? { id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }
        : (await inventory(ownerId)).find(session => session.id === id);
      f.runtime.listManagedSessions = async () => { throw new Error("Inventory must not run"); };
      await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
      const recovered = (await store.getBinding(original.id))!;
      assert.equal(recovered.state, "connected");
      assert.equal(recovered.conversationId, original.conversationId);
      assert.equal(recovered.generation, original.generation + 1);
      assert.notEqual(recovered.runtimeSessionId, original.runtimeSessionId);
      assert.equal(f.runtime.starts, 2, "No extra summarizer session is needed");
      assert.deepEqual(f.runtime.forceStops, [original.runtimeSessionId, original.runtimeSessionId]);
      assert.deepEqual(f.runtime.destructions, [], "The original transcript is retained");
      assert.match(f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "", /RECENT_PUBLIC_DECISION/);
      assert.match(f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "", /PINNED_INSTRUCTIONS_V1/);
      assert.doesNotMatch(f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "", /PENDING_INSTRUCTIONS_V2/);
      assert.doesNotMatch(f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "", /EXCLUDED_BEFORE_FRESH/);
      const after = await f.client.listMessages(f.conversation.id);
      assert.deepEqual(after, before.map(message => message.body === "RECENT_PUBLIC_DECISION"
        ? { ...message, delivery: { ...message.delivery!, state: "sealed", editable: false } } : message));
      assert.equal(before.at(-1)?.delivery?.state, "pending");
      assert.equal(after.at(-1)?.delivery?.state, "sealed", "Replacement context seals the admitted revision");
      assert.equal(await store.getCursor(f.conversation.id, f.agent.id), before.at(-1)?.sequence);
      assert.deepEqual(f.runtime.sentInputs, [], "Historical triggers must not be replayed");
      const history = await store.listSessionHistory(f.conversation.id, f.agent.id);
      assert.equal(history.length, 2);
      assert.ok(history.every(record => record.contextMode === "fresh"));
      assert.ok(history.every(record => record.authoredContext?.documents[0]?.revision === 1));
      const retired = history.find(record => record.bindingGeneration === original.generation)!;
      assert.equal(retired.state, "retired"); assert.equal(retired.retentionStatus, "retained");
      assert.equal(retired.cleanupStatus, "succeeded");
      const operation = collector.operations.filter(item => item.action === "runtime_restart").at(-1)!;
      assert.equal(operation.outcome, "succeeded");
      assert.equal(operation.correlations.targetBinding?.generation, recovered.generation);
      assert.ok(operation.events.some(([stage, result, details]) => stage === "resume_requested" && result === "failed" && details?.reasonCode === "session_transcript_invalid"));
    } finally { await f.close(); await rm(databaseDirectory, { recursive: true, force: true }); }
  });
}

for (const persistent of [false, true]) {
  test(`recovery commits its no-replay boundary before fallible cleanup bookkeeping (persistent=${persistent})`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "recovery-commit-fault-"));
    const store = persistent ? await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "relay.db")) }) : new InMemoryRelayBindingStore();
    const f = await fixture(undefined, store);
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      const original = (await store.listConversationBindings(f.conversation.id))[0]!;
      await f.useDiagnostics();
      let capturedSequence = 0;
      f.runtime.resume = async () => {
        capturedSequence = (await f.client.postMessage(f.conversation.id, {
          participantId: f.owner.id, body: "@builder ALREADY_CAPTURED_RECOVERY_COMMAND",
        })).sequence;
        throw new Error("Saved session cannot resume");
      };
      const record = store.recordSessionCleanupAttempt.bind(store);
      let fail = true;
      store.recordSessionCleanupAttempt = async input => {
        if (fail && input.outcome === "succeeded") { fail = false; throw new Error("Cleanup write failed"); }
        await record(input);
      };
      await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true));
      assert.equal((await store.getBinding(original.id))?.generation, original.generation + 1);
      assert.ok(capturedSequence > 0);
      assert.ok(await store.getCursor(f.conversation.id, f.agent.id) >= capturedSequence,
        "The no-replay boundary must survive failure immediately after replacement commit");
      await f.host.restore();
      assert.deepEqual(f.runtime.sentInputs, [], "Restore must not execute a captured historical command");
    } finally { await f.close(); await rm(directory, { recursive: true, force: true }); }
  });

  test(`recovery excludes another host until replacement commits (persistent=${persistent})`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "recovery-host-race-"));
    const url = localRelayLibSqlUrl(join(directory, "relay.db"));
    const store = persistent ? await DrizzleLibSqlRelayStorage.open({ url }) : new InMemoryRelayBindingStore();
    const f = await fixture(undefined, store);
    const competingStore = persistent ? await DrizzleLibSqlRelayStorage.open({ url }) : store;
    const other = new LocalAgentHost({ client: f.client, store: competingStore, runtimes: { fake: f.runtime } });
    const resumeEntered = gate();
    const releaseResume = gate();
    let competingStart: Promise<unknown> | undefined;
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      const original = (await store.listConversationBindings(f.conversation.id))[0]!;
      await f.useDiagnostics();
      const resume = f.runtime.resume.bind(f.runtime);
      let competitor = false;
      f.runtime.resume = async (...args) => {
        if (!competitor) { f.runtime.resumes++; throw new Error("Resume failed"); }
        resumeEntered.release();
        await releaseResume.promise;
        return resume(...args);
      };
      const start = f.runtime.startManaged.bind(f.runtime);
      f.runtime.startManaged = async (...args) => {
        const session = await start(...args);
        await assert.rejects(other.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true), /owned by another recovery/);
        await assert.rejects(other.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id), /recovery is in progress/);
        await assert.rejects(other.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id), /recovery is in progress/);
        competitor = true;
        competingStart = other.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
        await Promise.race([resumeEntered.promise, competingStart.then(() => undefined, () => undefined)]);
        return session;
      };
      await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
      releaseResume.release();
      await Promise.allSettled([competingStart]);
      const replacement = (await store.getBinding(original.id))!;
      assert.equal(replacement.state, "connected");
      assert.equal(replacement.generation, original.generation + 1);
      assert.equal(await f.runtime.status(replacement.runtimeSessionId), "idle");
      assert.equal(await f.runtime.status(original.runtimeSessionId), "offline",
        "A competing Start must not resurrect the retired worker during replacement launch");
      assert.equal(f.runtime.resumes, 1, "Only the recovery owner's failed resume may run");
    } finally {
      releaseResume.release(); await Promise.allSettled([competingStart]);
      await other.close(); if (persistent) await competingStore.close?.();
      await f.close(); await rm(directory, { recursive: true, force: true });
    }
  });
}

test("restart never replaces while a late resume worker cannot be confirmed stopped", async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.resumeFailure = true;
    const stop = f.runtime.forceStopManaged.bind(f.runtime);
    f.runtime.forceStopManaged = async (...args) => {
      if (f.runtime.forceStops.length === 1) {
        f.runtime.forceStops.push(args[0]);
        throw new Error("Unconfirmed late worker");
      }
      await stop(...args);
    };
    await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true));
    assert.equal(f.runtime.starts, 1); assert.equal(f.runtime.forceStops.length, 2);
    assert.equal((await f.store.getBinding(original.id))?.generation, original.generation);
    assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
  } finally { await f.close(); }
});

test("a timed-out resume must settle and its late worker must stop before replacement launches", async () => {
  const f = await fixture();
  const delayedResume = gate();
  const secondStop = gate();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.useDiagnostics(undefined, 5);
    const resume = f.runtime.resume.bind(f.runtime);
    let resumeFinished!: () => void;
    const finished = new Promise<void>(resolve => { resumeFinished = resolve; });
    f.runtime.resume = async (...args) => {
      await delayedResume.promise;
      const result = await resume(...args);
      resumeFinished();
      return result;
    };
    const stop = f.runtime.forceStopManaged.bind(f.runtime);
    let stops = 0;
    f.runtime.forceStopManaged = async (...args) => {
      if (++stops === 2) {
        secondStop.release();
        await finished; // Models Runtime's lifecycle serialization behind the pending resume.
      }
      await stop(...args);
    };
    const recovering = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    await secondStop.promise;
    assert.equal(f.runtime.starts, 1, "The late writer has not yet stopped");
    delayedResume.release();
    await recovering;
    assert.equal(f.runtime.resumes, 1);
    assert.equal(f.runtime.forceStops.length, 2);
    assert.equal(f.runtime.starts, 2);
    assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), true);
  } finally { delayedResume.release(); await f.close(); }
});

for (const contextMode of ["with_context", "fresh"] as const) {
  test(`recovery preserves immutable thread background and excludes later parent context (${contextMode})`, async () => {
    const f = await fixture();
    try {
      const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "INHERITED_THREAD_ROOT" });
      const thread = await f.client.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
      await f.host.startConversationAgent(thread.id, f.agent.id, f.owner.id, contextMode);
      const original = (await f.store.listConversationBindings(thread.id))[0]!;
      await f.useDiagnostics();
      await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "EXCLUDED_LATER_PARENT_DISCUSSION" });
      await f.client.postMessage(thread.id, { participantId: f.owner.id, body: "THREAD_RECOVERY_DECISION" });
      const inventory = f.runtime.listManagedSessions.bind(f.runtime);
      f.runtime.getManagedSession = async (id, ownerId) => id === original.runtimeSessionId
        ? { id, ownerId, state: "unavailable", unavailableReason: "session_transcript_invalid" }
        : (await inventory(ownerId)).find(session => session.id === id);
      await f.host.recoverConversationAgent(thread.id, f.agent.id, f.owner.id, true);
      const prompt = f.runtime.startConfigs.at(-1)?.appendSystemPrompt ?? "";
      assert.match(prompt, /THREAD_RECOVERY_DECISION/);
      assert.doesNotMatch(prompt, /EXCLUDED_LATER_PARENT_DISCUSSION/);
      if (contextMode === "fresh") assert.doesNotMatch(prompt, /INHERITED_THREAD_ROOT/);
      else assert.match(prompt, /INHERITED_THREAD_ROOT/);
      assert.equal((await f.store.listConversationBindings(f.conversation.id)).length, 0);
    } finally { await f.close(); }
  });
}

test("replacement rechecks authority after its asynchronous launch and cleans up an uncommitted worker", async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.resumeFailure = true;
    const successor = await f.client.createIdentity({ type: "human", displayName: "Successor" });
    await f.client.addWorkspaceMember(f.workspace.id, { identityId: successor.id, mentionHandle: "successor", accessRole: "owner" });
    const start = f.runtime.startManaged.bind(f.runtime);
    f.runtime.startManaged = async (...args) => {
      const session = await start(...args);
      await f.client.updateWorkspaceMember(f.workspace.id, f.owner.id, { actorIdentityId: successor.id, accessRole: "member" });
      return session;
    };
    await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true), /owner or admin/);
    assert.equal((await f.store.getBinding(original.id))?.generation, original.generation);
    assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
    assert.equal(await f.runtime.status("fake-session-2"), "offline");
  } finally { await f.close(); }
});

for (const state of ["starting", "running"] as const) {
  test(`Runtime Stop shuts down an uncertain ${state} focused task without admitting Restart`, async () => {
    const f = await fixture();
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
      const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Verify selected behavior" });
      const child = await f.client.createFocusedTask(f.conversation.id, {
        actorIdentityId: f.owner.id, agentIdentityId: f.agent.id, rootMessageId: root.id,
        requestId: `focused-stop-${state}-0001`,
        title: "Verify",
      });
      await f.client.transitionFocusedTask(child.id, { actorIdentityId: f.owner.id, expectedStates: ["pending"], state });
      const session = await f.runtime.startManaged({ cwd: f.directory }, original.runtimeOwnerId!);
      const target = { ...original, id: "uncertain-task-binding", conversationId: child.id, runtimeSessionId: session.id, state: "stopping" as const,
        leaseOwner: undefined, leaseExpiresAt: undefined };
      await f.store.putBinding(target);
      f.runtime.unreachable.add(target.runtimeSessionId);

      await assert.rejects(f.host.recoverConversationAgent(child.id, f.agent.id, f.owner.id, true), /Focused task is running or closed/);
      await assert.rejects(f.host.recoverConversationAgent(child.id, f.agent.id, f.agent.id, false), /owner or admin/);
      assert.equal(f.runtime.forceStops.length, 0);

      await f.host.recoverConversationAgent(child.id, f.agent.id, f.owner.id, false);
      const stopped = await f.store.getBinding(target.id);
      assert.equal(stopped?.state, "paused");
      assert.equal(stopped?.generation, target.generation);
      assert.equal(stopped?.runtimeSessionId, target.runtimeSessionId);
      assert.deepEqual(f.runtime.forceStops, [target.runtimeSessionId]);
      assert.equal(await f.runtime.status(target.runtimeSessionId), "offline");
      assert.equal(f.runtime.resumes, 0);
      assert.equal(f.runtime.starts, 2);
      assert.equal(f.host.isAttached(child.id, f.agent.id), false);
      assert.equal((await f.client.getConversation(child.id)).thread?.task?.state, state);

      await f.client.updateConversationLifecycle(f.conversation.id, { actorIdentityId: f.owner.id, state: "settled" });
      await assert.rejects(f.host.recoverConversationAgent(child.id, f.agent.id, f.owner.id, false), /not active/);
      assert.equal(f.runtime.forceStops.length, 1);
    } finally { await f.close(); }
  });
}

test("Runtime recovery stops an active turn before resuming and rejects unauthorized or archived requests", async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    f.runtime.sendGate = gate();
    await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "@builder work" });
    await until(() => (f.host.agentWorkSnapshot(f.conversation.id, f.agent.id)?.activeTurns ?? 0) > 0);
    f.runtime.forceStopGate = gate();
    const recovering = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    await until(() => f.runtime.forceStops.length === 1);
    assert.equal(f.runtime.resumes, 0);
    const target = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    assert.equal(target.state, "stopping");
    f.runtime.forceStopGate.release(); await recovering;
    assert.equal(f.runtime.resumes, 1); assert.equal(f.runtime.interrupts, 0);
    await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.agent.id, true), /owner or admin/);
    assert.equal(f.runtime.forceStops.length, 1);
    await f.client.updateConversationLifecycle(f.conversation.id, { actorIdentityId: f.owner.id, state: "settled" });
    await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true), /not active/);
    assert.equal(f.runtime.forceStops.length, 1);
  } finally { f.runtime.forceStopGate?.release(); await f.close(); }
});

test("recovery rechecks authority after shutdown and never attaches a changed generation", async () => {
  for (const revoke of [false, true]) {
    const f = await fixture();
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      const target = (await f.store.listConversationBindings(f.conversation.id))[0]!;
      if (revoke) {
        const successor = await f.client.createIdentity({ type: "human", displayName: "Successor" });
        await f.client.addWorkspaceMember(f.workspace.id, { identityId: successor.id, mentionHandle: "successor", accessRole: "owner" });
        const stop = f.runtime.forceStopManaged.bind(f.runtime);
        f.runtime.forceStopManaged = async (...args) => {
          await stop(...args);
          await f.client.updateWorkspaceMember(f.workspace.id, f.owner.id, { actorIdentityId: successor.id, accessRole: "member" });
        };
      } else {
        const stop = f.runtime.forceStopManaged.bind(f.runtime);
        f.runtime.forceStopManaged = async (...args) => {
          await stop(...args);
          await f.store.disableBinding(target.id, target.generation, new Date().toISOString());
        };
      }
      await assert.rejects(f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true));
      assert.equal(f.runtime.resumes, 0); assert.equal(f.runtime.starts, 1);
      assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
    } finally { await f.close(); }
  }
});

async function bulkFixture(diagnostics: LifecycleDiagnostics | undefined, count = 5) {
  const f = await fixture(diagnostics);
  const agents = [f.agent];
  const config = (await f.store.getAgentConfig("fixture-config"))!;
  for (let index = 1; index < count; index++) {
    const agent = await f.client.createIdentity({ type: "agent", displayName: `Worker ${index}` });
    await f.client.addWorkspaceMember(f.workspace.id, { identityId: agent.id, mentionHandle: `worker${index}` });
    await f.store.putAgentConfig({ ...config, id: `config-${index}`, agentIdentityId: agent.id });
    agents.push(agent);
  }
  const conversation = await f.client.createConversation({ workspaceId: f.workspace.id, participantIds: [f.owner.id, ...agents.map(({ id }) => id)] });
  return { f, agents, conversation };
}

for (const mode of ["fresh", "with_context"] as const) {
  test(`bulk session replacement preserves bound, paused and unbound modes with partial skips (${mode})`, async () => {
    const collector = new LifecycleCollector();
    const { f, agents, conversation } = await bulkFixture(collector, 5);
    try {
      const root = await f.client.postMessage(conversation.id, { participantId: f.owner.id, body: "BULK_INHERITED_PARENT_CONTEXT" });
      const thread = await f.client.createThread(conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
      for (const agent of agents.slice(0, 3)) await f.host.startConversationAgent(thread.id, agent.id, f.owner.id);
      await f.host.stopConversationAgent(thread.id, agents[1]!.id, f.owner.id);
      const previous = await f.store.listConversationBindings(thread.id);
      f.runtime.setWorking(previous.find(binding => binding.agentIdentityId === agents[2]!.id)!.runtimeSessionId);
      const unconfigured = (await f.store.getWorkspaceAgentConfig(f.workspace.id, agents[4]!.id))!;
      await f.store.putAgentConfig({ ...unconfigured, status: "disabled" });
      const head = await f.client.postMessage(thread.id, { participantId: f.owner.id, body: "BEFORE_BULK_BOUNDARY", to: [] });
      const results = await f.host.replaceAllConversationAgents(thread.id, f.owner.id, mode);
      assert.deepEqual(results, [
        { identityId: agents[0]!.id, outcome: "started" },
        { identityId: agents[1]!.id, outcome: "started" },
        { identityId: agents[2]!.id, outcome: "skipped", reason: "busy" },
        { identityId: agents[3]!.id, outcome: "started" },
        { identityId: agents[4]!.id, outcome: "skipped", reason: "unconfigured" },
      ]);
      assert.equal(f.runtime.resumes, 0, "paused targets receive a new session, never resume");
      const bindings = await f.store.listConversationBindings(thread.id);
      for (const index of [0, 1, 3]) {
        const binding = bindings.find(item => item.agentIdentityId === agents[index]!.id)!;
        assert.notEqual(binding.runtimeSessionId, previous.find(item => item.agentIdentityId === agents[index]!.id)?.runtimeSessionId);
        const activation = (await f.store.getSessionInspectionRecords(f.workspace.id, thread.id, agents[index]!.id)).activation!;
        assert.equal(activation.contextMode, mode);
        assert.ok(activation.conversationSequenceAtActivation! >= head.sequence);
        const config = f.runtime.startConfigs[Number(binding.runtimeSessionId.split("-").at(-1)) - 1]!;
        if (mode === "fresh") assert.doesNotMatch(config.appendSystemPrompt ?? "", /BULK_INHERITED_PARENT_CONTEXT/);
        else assert.match(config.appendSystemPrompt ?? "", /BULK_INHERITED_PARENT_CONTEXT/);
      }
      const active = bindings.find(item => item.agentIdentityId === agents[0]!.id)!;
      await f.client.postMessage(thread.id, { participantId: f.owner.id, body: "AFTER_BULK_BOUNDARY", to: [agents[0]!.id] });
      await until(() => f.runtime.sentInputs.some(input => input.id === active.runtimeSessionId && input.input.includes("AFTER_BULK_BOUNDARY")));
      if (mode === "fresh") {
        const input = f.runtime.sentInputs.find(input => input.id === active.runtimeSessionId && input.input.includes("AFTER_BULK_BOUNDARY"))!;
        assert.doesNotMatch(input.input, /BULK_INHERITED_PARENT_CONTEXT|BEFORE_BULK_BOUNDARY/);
      }
      assert.equal((await f.store.listConversationBindings(conversation.id)).length, 0, "bulk scope never includes the parent");
      const aggregate = collector.operations.find(operation => operation.action === (mode === "fresh" ? "bulk_replace_fresh" : "bulk_replace"))!;
      assert.equal(aggregate.bulk?.completed, 5);
      assert.equal(aggregate.bulk?.started, 3);
      assert.equal(collector.operations.filter(operation => operation.parentOperationId === aggregate.operationId).length, 5);
    } finally { await f.close(); }
  });
}

test("bulk session replacement reports post-fence launch failure as uncertain, never safe failed-target retry", async () => {
  const { f, agents, conversation } = await bulkFixture(undefined, 1);
  try {
    await f.host.startConversationAgent(conversation.id, agents[0]!.id, f.owner.id);
    f.runtime.start = async () => { throw new Error("PRIVATE_LAUNCH_FAILURE"); };
    const results = await f.host.replaceAllConversationAgents(conversation.id, f.owner.id, "fresh");
    assert.deepEqual(results, [{ identityId: agents[0]!.id, outcome: "skipped", reason: "uncertain" }]);
    assert.doesNotMatch(JSON.stringify(results), /PRIVATE/);
    assert.equal(f.runtime.starts, 1);
  } finally { await f.close(); }
});

test("bulk session replacement retains the no-binding snapshot fence", async () => {
  const { f, agents, conversation } = await bulkFixture(undefined, 1);
  try {
    const internals = f.host as unknown as { bulkTargets(conversationId: string, actorId: string): Promise<unknown> };
    const discover = internals.bulkTargets.bind(f.host);
    internals.bulkTargets = async (...args) => {
      const targets = await discover(...args);
      await f.host.startConversationAgent(conversation.id, agents[0]!.id, f.owner.id);
      return targets;
    };
    const results = await f.host.replaceAllConversationAgents(conversation.id, f.owner.id, "fresh");
    assert.deepEqual(results, [{ identityId: agents[0]!.id, outcome: "skipped", reason: "uncertain" }]);
    assert.equal(f.runtime.starts, 1);
  } finally { await f.close(); }
});

test("bulk session replacement does not replace a newer binding generation", async () => {
  const { f, agents, conversation } = await bulkFixture(undefined, 1);
  try {
    await f.host.startConversationAgent(conversation.id, agents[0]!.id, f.owner.id);
    const internals = f.host as unknown as { bulkTargets(conversationId: string, actorId: string): Promise<unknown> };
    const discover = internals.bulkTargets.bind(f.host);
    internals.bulkTargets = async (...args) => {
      const targets = await discover(...args);
      await f.host.replaceConversationAgent(conversation.id, agents[0]!.id, f.owner.id, "fresh");
      return targets;
    };
    assert.deepEqual(await f.host.replaceAllConversationAgents(conversation.id, f.owner.id, "fresh"),
      [{ identityId: agents[0]!.id, outcome: "skipped", reason: "uncertain" }]);
    assert.equal(f.runtime.starts, 2, "only the initial and intervening sessions were launched");
  } finally { await f.close(); }
});

test("actual host restoration wires managed message trails through the existing journal worker without changing public chat", async () => {
  const f = await fixture();
  const recorder = new DiagnosticRecorder({ path: join(f.directory, "diagnostics.db") });
  try {
    const messages = f.runtime.messages.bind(f.runtime); f.runtime.messages = async id => [...await messages(id)];
    await until(() => recorder.available); await f.useDiagnostics(recorder);
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const trigger = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "@builder SECRET_MESSAGE" });
    const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    const scope = { ...f.scope, bindingId: binding.id, generation: binding.generation, adapter: binding.runtimeAdapter, sessionId: binding.runtimeSessionId, ownerId: binding.runtimeOwnerId! };
    await until(async () => (await recorder.deliveryHistory(scope)).trails[0]?.outcome === "delivered");
    const history = await recorder.deliveryHistory(scope), detail = await recorder.deliveryDetail(scope, history.trails[0]!.trailId);
    assert.equal(detail?.triggerSequence, trigger.sequence); assert.ok(detail?.events.some(event => event.stage === "response_committed"));
    assert.ok(detail?.events.some(event => event.stage === "cursor_committed")); assert.ok(!detail?.events.some(event => event.stage === "runtime_accepted"), "legacy callback is not recoverable acceptance evidence");
    assert.doesNotMatch(JSON.stringify(detail), /SECRET_MESSAGE|fixture response|sessionId|bindingId|ownerId/);
    const chat = await f.client.listMessages(f.conversation.id); assert.equal(chat.length, 2); assert.equal(chat[1]?.body, "fixture response");
    assert.ok((await recorder.history(f.scope)).operations.length > 0, "lifecycle history remains separate and available");
  } finally { await f.host.close(); await recorder.close(); await f.close(); }
});

test("bulk diagnostics preserve three workers, ordered results, exact resume children and explicit idle skips", async () => {
  const collector = new LifecycleCollector();
  const { f, agents, conversation } = await bulkFixture(collector, 6);
  const launch = gate();
  let active = 0, maximum = 0;
  const start = f.runtime.startManaged.bind(f.runtime);
  f.runtime.startManaged = async (...args) => {
    active++; maximum = Math.max(maximum, active);
    try { await launch.promise; return await start(...args); } finally { active--; }
  };
  let starting: ReturnType<typeof f.host.startAllConversationAgents> | undefined;
  try {
    starting = f.host.startAllConversationAgents(conversation.id, f.owner.id);
    await until(() => active === 3);
    const parent = collector.operations.find(({ action }) => action === "bulk_start")!;
    assert.equal(parent.outcome, "pending"); assert.equal(parent.bulk?.completed, 0);
    assert.equal(parent.scope.participantIdentityId, f.owner.id);
    launch.release();
    const results = await starting;
    assert.equal(maximum, 3);
    assert.deepEqual(results.map(({ identityId }) => identityId), conversation.participants.filter(({ type }) => type === "agent").map(({ id }) => id));
    assert.ok(results.every(({ outcome }) => outcome === "started"));
    assert.deepEqual(parent.bulk, { targets: 6, completed: 6, started: 6, stopped: 0, skipped: 0, failed: 0, unknown: 0, childrenUnrecorded: 0 });
    assert.equal(parent.outcome, "succeeded");
    const children = collector.operations.filter(({ parentOperationId }) => parentOperationId === parent.operationId);
    assert.equal(children.length, 6);
    assert.ok(children.every(({ bulkTarget, requestDisposition }) => bulkTarget?.outcome === "started" && requestDisposition === "not_applicable"));
    await f.host.stopAllConversationAgents(conversation.id, f.owner.id);
    assert.equal(collector.operations.find(({ action }) => action === "bulk_stop")?.bulk?.stopped, 6);
    const before = await f.store.listConversationBindings(conversation.id);
    await f.host.startAllConversationAgents(conversation.id, f.owner.id);
    const resumeParent = collector.operations.filter(({ action }) => action === "bulk_start")[1]!;
    const resumes = collector.operations.filter(({ parentOperationId }) => parentOperationId === resumeParent.operationId);
    assert.equal(resumes.length, 6);
    assert.ok(resumes.every(({ action, correlations }) => action === "resume" && before.some(({ id, generation }) => id === correlations.sourceBinding?.id && generation === correlations.sourceBinding.generation)));
    await f.host.startAllConversationAgents(conversation.id, f.owner.id);
    const skipParent = collector.operations.filter(({ action }) => action === "bulk_start")[2]!;
    assert.equal(skipParent.bulk?.skipped, 6);
    assert.ok(collector.operations.filter(({ parentOperationId }) => parentOperationId === skipParent.operationId)
      .every(({ bulkTarget }) => bulkTarget?.outcome === "skipped" && bulkTarget.reason === "already_idle"));
    assert.equal(f.runtime.starts, agents.length); assert.equal(f.runtime.interrupts, 0);
  } finally { launch.release(); await starting?.catch(() => undefined); await f.close(); }
});

test("bulk acceptance retains failed, skipped and unknown child results without exposing raw errors", async () => {
  const collector = new LifecycleCollector();
  const { f, agents, conversation } = await bulkFixture(collector);
  try {
    await f.host.startConversationAgent(conversation.id, agents[0]!.id, f.owner.id);
    await f.store.putAgentConfig({ ...(await f.store.getAgentConfig("config-1"))!, status: "disabled" });
    await f.store.putAgentConfig({ ...(await f.store.getAgentConfig("config-2"))!, personaPrompt: "fixture-failure" });
    await f.host.startConversationAgent(conversation.id, agents[4]!.id, f.owner.id);
    const stopping = (await f.store.listConversationBindings(conversation.id)).find(({ agentIdentityId }) => agentIdentityId === agents[4]!.id)!;
    assert.ok(stopping.state === "connected");
    await f.store.beginStopBinding(stopping.id, stopping.generation, stopping.state, new Date().toISOString());
    const start = f.runtime.startManaged.bind(f.runtime);
    f.runtime.startManaged = async (config, ownerId) => {
      if (config.appendSystemPrompt?.includes("fixture-failure")) throw new Error("SECRET_BULK_RUNTIME_ERROR");
      return start(config, ownerId);
    };
    const results = await f.host.startAllConversationAgents(conversation.id, f.owner.id);
    assert.equal(results.filter(({ outcome }) => outcome === "started").length, 1);
    assert.equal(results.filter(({ outcome }) => outcome === "failed").length, 1);
    const parent = collector.operations.find(({ action }) => action === "bulk_start")!;
    assert.equal(parent.requestDisposition, "handler_returned"); assert.equal(parent.outcome, "unknown");
    assert.deepEqual(parent.bulk, { targets: 5, completed: 5, started: 1, stopped: 0, skipped: 3, failed: 1, unknown: 2, childrenUnrecorded: 0 });
    const children = collector.operations.filter(({ parentOperationId }) => parentOperationId === parent.operationId);
    assert.equal(children.length, 5);
    assert.ok(children.some(({ outcome, bulkTarget }) => outcome === "failed" && bulkTarget?.outcome === "skipped" && bulkTarget.reason === "unconfigured"));
    assert.ok(children.some(({ outcome, bulkTarget }) => outcome === "unknown" && bulkTarget?.outcome === "failed"));
    assert.ok(!JSON.stringify(collector.operations).includes("SECRET_BULK_RUNTIME_ERROR"));
    const length = collector.operations.length;
    await assert.rejects(f.host.startAllConversationAgents(conversation.id, agents[0]!.id), /owner or admin/);
    assert.equal(collector.operations.length, length, "unauthorized requests never create parents or children");
  } finally { await f.close(); }
});

test("empty bulk target snapshots close truthfully without launching a runtime", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    const empty = await f.client.createConversation({ workspaceId: f.workspace.id, participantIds: [f.owner.id] });
    assert.deepEqual(await f.host.startAllConversationAgents(empty.id, f.owner.id), []);
    const parent = collector.operations[0]!;
    assert.equal(collector.operations.length, 1); assert.equal(parent.outcome, "succeeded");
    assert.equal(parent.bulk?.targets, 0); assert.equal(parent.bulk?.completed, 0);
    assert.equal(f.runtime.starts, 0);
  } finally { await f.close(); }
});

test("bulk child observations preserve the original no-binding snapshot guard", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    type Target = { identityId: string; binding?: Awaited<ReturnType<typeof f.store.getBinding>>; duplicate: boolean };
    const internals = f.host as unknown as { bulkTargets(conversationId: string, actorId: string): Promise<{ workspaceId: string; targets: Target[] }> };
    const discover = internals.bulkTargets.bind(f.host);
    internals.bulkTargets = async (...args) => {
      const snapshot = await discover(...args);
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      return snapshot;
    };
    assert.deepEqual(await f.host.startAllConversationAgents(f.conversation.id, f.owner.id), [{ identityId: f.agent.id, outcome: "skipped", reason: "uncertain" }]);
    const parent = collector.operations.find(({ action }) => action === "bulk_start")!;
    const child = collector.operations.find(({ parentOperationId }) => parentOperationId === parent.operationId)!;
    assert.equal(child.outcome, "unknown"); assert.equal(child.correlations.sourceBinding, undefined);
    assert.deepEqual(child.bulkTarget, { outcome: "skipped", reason: "uncertain" });
    assert.equal(f.runtime.starts, 1);
  } finally { await f.close(); }
});

test("bulk parent counts disclose diagnostic saturation without slowing or rejecting target starts", async () => {
  const { f, conversation } = await bulkFixture(undefined, 3);
  class QueueWorker extends EventEmitter {
    packets: Array<{ type: string; epoch: string; record?: import("@minu/channels-relay").DiagnosticRecord }> = [];
    postMessage(packet: QueueWorker["packets"][number]) { this.packets.push(structuredClone(packet)); if (packet.type === "close") this.emit("message", { type: "closed", epoch: packet.epoch }); }
    unref() {}
    async terminate() { return 0; }
  }
  const worker = new QueueWorker();
  const recorder = new DiagnosticRecorder({ path: join(f.directory, "unused.db"), workerFactory: () => worker as unknown as Worker });
  try {
    for (let index = 0; index < 126; index++) recorder.begin(f.scope, "cleanup");
    await f.useDiagnostics(recorder);
    assert.ok((await f.host.startAllConversationAgents(conversation.id, f.owner.id)).every(({ outcome }) => outcome === "started"));
    worker.emit("message", { type: "ready", epoch: recorder.epoch });
    for (let index = 0; index < worker.packets.length; index++) {
      const packet = worker.packets[index]!;
      if (packet.record) worker.emit("message", { type: "written", epoch: recorder.epoch, id: packet.record.operationId, revision: packet.record.revision });
    }
    const parent = worker.packets.find(({ record }) => record?.action === "bulk_start")!.record!;
    assert.equal(parent.bulk?.completed, 3); assert.equal(parent.bulk?.started, 3);
    assert.equal(parent.bulk?.childrenUnrecorded, 2); assert.equal(parent.recordingGap, true);
    assert.equal(parent.outcome, "succeeded"); assert.equal(f.runtime.starts, 3);
  } finally { await f.close(); await recorder.close(); }
});

test("lifecycle observations preserve exact start/resume/replacement generations and skip idle interrupts", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    const start = collector.operations.find(({ action }) => action === "start")!;
    assert.equal(start.outcome, "succeeded");
    assert.deepEqual(start.correlations.targetBinding, { id: original.id, generation: original.generation });
    assert.ok(start.events.some(([stage, result]) => stage === "binding_committed" && result === "confirmed"));
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const stop = collector.operations.find(({ action }) => action === "stop")!;
    assert.equal(stop.outcome, "succeeded");
    assert.equal(stop.requestDisposition, "handler_returned");
    assert.ok(stop.events.some(([stage, result, extra]) => stage === "interrupt_requested" && result === "skipped" && extra?.reasonCode === "not_required"));
    assert.ok(!stop.events.some(([stage, result]) => stage === "interrupt_acknowledged" && result === "confirmed"));
    assert.equal(f.runtime.interrupts, 0);
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    assert.equal(f.runtime.starts, 1);
    assert.equal(collector.operations.find(({ action }) => action === "resume")?.outcome, "succeeded");
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    const replacement = collector.operations.find(({ action }) => action === "replace_fresh")!;
    assert.equal(replacement.outcome, "succeeded");
    assert.deepEqual(replacement.correlations.sourceBinding, { id: original.id, generation: original.generation });
    assert.deepEqual(replacement.correlations.targetBinding, { id: original.id, generation: original.generation + 1 });
    assert.ok(replacement.events.some(([stage, result, extra]) => stage === "handoff_prepared" && result === "skipped" && extra?.reasonCode === "fresh_context"));
    assert.equal(f.runtime.starts, 2);
    const cleanup = collector.operations.find(({ action }) => action === "cleanup")!;
    assert.equal(cleanup.outcome, "succeeded");
    assert.equal(cleanup.relatedOperationId, replacement.operationId);
    assert.deepEqual(cleanup.correlations.sourceBinding, replacement.correlations.sourceBinding);
    await f.useDiagnostics(collector);
    await f.host.reconnectConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const reconnect = collector.operations.find(({ action }) => action === "reconnect")!;
    assert.equal(reconnect.outcome, "succeeded");
    assert.deepEqual(reconnect.correlations.sourceBinding, replacement.correlations.targetBinding);
    assert.equal(f.runtime.starts, 2, "reconnect must not launch another session");
  } finally { await f.close(); }
});

test("cleanup failure is separate from replacement success, and restart retries use only the exact cleanup job", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    const suspend = f.runtime.suspend.bind(f.runtime);
    f.runtime.suspend = async () => { throw new Error("SECRET_CLEANUP_ERROR"); };
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    const replacement = collector.operations.find(({ action }) => action === "replace_fresh")!;
    const failed = collector.operations.find(({ action }) => action === "cleanup")!;
    assert.equal(replacement.outcome, "succeeded");
    assert.equal(failed.outcome, "unknown");
    assert.equal(failed.relatedOperationId, replacement.operationId);
    assert.deepEqual(failed.correlations.sourceBinding, { id: original.id, generation: original.generation });
    assert.ok(!JSON.stringify(failed).includes("SECRET_CLEANUP_ERROR"));
    const job = (await f.store.listSessionHistory(f.conversation.id, f.agent.id)).find(({ bindingGeneration }) => bindingGeneration === original.generation)!;
    f.runtime.suspend = suspend;
    await f.useDiagnostics(collector);
    await f.host.restore();
    await until(() => collector.operations.some(({ action, outcome, correlations }) => action === "cleanup" && outcome === "succeeded" && correlations.cleanupHistoryId === job.id));
    const retry = collector.operations.find(({ correlations }) => correlations.cleanupHistoryId === job.id)!;
    assert.equal(retry.relatedOperationId, undefined, "do not reconstruct an origin by time or current binding");
    assert.deepEqual(retry.correlations.sourceBinding, { id: original.id, generation: original.generation });
    assert.equal(f.runtime.destructions.includes("fake-session-2"), false);
  } finally { await f.close(); }
});

test("an uncertain Stop retains confirmed fencing without inventing pause or interruption success", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.setWorking(original.runtimeSessionId); f.runtime.interruptFailure = true;
    await assert.rejects(f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id), /held stopped/);
    const stop = collector.operations.find(({ action }) => action === "stop")!;
    assert.equal(stop.outcome, "unknown"); assert.equal(stop.requestDisposition, "handler_failed");
    assert.ok(stop.events.some(([stage, result]) => stage === "delivery_fenced" && result === "confirmed"));
    assert.ok(!stop.events.some(([stage, result]) => (stage === "pause_committed" || stage === "interrupt_acknowledged") && result === "confirmed"));
    assert.equal((await f.store.getBinding(original.id))?.state, "stopping");
    assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
    assert.ok(!JSON.stringify(stop).includes("SECRET_RAW_RUNTIME_ERROR"));
  } finally { await f.close(); }
});

test("committed replacement with unavailable attachment is unknown, not rolled back or reported successful", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    const acquire = f.store.acquireBindingLease.bind(f.store);
    f.store.acquireBindingLease = async (...args) => args[4]?.generation === original.generation + 1 ? undefined : acquire(...args);
    await assert.rejects(f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh"), /could not be attached/);
    const replacement = collector.operations.find(({ action }) => action === "replace_fresh")!;
    assert.equal(replacement.outcome, "unknown");
    assert.ok(replacement.events.some(([stage, result]) => stage === "binding_committed" && result === "confirmed"));
    assert.ok(!replacement.events.some(([stage, result]) => stage === "route_attached" && result === "confirmed"));
    assert.equal((await f.store.getBinding(original.id))?.generation, original.generation + 1);
    assert.equal(f.runtime.destructions.includes("fake-session-2"), false);
  } finally { await f.close(); }
});

test("Cancel handler return and idle status do not complete cancellation before acknowledgment; competing Stop shares one interrupt", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  let stopping: Promise<void> | undefined;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    assert.deepEqual(f.host.activeConversationIds(), []);
    const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.sendGate = gate(); f.runtime.interruptGate = gate();
    const trigger = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "@builder hold this turn" });
    await until(async () => await f.runtime.status(binding.runtimeSessionId) === "working");
    assert.deepEqual(f.host.activeConversationIds(), [f.conversation.id]);
    await f.host.cancelCurrentConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const cancel = collector.operations.find(({ action }) => action === "cancel_current")!;
    assert.equal(cancel.outcome, "pending"); assert.equal(cancel.requestDisposition, "handler_returned");
    assert.equal(await f.runtime.status(binding.runtimeSessionId), "idle");
    assert.deepEqual(f.host.activeConversationIds(), [f.conversation.id], "Cancellation stays active until acknowledged");
    assert.deepEqual(cancel.correlations.sourceBinding, { id: binding.id, generation: binding.generation });
    assert.deepEqual(cancel.correlations.trigger, { messageId: trigger.id, sequence: trigger.sequence });
    await f.host.cancelCurrentConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const duplicate = collector.operations.filter(({ action }) => action === "cancel_current")[1]!;
    assert.equal(duplicate.outcome, "unknown");
    assert.ok(duplicate.events.some(([, result, extra]) => result === "skipped" && extra?.reasonCode === "already_requested"));
    stopping = f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await until(() => collector.operations.some(({ action, events }) => action === "stop" && events.some(([stage, result]) => stage === "delivery_fenced" && result === "confirmed")));
    assert.equal(cancel.outcome, "pending"); assert.equal(f.runtime.interrupts, 1);
    f.runtime.interruptGate.release(); await stopping;
    assert.deepEqual(f.host.activeConversationIds(), []);
    assert.equal(cancel.outcome, "succeeded");
    assert.equal(collector.operations.find(({ action }) => action === "stop")?.outcome, "succeeded");
    assert.equal(f.runtime.interrupts, 1);
  } finally { f.runtime.sendGate?.release(); f.runtime.interruptGate?.release(); await stopping?.catch(() => undefined); await f.close(); }
});

test("lost Cancel acknowledgment remains unknown and never records false turn settlement", async () => {
  const collector = new LifecycleCollector();
  const f = await fixture(collector);
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.sendGate = gate(); f.runtime.interruptFailure = true;
    await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "@builder hold" });
    await until(async () => await f.runtime.status(binding.runtimeSessionId) === "working");
    await f.host.cancelCurrentConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const cancel = collector.operations.find(({ action }) => action === "cancel_current")!;
    await until(() => cancel.outcome === "unknown");
    assert.equal(cancel.requestDisposition, "handler_returned");
    assert.ok(cancel.events.some(([stage, result]) => stage === "interrupt_acknowledged" && result === "unknown"));
    assert.ok(!cancel.events.some(([stage, result]) => stage === "turn_settled" && result === "confirmed"));
    await f.host.cancelCurrentConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    assert.equal(f.runtime.interrupts, 1);
    assert.equal(f.host.activity(f.conversation.id, f.agent.id)?.phase, "canceling");
  } finally { await f.close(); }
});

test("missing, throwing, stalled and saturated diagnostics do not change lifecycle outcomes", { timeout: 15_000 }, async () => {
  for (const mode of ["missing", "factory", "callbacks", "stalled", "saturated"] as const) {
    const f = await fixture();
    let recorder: DiagnosticRecorder | undefined;
    try {
      let diagnostics: LifecycleDiagnostics | undefined;
      if (mode === "factory") diagnostics = { begin() { throw new Error("private observer error"); } };
      if (mode === "callbacks") { const collector = new LifecycleCollector(); collector.throwObservations = true; diagnostics = collector; }
      if (mode === "stalled" || mode === "saturated") {
        recorder = new DiagnosticRecorder({ path: join(f.directory, "unused.db"), workerFactory: () => ({
          on() { return this; }, unref() {}, postMessage() {}, async terminate() { return 0; },
        }) as unknown as Worker });
        diagnostics = recorder;
        if (mode === "saturated") for (let i = 0; i < 128; i++) recorder.begin(f.scope, "cleanup");
      }
      await f.useDiagnostics(diagnostics);
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
      assert.deepEqual(await f.host.stopAllConversationAgents(f.conversation.id, f.owner.id), [{ identityId: f.agent.id, outcome: "stopped" }], mode);
      assert.deepEqual(await f.host.startAllConversationAgents(f.conversation.id, f.owner.id), [{ identityId: f.agent.id, outcome: "started" }], mode);
      assert.equal((await f.store.listConversationBindings(f.conversation.id))[0]?.generation, 2, mode);
      assert.equal(f.runtime.starts, 2, mode);
      if (mode === "saturated") assert.equal(recorder?.recordingGap, true);
    } finally { await f.close(); await recorder?.close(); }
  }
});

test("real worker records lifecycle outcomes and daemon journal failure cannot prevent authorized Start/Stop", { timeout: 15_000 }, async () => {
  for (const broken of [false, true]) {
    const f = await fixture();
    let daemon: Awaited<ReturnType<typeof createLocalControlDaemon>> | undefined;
    try {
      const path = join(f.directory, "relay.db");
      const store = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(path) });
      await store.putWorkspaceConfig((await f.store.getWorkspaceConfig(f.workspace.id))!);
      await store.putAgentConfig((await f.store.getAgentConfig("fixture-config"))!);
      await store.close();
      if (broken) await writeFile(join(f.directory, "agent-diagnostics.db"), "corrupt journal fixture", { mode: 0o600 });
      daemon = await createLocalControlDaemon({ currentHumanIdentityId: f.owner.id, conversationsEndpoint: f.server.endpoint,
        conversationsServiceToken: f.server.serviceToken, relayDatabasePath: path, runtimes: { fake: f.runtime }, port: 0, webUrl: "http://127.0.0.1:5174/" });
      await until(() => broken ? daemon!.diagnosticsStatus().recordingGap : daemon!.diagnosticsStatus().available);
      const bootstrap = await fetch(daemon.issueBrowserLaunchUrl(), { redirect: "manual" });
      const cookie = bootstrap.headers.get("set-cookie")!.split(";", 1)[0]!;
      for (const action of ["start", "stop"]) {
        const response: Response = await fetch(`${daemon.endpoint}/local/conversations/${f.conversation.id}/agents/${f.agent.id}/${action}`, {
          method: "POST", headers: { cookie, origin: "http://127.0.0.1:5174" },
        });
        assert.equal(response.status, action === "start" ? 201 : 200, `${broken ? "broken" : "healthy"} journal ${action}`);
      }
      const diagnosticBase = `${daemon.endpoint}/local/conversations/${f.conversation.id}/agents/${f.agent.id}`;
      const readHeaders = { cookie, origin: "http://127.0.0.1:5174" };
      if (!broken) await until(async () => {
        const history = await (await fetch(`${diagnosticBase}/operations`, { headers: readHeaders })).json() as { operations: unknown[] };
        return history.operations.length === 2;
      });
      const publicHistory = await (await fetch(`${diagnosticBase}/operations`, { headers: readHeaders })).json() as {
        protocolVersion: number; coverage: string; operations: Array<{ operationId: string }>;
      };
      assert.equal(publicHistory.protocolVersion, 25);
      assert.equal(publicHistory.coverage, broken ? "unavailable" : "available");
      const selectedId = publicHistory.operations[0]?.operationId ?? "operation-unrecorded";
      const report = await fetch(`${diagnosticBase}/diagnostic-report?operationId=${selectedId}`, { headers: readHeaders });
      assert.equal(report.status, 200);
      assert.doesNotMatch(await report.text(), /runtimeSessionId|runtimeOwnerId|managedSessionId|recorderEpoch|SECRET/);
      await daemon.close(); daemon = undefined;
      if (broken) assert.equal(await readFile(join(f.directory, "agent-diagnostics.db"), "utf8"), "corrupt journal fixture");
      else {
        const journal = await DiagnosticJournal.open(join(f.directory, "agent-diagnostics.db"), "verification-epoch");
        try {
          const history = await journal.history(f.scope);
          assert.equal(history.operations.length, 2);
          assert.ok(history.operations.every(({ outcome, requestDisposition }) => outcome === "succeeded" && requestDisposition === "handler_returned"));
        } finally { await journal.close(); }
      }
      assert.equal(f.runtime.starts, 1);
    } finally { await daemon?.close(); await f.close(); }
  }
});


test("individual Stop leaves another participant usable through real host admission without bypassing Conversation fences", async () => {
  const { f, agents, conversation } = await bulkFixture(undefined, 2);
  const other = agents[1]!;
  const control = new LocalControlService({
    conversations: f.client, bindings: f.store, runtimes: { fake: f.runtime }, lifecycle: f.host,
    configuration: new LocalAgentHostConfiguration({ client: f.client, store: f.store }),
  });
  let stopping: ReturnType<typeof control.stopConversationAgent> | undefined;
  try {
    await f.host.startConversationAgent(conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(conversation.id))[0]!;
    f.runtime.setWorking(original.runtimeSessionId);
    f.runtime.interruptGate = gate();
    // The legacy and receipt APIs must share participant-scoped admission all
    // the way through the real host, not just a fake lifecycle port.
    stopping = control.stopConversationAgent(conversation.id, f.agent.id, f.owner.id);
    await until(() => f.runtime.interrupts === 1);
    await assert.rejects(control.submitAgentAction(conversation.id, f.owner.id,
      { requestId: "overlapping-stop", action: "stop", identityId: f.agent.id }), /already pending/);
    await assert.rejects(control.submitAgentAction(conversation.id, f.owner.id,
      { requestId: "overlapping-bulk", action: "stop-all" }), /already pending/);
    for (const action of ["start", "replace-fresh"] as const) {
      const requestId = `other-${action}`;
      await control.submitAgentAction(conversation.id, f.owner.id, { requestId, action, identityId: other.id });
      await until(async () => (await control.readAgentAction(conversation.id, f.owner.id, requestId)).state !== "pending");
      const receipt = await control.readAgentAction(conversation.id, f.owner.id, requestId);
      assert.equal(receipt.state, "succeeded", receipt.error);
      assert.equal(f.host.isAttached(conversation.id, other.id), true);
      assert.equal((await f.store.getBinding(original.id))!.state, "stopping");
    }
    const release = f.host.fenceConversationAdmission(conversation.id);
    try {
      await assert.rejects(control.startConversationAgent(conversation.id, other.id, f.owner.id), /Conversation lifecycle transition/);
    } finally { release(); }
    f.runtime.interruptGate.release();
    await stopping;
    const stopped = (await f.store.getBinding(original.id))!;
    assert.equal(stopped.state, "paused");
    assert.equal(stopped.generation, original.generation);
    assert.equal(stopped.runtimeSessionId, original.runtimeSessionId);
    assert.equal(f.host.isAttached(conversation.id, f.agent.id), false);
    assert.equal(f.host.isAttached(conversation.id, other.id), true);
  } finally { f.runtime.interruptGate?.release(); await stopping?.catch(() => undefined); await f.close(); }
});

test("Fresh-session rejection and post-commit uncertainty stay distinct without a diagnostic recorder", async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.setWorking(original.runtimeSessionId);
    await assert.rejects(f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh"),
      (error: unknown) => error instanceof LocalConfigurationRequestError && error.actionOutcome === "failed");
    assert.equal(f.runtime.starts, 1);
    assert.equal((await f.store.getBinding(original.id))!.generation, original.generation);
    await f.runtime.interrupt(original.runtimeSessionId);
    f.runtime.unreachable.add("fake-session-2");
    await assert.rejects(f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh"),
      (error: unknown) => error instanceof LocalConfigurationRequestError && error.actionOutcome === "unconfirmed");
    assert.equal(f.runtime.starts, 2);
    assert.equal((await f.store.getBinding(original.id))!.generation, original.generation + 1);
  } finally { await f.close(); }
});

test("requesting Fresh start for a paused participant never resumes its old transcript", async () => {
  const f = await fixture();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await assert.rejects(f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh"), /Fresh session replacement/);
    assert.equal(f.runtime.starts, 1);
    assert.equal((await f.store.listConversationBindings(f.conversation.id))[0]!.state, "paused");
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    assert.equal(f.runtime.starts, 2);
    assert.equal((await f.store.listSessionHistory(f.conversation.id, f.agent.id)).find(record => record.state === "active")!.contextMode, "fresh");
  } finally { await f.close(); }
});


for (const persistent of [false, true]) test(`an explicit Stop retry verifies the same fenced session without resuming or replacing it (${persistent ? "SQLite" : "memory"})`, async () => {
  const databaseDirectory = await mkdtemp(join(tmpdir(), "channels-stop-retry-"));
  const store = persistent ? await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(databaseDirectory, "relay.db")) }) : new InMemoryRelayBindingStore();
  const f = await fixture(undefined, store);
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const original = (await f.store.listConversationBindings(f.conversation.id))[0]!;
    f.runtime.setWorking(original.runtimeSessionId);
    f.runtime.interruptFailure = true;
    await assert.rejects(f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id),
      (error: unknown) => error instanceof LocalConfigurationRequestError && error.actionOutcome === "unconfirmed");
    assert.equal((await f.store.getBinding(original.id))!.state, "stopping");
    assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
    f.runtime.interruptFailure = false;
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const stopped = (await f.store.getBinding(original.id))!;
    assert.equal(stopped.state, "paused");
    assert.equal(stopped.generation, original.generation);
    assert.equal(stopped.runtimeSessionId, original.runtimeSessionId);
    assert.equal(f.runtime.starts, 1);
    assert.equal(f.runtime.interrupts, 2);
    assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), false);
  } finally { await f.close(); await rm(databaseDirectory, { recursive: true, force: true }); }
});

const sessionMarkerWindow = { fromSequence: 0, throughSequence: Number.MAX_SAFE_INTEGER, limit: 100 };
test("session marker deadline aborts stalled history before Runtime Stop and rejects late recording", async () => {
  const f = await fixture(), held = gate(), returned = gate();
  const list = f.client.listMessages.bind(f.client);
  let stopping: Promise<void> | undefined, signal: AbortSignal | undefined, inserts = 0;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const put = f.store.putSessionMarker.bind(f.store);
    f.store.putSessionMarker = async record => { inserts++; await put(record); };
    f.client.listMessages = async (id, options = {}) => {
      if (options.limit === 1) {
        signal = options.signal;
        await held.promise; // Deliberately ignores cancellation to exercise the late-result guard.
        returned.release();
      }
      return list(id, { ...options, signal: undefined });
    };
    stopping = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
    await until(() => f.runtime.forceStops.length === 1);
    assert.equal(signal?.aborted, true);
    await stopping;
    assert.equal((await f.store.listConversationBindings(f.conversation.id))[0]!.state, "paused");
    assert.equal(inserts, 0);
    held.release(); await returned.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(inserts, 0, "A late head response cannot start an insert after the deadline");
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.length, 1);
    assert.equal(f.runtime.forceStops.length, 1);
  } finally { held.release(); await stopping?.catch(() => {}); f.client.listMessages = list; await f.close(); }
});

test("session marker deadline lets Stop proceed while a late intent insert becomes unconfirmed", async () => {
  const f = await fixture(), held = gate();
  let stopping: Promise<void> | undefined;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const put = f.store.putSessionMarker.bind(f.store);
    f.store.putSessionMarker = async record => { await held.promise; await put(record); };
    stopping = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
    await until(() => f.runtime.forceStops.length === 1);
    await stopping;
    assert.equal((await f.store.listConversationBindings(f.conversation.id))[0]!.state, "paused");
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.length, 1);
    held.release();
    await until(async () => (await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.some(record => record.intent === "stop" && record.outcome === "unconfirmed"));
    const records = (await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.filter(record => record.intent === "stop");
    assert.equal(records.length, 1); assert.equal(records[0]!.effect, undefined); assert.equal(records[0]!.activation, undefined);
    assert.equal(f.runtime.forceStops.length, 1);
  } finally { held.release(); await stopping?.catch(() => {}); await f.close(); }
});

test("session marker completion deadline releases lifecycle handling without replaying a late proven write", async () => {
  const f = await fixture(), held = gate();
  let stopping: Promise<void> | undefined, completions = 0;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const finish = f.store.finishSessionMarker.bind(f.store);
    f.store.finishSessionMarker = async (...args) => { completions++; await held.promise; await finish(...args); };
    stopping = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
    await stopping;
    assert.equal((await f.store.listConversationBindings(f.conversation.id))[0]!.state, "paused");
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.find(record => record.intent === "stop")!.outcome, "pending");
    assert.equal(f.host.workSnapshot().pendingLifecycle, 0);
    held.release();
    await until(async () => (await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.some(record => record.intent === "stop" && record.outcome === "confirmed"));
    const record = (await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.find(record => record.intent === "stop")!;
    assert.equal(record.effect, "stopped"); assert.equal(completions, 1); assert.equal(f.runtime.forceStops.length, 1);
  } finally { held.release(); await stopping?.catch(() => {}); await f.close(); }
});

test("session marker bulk boundary deadline skips child history retries while preserving all pause results", async () => {
  const f = await fixture(), held = gate();
  const list = f.client.listMessages.bind(f.client);
  let stopping: ReturnType<LocalAgentHost["stopAllConversationAgents"]> | undefined, reads = 0;
  try {
    const other = await f.client.createIdentity({ type: "agent", displayName: "Other" });
    await f.client.addWorkspaceMember(f.workspace.id, { identityId: other.id, mentionHandle: "other" });
    await f.client.updateConversationParticipants(f.conversation.id, { actorIdentityId: f.owner.id, participantIds: [f.owner.id, f.agent.id, other.id], expectedRosterRevision: 1 });
    await f.store.putAgentConfig({ id: "other-config", workspaceId: f.workspace.id, agentIdentityId: other.id, runtimeAdapter: "fake", status: "active", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await f.host.startAllConversationAgents(f.conversation.id, f.owner.id);
    f.client.listMessages = async (id, options = {}) => {
      if (options.limit === 1) { reads++; await held.promise; }
      return list(id, { ...options, signal: undefined });
    };
    stopping = f.host.stopAllConversationAgents(f.conversation.id, f.owner.id);
    const results = await stopping;
    assert.equal(results.length, 2); assert.ok(results.every(result => result.outcome === "stopped"));
    assert.ok((await f.store.listConversationBindings(f.conversation.id)).every(binding => binding.state === "paused"));
    assert.equal(reads, 1, "Missing bulk boundary must not trigger one more head read per target");
    held.release(); await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.filter(record => record.intent === "pause").length, 0);
  } finally { held.release(); await stopping?.catch(() => {}); f.client.listMessages = list; await f.close(); }
});

test("session marker deadlines keep unfinished observation work bounded until physical settlement", async () => {
  const f = await fixture(), held = gate();
  const list = f.client.listMessages.bind(f.client);
  let reads = 0;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    f.client.listMessages = async (id, options = {}) => {
      if (options.limit === 1) { reads++; await held.promise; }
      return list(id, { ...options, signal: undefined });
    };
    for (const restart of [false, true, false, true]) await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, restart);
    assert.equal(reads, 3, "A timed-out read must keep its slot instead of allowing new unfinished I/O");
    assert.equal(f.runtime.forceStops.length, 4); assert.equal(f.runtime.resumes, 2);
    held.release(); await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.length, 1);
    f.client.listMessages = list;
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
    assert.ok((await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow)).markers.some(record => record.intent === "stop" && record.outcome === "confirmed"));
  } finally { held.release(); f.client.listMessages = list; await f.close(); }
});

test("session marker completion remains available when host close drains an admitted Runtime Stop", async () => {
  const f = await fixture();
  let stopping: Promise<void> | undefined, closing: Promise<void> | undefined;
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    f.runtime.forceStopGate = gate();
    stopping = f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, false);
    await until(() => f.runtime.forceStops.length === 1);
    closing = f.host.close();
    f.runtime.forceStopGate.release();
    await stopping; await closing;
    const record = (await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.find(record => record.intent === "stop")!;
    assert.equal(record.outcome, "confirmed"); assert.equal(record.effect, "stopped");
  } finally { f.runtime.forceStopGate?.release(); await stopping?.catch(() => {}); await closing?.catch(() => {}); await f.close(); }
});

for (const resumeSupported of [false, true]) {
  test(`session marker reconnect records actual resume result (resume supported=${resumeSupported})`, async () => {
    const f = await fixture();
    try {
      await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      await f.useDiagnostics(); // Detach routing, retaining the live worker and its exact session.
      const binding = (await f.store.listConversationBindings(f.conversation.id))[0]!, now = new Date().toISOString();
      assert.ok(await f.store.acquireBindingLease(binding.id, "fixture-offline", now, new Date(Date.now() + 30_000).toISOString()));
      assert.ok(await f.store.updateBindingState(binding.id, binding.generation, "fixture-offline", "offline", binding.lastVerifiedAt, now));
      await f.store.releaseBindingLease(binding.id, binding.generation, "fixture-offline");
      if (!resumeSupported) Object.defineProperty(f.runtime, "resume", { value: undefined, configurable: true });
      await f.host.reconnectConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
      assert.equal(f.host.isAttached(f.conversation.id, f.agent.id), true);
      assert.equal(f.runtime.resumes, resumeSupported ? 1 : 0); assert.equal(f.runtime.starts, 1);
      const record = (await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow)).markers.find(record => record.intent === "reconnect")!;
      assert.equal(record.outcome, "confirmed"); assert.equal(record.effect, resumeSupported ? "resumed" : "reconnected");
      assert.equal(f.runtime.sentInputs.length, 0);
    } finally { await f.close(); }
  });
}

test("session markers report only supplied public context and generated briefs, including inherited thread recovery", async () => {
  const f = await fixture();
  try {
    const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "PUBLIC_THREAD_ROOT", to: [] });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    let records = (await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow)).markers;
    assert.equal(records[0]!.context, "available", "Enabled public context is not a supplied snapshot");
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    records = (await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow)).markers;
    assert.equal(records[0]!.context, "included"); assert.equal(records[0]!.generatedBriefIncluded, true);
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /fixture response/);
    const config = (await f.store.getAgentConfig("fixture-config"))!;
    await f.store.putAgentConfig({ ...config, handoffSummaryTokens: 0, recentContextMessages: 0 });
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    records = (await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow)).markers;
    assert.equal(records[0]!.context, "available"); assert.equal(records[0]!.generatedBriefIncluded, false);
    const thread = await f.client.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
    await f.host.startConversationAgent(thread.id, f.agent.id, f.owner.id);
    f.runtime.resumeFailure = true;
    await f.host.recoverConversationAgent(thread.id, f.agent.id, f.owner.id, true);
    records = (await f.host.listConversationSessionMarkers(thread.id, f.owner.id, sessionMarkerWindow)).markers;
    assert.equal(records[0]!.effect, "recovered"); assert.equal(records[0]!.context, "included");
    assert.equal(records[0]!.generatedBriefIncluded, false, "Inherited snapshot is not a generated brief");
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /PUBLIC_THREAD_ROOT/);
    assert.equal(f.runtime.sentInputs.length, 1, "Only the existing optional summarizer makes a model turn");
    assert.doesNotMatch(JSON.stringify(records), /PUBLIC_THREAD_ROOT|fixture response|private/);
  } finally { await f.close(); }
});

test("session markers distinguish explicit resume, Fresh restart and recovery without creating messages or model turns", async () => {
  const f = await fixture();
  try {
    await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "PUBLIC_BEFORE_FRESH", to: [] });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.host.stopConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    assert.equal(f.runtime.starts, 1, "Explicit resume keeps the original session");
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    assert.equal(f.runtime.starts, 2);
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    assert.equal(f.runtime.starts, 2, "Successful worker restart resumes, never replaces");
    await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "PUBLIC_AFTER_FRESH", to: [] });
    f.runtime.resumeFailure = true;
    await f.host.recoverConversationAgent(f.conversation.id, f.agent.id, f.owner.id, true);
    assert.equal(f.runtime.starts, 3, "Confirmed resume failure can produce a distinct recovery session");
    const { markers, coverage } = await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow);
    assert.equal(markers.length, 6);
    assert.ok(markers.every(marker => marker.outcome === "confirmed"));
    assert.ok(markers.some(marker => marker.intent === "resume" && marker.effect === "resumed"));
    assert.ok(markers.some(marker => marker.intent === "fresh" && marker.context === "excluded" && marker.effect === "fresh"));
    assert.ok(markers.some(marker => marker.intent === "restart" && marker.effect === "resumed"));
    assert.ok(markers.some(marker => marker.intent === "restart" && marker.effect === "recovered" && marker.context === "included"));
    assert.equal(coverage.compaction, false); assert.equal(coverage.automaticTransitions, false);
    assert.equal((await f.client.listMessages(f.conversation.id)).length, 2);
    assert.equal(f.runtime.sentInputs.length, 0, "Markers never wake an agent or become prompts");
    assert.doesNotMatch(JSON.stringify(markers), /fake-session|runtimeOwnerId|bindingId|epoch|PUBLIC_BEFORE|PUBLIC_AFTER/);
    assert.doesNotMatch(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /PUBLIC_BEFORE_FRESH/);
    assert.match(f.runtime.startConfigs.at(-1)!.appendSystemPrompt!, /PUBLIC_AFTER_FRESH/);
  } finally { await f.close(); }
});

test("session marker reads preserve unknown orphaned intents and recover missed completion from exact activation facts", async () => {
  const f = await fixture();
  let reader: LocalAgentHost | undefined;
  try {
    const finish = f.store.finishSessionMarker.bind(f.store);
    f.store.finishSessionMarker = async () => { throw new Error("PRIVATE_OBSERVER_WRITE_ERROR"); };
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    const pending = (await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records[0]!;
    assert.equal(pending.outcome, "pending"); assert.ok(pending.activation);
    f.store.finishSessionMarker = finish;
    reader = new LocalAgentHost({ client: f.client, store: f.store, runtimes: { fake: f.runtime } });
    const starts = f.runtime.starts, resumes = f.runtime.resumes;
    const repaired = await reader.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow);
    assert.equal(repaired.markers[0]!.id, pending.id);
    assert.equal(repaired.markers[0]!.outcome, "confirmed");
    assert.equal(repaired.markers[0]!.effect, "fresh");
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records[0]!.outcome, "confirmed");
    assert.equal(f.runtime.starts, starts); assert.equal(f.runtime.resumes, resumes);
    const orphan = { ...pending, id: "orphan-marker", intent: "restart" as const, activation: undefined, effect: undefined, outcome: "pending" as const };
    await f.store.putSessionMarker(orphan);
    const history = await reader.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow);
    assert.equal(history.markers.find(marker => marker.id === orphan.id)!.outcome, "unconfirmed");
    assert.equal((await f.store.listSessionMarkers(f.conversation.id, sessionMarkerWindow)).records.find(marker => marker.id === orphan.id)!.outcome, "pending", "Read projection cannot manufacture restart completion");
  } finally { await reader?.close(); await f.close(); }
});

test("session markers are visible to current members, isolated from threads, and reauthorize after delayed reads", async () => {
  const f = await fixture();
  try {
    const member = await f.client.createIdentity({ type: "human", displayName: "Member" });
    await f.client.addWorkspaceMember(f.workspace.id, { identityId: member.id, mentionHandle: "member", accessRole: "member" });
    await f.client.updateConversationParticipants(f.conversation.id, { actorIdentityId: f.owner.id, participantIds: [f.owner.id, f.agent.id, member.id], expectedRosterRevision: 1 });
    const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "Thread root", to: [] });
    const thread = await f.client.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id);
    const visible = await f.host.listConversationSessionMarkers(f.conversation.id, member.id, sessionMarkerWindow);
    assert.equal(visible.markers.length, 1);
    assert.equal((await f.host.listConversationSessionMarkers(thread.id, member.id, sessionMarkerWindow)).markers.length, 0);
    const list = f.store.listSessionMarkers.bind(f.store);
    const held = gate(), entered = gate();
    f.store.listSessionMarkers = async (...args) => { const rows = await list(...args); entered.release(); await held.promise; return rows; };
    const reading = f.host.listConversationSessionMarkers(f.conversation.id, member.id, sessionMarkerWindow);
    await entered.promise;
    await f.client.updateConversationParticipants(f.conversation.id, { actorIdentityId: f.owner.id, participantIds: [f.owner.id, f.agent.id], expectedRosterRevision: 2 });
    held.release();
    await assert.rejects(reading, LocalConfigurationRequestError);
    f.store.listSessionMarkers = list;
    await assert.rejects(f.host.listConversationSessionMarkers(thread.id, member.id, sessionMarkerWindow), LocalConfigurationRequestError);
  } finally { await f.close(); }
});

test("session marker HTTP reads validate windows, redact private data and reject expired browser sessions after I/O", async () => {
  const f = await fixture();
  let controlServer: Awaited<ReturnType<typeof createLocalControlHttpServer>> | undefined;
  const held = gate();
  try {
    await f.host.startConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    await f.host.replaceConversationAgent(f.conversation.id, f.agent.id, f.owner.id, "fresh");
    const service = new LocalControlService({ conversations: f.client, bindings: f.store, runtimes: { fake: f.runtime }, lifecycle: f.host });
    let clock = Date.now();
    const sessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5174/", currentHumanIdentityId: f.owner.id, sessionTtlMs: 60_000, now: () => new Date(clock) });
    controlServer = await createLocalControlHttpServer({ service, browserSessions: sessions, allowedOrigins: [sessions.browserOrigin], port: 0 });
    const bootstrap = await fetch(sessions.issueLaunchUrl(controlServer.endpoint), { redirect: "manual" });
    const cookie = bootstrap.headers.get("set-cookie")!.split(";", 1)[0]!;
    const headers = { cookie, origin: sessions.browserOrigin };
    const path = `${controlServer.endpoint}/local/conversations/${f.conversation.id}/session-markers`;
    assert.equal((await fetch(path)).status, 401);
    const response = await fetch(`${path}?limit=1`, { headers });
    assert.equal(response.status, 200);
    const result = await response.json() as { markers: unknown[]; nextCursor: string };
    assert.equal(result.markers.length, 1); assert.ok(result.nextCursor);
    assert.doesNotMatch(JSON.stringify(result), /fake-session|runtimeOwnerId|bindingId|epoch|workspaceId|appendSystemPrompt/);
    const older = await fetch(`${path}?limit=1&cursor=${encodeURIComponent(result.nextCursor)}`, { headers });
    assert.equal(older.status, 200);
    assert.equal((await older.json() as { markers: unknown[] }).markers.length, 1);
    for (const query of ["limit=0", "limit=101", "fromSequence=2&throughSequence=1", "fromSequence=-1", "fromSequence=0&fromSequence=1",
      `cursor=${encodeURIComponent("null")}`, `cursor=${encodeURIComponent("[]")}`, "cursor=", "PRIVATE_PARAMETER=secret"]) {
      const rejected = await fetch(`${path}?${query}`, { headers });
      assert.equal(rejected.status, 400, query);
      assert.doesNotMatch(await rejected.text(), /PRIVATE_PARAMETER|secret/);
    }
    const list = f.store.listSessionMarkers.bind(f.store), entered = gate();
    f.store.listSessionMarkers = async (...args) => { const result = await list(...args); entered.release(); await held.promise; return result; };
    const pending = fetch(path, { headers });
    await entered.promise; clock += 60_001; held.release();
    assert.equal((await pending).status, 401);
    f.store.listSessionMarkers = list;
    assert.equal(f.runtime.sentInputs.length, 0);
  } finally { held.release(); await controlServer?.close(); await f.close(); }
});

test("session markers share one bulk boundary while retaining each target's activation facts", async () => {
  const f = await fixture();
  try {
    const other = await f.client.createIdentity({ type: "agent", displayName: "Other" });
    await f.client.addWorkspaceMember(f.workspace.id, { identityId: other.id, mentionHandle: "other" });
    await f.client.updateConversationParticipants(f.conversation.id, { actorIdentityId: f.owner.id, participantIds: [f.owner.id, f.agent.id, other.id], expectedRosterRevision: 1 });
    await f.store.putAgentConfig({ id: "other-config", workspaceId: f.workspace.id, agentIdentityId: other.id, runtimeAdapter: "fake", status: "active", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const root = await f.client.postMessage(f.conversation.id, { participantId: f.owner.id, body: "GROUP_CONTEXT", to: [] });
    const results = await f.host.replaceAllConversationAgents(f.conversation.id, f.owner.id, "fresh");
    assert.ok(results.every(result => result.outcome === "started"));
    const { markers } = await f.host.listConversationSessionMarkers(f.conversation.id, f.owner.id, sessionMarkerWindow);
    assert.equal(markers.length, 2); assert.ok(markers[0]!.groupId);
    assert.equal(markers[0]!.groupId, markers[1]!.groupId);
    assert.ok(markers.every(marker => marker.afterSequence === root.sequence && marker.context === "excluded" && marker.newSessionActivated));
    assert.equal((await f.client.listMessages(f.conversation.id)).length, 1);
    assert.equal(f.runtime.sentInputs.length, 0);
  } finally { await f.close(); }
});
