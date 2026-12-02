import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { ConversationService, InMemoryConversationStorage, type ConversationStorage } from "@minu/channels-core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

for (const adapter of ["memory", "sqlite"] as const) {
  test(`parent-scoped thread summaries preserve row counts and metadata without transcript reads (${adapter})`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "channels-thread-summaries-"));
    const url = `file:${join(directory, "channels.db")}`;
    let storage: ConversationStorage = adapter === "memory" ? new InMemoryConversationStorage() : await DrizzleLibSqlConversationStorage.open({ url });
    t.after(async () => { await storage.close?.(); await rm(directory, { recursive: true, force: true }); });
    let service = new ConversationService(storage);
    const owner = await service.createIdentity({ type: "human" });
    const agent = await service.createIdentity({ type: "agent" });
    const workspace = await service.createWorkspace({ slug: "summary", name: "Summary" });
    for (const [identity, handle] of [[owner, "owner"], [agent, "agent"]] as const) {
      await service.addWorkspaceMember(workspace.id, { identityId: identity.id, mentionHandle: handle, accessRole: identity === owner ? "owner" : "member" });
    }
    const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
    assert.deepEqual(await service.listThreads(parent.id), []);
    const root = await service.createMessage(parent.id, { participantId: owner.id, body: "Parent context is not a reply" });
    const secondRoot = await service.createMessage(parent.id, { participantId: owner.id, body: "Empty discussion" });
    const discussion = await service.createThread(parent.id, { actorIdentityId: owner.id, rootMessageId: root.id });
    const empty = await service.createThread(parent.id, { actorIdentityId: owner.id, rootMessageId: secondRoot.id });
    await service.setAgentTaskPolicy(parent.id, owner.id, "allowed");
    const task = await service.createFocusedTask(parent.id, { actorIdentityId: agent.id, agentIdentityId: agent.id, rootMessageId: root.id,
      requestId: "summary-task-request", brief: { title: "Summary test", objective: "Preserve task metadata", constraints: [], decisions: [], acceptanceCriteria: [], artifacts: [] } });
    await service.createMessage(discussion.id, { participantId: owner.id, body: "Reply one" });
    await service.createMessage(discussion.id, { participantId: agent.id, body: "Reply two" });
    // listMessages includes canceled rows today. Summary counts must preserve
    // that contract rather than silently applying inbox/delivery semantics.
    await storage.appendMessage({ id: "canceled-reply", conversationId: discussion.id, participantId: owner.id,
      body: "Canceled reply", to: [], createdAt: new Date().toISOString(),
      delivery: { state: "canceled", kind: "queued", revision: 2, editable: false } });
    const otherParent = await service.createConversation({ workspaceId: workspace.id, participantIds: [owner.id] });
    const otherRoot = await service.createMessage(otherParent.id, { participantId: owner.id, body: "Other parent" });
    const otherThread = await service.createThread(otherParent.id, { actorIdentityId: owner.id, rootMessageId: otherRoot.id });
    await service.createMessage(otherThread.id, { participantId: owner.id, body: "Not counted in the first parent" });
    await service.updateConversationParticipants(parent.id, { actorIdentityId: owner.id, expectedRosterRevision: parent.rosterRevision, participantIds: [owner.id] });
    const expected = await Promise.all([discussion, empty, task].map(async child => ({
      ...await service.getConversationMetadata(child.id), replyCount: child.id === discussion.id ? 3 : child.id === task.id ? 1 : 0,
    })));
    if (adapter === "sqlite") {
      await storage.close?.();
      storage = await DrizzleLibSqlConversationStorage.open({ url });
      service = new ConversationService(storage);
    }
    // Guard the production service path, not only the adapter method: neither
    // workspace enumeration nor full message/attachment hydration is allowed.
    t.mock.method(storage, "listMessages", async () => { throw new Error("Unexpected transcript read"); });
    t.mock.method(storage, "listWorkspaceConversations", async () => { throw new Error("Unexpected workspace enumeration"); });
    const summaries = await service.listThreads(parent.id);
    const byId = <T extends { id: string }>(values: T[]) => values.sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(byId(summaries), byId(expected));
    assert.deepEqual(summaries.find(child => child.id === task.id)?.thread.task, task.thread.task);
    assert.deepEqual(summaries[0]?.participants.map(person => person.id), [owner.id]);
    assert.equal(summaries[0]?.rosterRevision, parent.rosterRevision + 1);
    assert.deepEqual((await service.listThreads(otherParent.id)).map(child => [child.id, child.replyCount]), [[otherThread.id, 1]]);
    assert.deepEqual(await storage.listThreadSummaries("missing"), []);
    await assert.rejects(service.listThreads("missing"), /not found/i);
    await assert.rejects(service.listThreads(discussion.id), /Nested threads/);
    // Returned snapshots must not permit mutation of stored context/task facts.
    summaries.find(child => child.id === task.id)!.thread.context[0]!.body = "Changed only in caller";
    assert.deepEqual(byId(await service.listThreads(parent.id)), byId(expected));
  });
}

test("SQLite thread summary counts persisted rows despite sequence gaps", async t => {
  const directory = await mkdtemp(join(tmpdir(), "channels-thread-sequences-"));
  const url = `file:${join(directory, "channels.db")}`;
  const storage = await DrizzleLibSqlConversationStorage.open({ url });
  const client = createClient({ url });
  t.after(async () => { client.close(); await storage.close(); await rm(directory, { recursive: true, force: true }); });
  const service = new ConversationService(storage);
  const parent = await service.createConversation({ participants: [{ id: "owner", type: "human" }] });
  const root = await service.createMessage(parent.id, { participantId: "owner", body: "Root" });
  const thread = await service.createThread(parent.id, { actorIdentityId: "owner", rootMessageId: root.id });
  await client.execute({ sql: "update conversations set next_sequence = 500 where id = ?", args: [thread.id] });
  const reply = await service.createMessage(thread.id, { participantId: "owner", body: "One persisted reply" });
  assert.equal(reply.sequence, 500);
  assert.equal((await service.listThreads(parent.id))[0]?.replyCount, 1);
});
