import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DrizzleLibSqlRelayStorage } from "@minu/channels-relay-storage-drizzle";
import type { RuntimeSessionHistoryOrigin } from "@minu/channels-relay";
import { deleteConversationSessions } from "../src/conversation-deletion.ts";

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "session-deletion-"));
  const store = await DrizzleLibSqlRelayStorage.open({ url: `file:${join(directory, "relay.db")}` });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  const now = new Date().toISOString();
  async function binding(id: string, conversationId = "parent", sessionId = id, origin: RuntimeSessionHistoryOrigin = "started", managed = true) {
    await store.putAgentConfig({ id: `config-${id}`, workspaceId: "workspace", agentIdentityId: id, status: "active", createdAt: now, updatedAt: now });
    await store.putBinding({ id, workspaceAgentConfigId: `config-${id}`, workspaceId: "workspace", conversationId, agentIdentityId: id,
      runtimeAdapter: "fake", runtimeSessionId: sessionId, ...(managed ? { runtimeOwnerId: "owner" } : {}), generation: 1,
      state: "connected", wakePolicy: "mentions", createdAt: now, updatedAt: now }, { origin });
    await store.pauseBinding(id, 1, 0, now);
  }
  const sessions = new Map<string, { id: string; ownerId: string; state: "active" | "suspended" | "unavailable" }>();
  const destroyed: string[] = [];
  const runtime = {
    async status() { return "idle" as const; },
    async getManagedSession(id: string, ownerId: string) { const value = sessions.get(id); return value?.ownerId === ownerId ? value : undefined; },
    async destroy(id: string, ownerId: string) { assert.equal(ownerId, "owner"); destroyed.push(id); sessions.delete(id); },
  };
  const addSession = (id: string) => sessions.set(id, { id, ownerId: "owner", state: "suspended" });
  return { store, binding, sessions, destroyed, runtime, addSession, now };
}

for (const reference of ["binding", "history", "same-scope"] as const) {
  test(`legacy external ${reference} references preserve an otherwise owned managed session`, async t => {
    const f = await fixture(t);
    await f.binding("owned");
    f.addSession("owned");
    await f.store.deleteBinding("owned");
    await f.store.recordSessionCleanupAttempt({ bindingId: "owned", bindingGeneration: 1, outcome: "succeeded", attemptedAt: f.now,
      observedRuntimeStatus: "offline", cleanupAction: "suspend", retentionOutcome: "retained" });
    const scope = reference === "same-scope" ? "parent" : "other-conversation";
    await f.binding("legacy-external", scope, "owned", "attached", false);
    if (reference === "history") await f.store.deleteBinding("legacy-external");

    await deleteConversationSessions(f.store, { fake: f.runtime }, ["parent"]);

    assert.deepEqual(f.destroyed, []);
    assert.ok(f.sessions.has("owned"));
    await f.store.purgeConversationData(["parent"]);
    const preserved = await f.store.listSessionHistory(scope);
    assert.equal(preserved.length, scope === "parent" ? 0 : 1);
    if (scope !== "parent") assert.equal(preserved[0]!.legacyRuntimeSessionRef, "owned");
  });
}

test("session deletion includes historical and child sessions, detaches shared/attached/legacy sessions and purges scoped history", async t => {
  const f = await fixture(t);
  for (const [id, scope, origin, managed] of [["current", "parent", "started", true], ["historical", "parent", "started", true],
    ["child-owned", "child", "forked", true], ["shared", "parent", "started", true], ["attached", "parent", "attached", true], ["legacy", "parent", "started", false]] as const) {
    await f.binding(id, scope, id, origin, managed); f.addSession(id);
  }
  // A prior activation can be referenced by another Conversation only after
  // its non-destructive retirement has settled.
  await f.store.deleteBinding("historical");
  await f.store.deleteBinding("shared");
  await f.store.recordSessionCleanupAttempt({ bindingId: "shared", bindingGeneration: 1, outcome: "succeeded", attemptedAt: f.now,
    observedRuntimeStatus: "offline", cleanupAction: "suspend", retentionOutcome: "retained" });
  await f.binding("outside", "other-conversation", "shared", "resumed");
  await deleteConversationSessions(f.store, { fake: f.runtime }, ["parent", "child"]);
  assert.deepEqual(f.destroyed.sort(), ["child-owned", "current", "historical"]);
  for (const id of ["shared", "attached", "legacy"]) assert.ok(f.sessions.has(id));
  assert.equal((await f.store.listSessionHistory("parent")).find(r => r.managedSessionId === "current")!.retentionStatus, "destroyed");
  await f.store.purgeConversationData(["parent", "child"]);
  await f.store.purgeConversationData(["parent", "child"]);
  assert.deepEqual(await f.store.listSessionHistory("parent"), []);
  assert.deepEqual(await f.store.listSessionHistory("child"), []);
  assert.equal((await f.store.listSessionHistory("other-conversation")).length, 1);
  assert.equal((await f.store.listConversationBindings("other-conversation")).length, 1);
});

test("working or unavailable owned sessions defer deletion, block reuse and recover a lost destroy reply", async t => {
  const f = await fixture(t);
  await f.binding("owned"); f.addSession("owned");
  f.sessions.get("owned")!.state = "active";
  let working = true;
  const runtime = { ...f.runtime, async status() { return working ? "working" as const : "idle" as const; },
    async destroy(id: string, ownerId: string) { await f.runtime.destroy(id, ownerId); throw new Error("Lost reply"); } };
  await assert.rejects(deleteConversationSessions(f.store, { fake: runtime }, ["parent"]), /idle/);
  assert.deepEqual(f.destroyed, []);
  await f.store.deleteBinding("owned");
  await assert.rejects(f.binding("reuse", "other", "owned", "resumed"), /retired|cleanup|reus|retention/i);
  await assert.rejects(f.binding("legacy-reuse", "other", "owned", "attached", false), /retired|cleanup|reus|retention/i);
  assert.equal((await f.store.listSessionHistory("parent"))[0]!.retentionStatus, "destroy_pending");
  assert.deepEqual(await f.store.listPendingSessionCleanups(100), []);
  f.sessions.get("owned")!.state = "unavailable";
  await assert.rejects(deleteConversationSessions(f.store, { fake: runtime }, ["parent"]), /cannot be verified/);
  assert.deepEqual(f.destroyed, []);
  f.sessions.get("owned")!.state = "active";
  working = false;
  await deleteConversationSessions(f.store, { fake: runtime }, ["parent"]);
  assert.deepEqual(f.destroyed, ["owned"]);
  // A retry after a successful destroy does not call Runtime again.
  await deleteConversationSessions(f.store, { fake: runtime }, ["parent"]);
  assert.deepEqual(f.destroyed, ["owned"]);
});

test("private definitions and foreign-key invocation records are removed without changing other scopes", async t => {
  const f = await fixture(t);
  for (const scope of ["parent", "permanent"]) {
    await f.store.reservePendingMessageBatch({ conversationId: scope, participantId: "agent", scope: "session-generation",
      afterSequence: 0, triggerMessageId: "trigger", triggerSequence: 1, contextThroughSequence: 1,
      requestIds: ["trigger"], maxMessages: 20, maxTokens: 4000 });
    await f.store.putConversationCreationSetup({ workspaceId: "workspace", conversationId: scope, actorIdentityId: "human", name: scope, participants: [] });
    await f.store.putConversationSettings({ workspaceId: "workspace", conversationId: scope, revision: 1, participants: [], guidance: scope }, 0);
    await f.store.createAuthoredDocument({ id: scope, workspaceId: "workspace", conversationId: scope, kind: "skill", name: scope,
      content: scope, description: "Skill", state: "active", version: 1, createdBy: "human", updatedBy: "human", createdAt: f.now, updatedAt: f.now });
    await f.store.mutateAuthoredDocument("workspace", scope, { action: "publish", actorIdentityId: "human", expectedVersion: 1, timestamp: f.now });
  }
  const revision = (await f.store.listAuthoredDocumentRevisions("workspace", "parent"))[0]!;
  const invocation = await f.store.reserveAuthoredSkillInvocation({ id: "invocation", workspaceId: "workspace", conversationId: "parent", channelId: "parent",
    actorIdentityId: "human", requestId: "request", requestHash: "a".repeat(64), documentId: "parent", source: "channel", revision: 1,
    contentHash: revision.contentHash, name: "parent", arguments: "Arguments", acceptedAt: f.now, targets: [], to: [] });
  assert.ok(invocation);
  await f.store.reserveAuthoredInvocationMessageLink({ invocationId: invocation.id, messageId: "message" });
  await f.store.purgeConversationData(["parent"]);
  assert.equal(await f.store.getPendingMessageBatch("parent", "agent", "session-generation"), undefined);
  assert.ok(await f.store.getPendingMessageBatch("permanent", "agent", "session-generation"));
  assert.equal(await f.store.getConversationCreationSetup("workspace", "parent"), undefined);
  assert.equal(await f.store.getConversationSettings("workspace", "parent"), undefined);
  assert.equal(await f.store.getAuthoredDocument("workspace", "parent"), undefined);
  assert.equal(await f.store.getAuthoredInvocationMessageLink(invocation.id), undefined);
  assert.deepEqual(await f.store.listAuthoredDocumentRevisions("workspace", "parent"), []);
  assert.ok(await f.store.getConversationCreationSetup("workspace", "permanent"));
  assert.ok(await f.store.getAuthoredDocument("workspace", "permanent"));
});
