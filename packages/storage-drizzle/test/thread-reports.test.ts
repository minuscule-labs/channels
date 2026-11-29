import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ConversationService, ConversationThreadUnavailableError, createResourceId } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

test("SQLite reports: transactional scope/expiry, concurrent retry, reopen and current-identity replay", async () => {
  const directory = await mkdtemp(join(tmpdir(), "thread-report-db-")); const url = `file:${join(directory, "core.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url });
  const other = await DrizzleLibSqlConversationStorage.open({ url });
  let service = new ConversationService(storage);
  try {
    const human = await service.createIdentity({ type: "human", displayName: "Reporter" });
    const workspace = await service.createWorkspace({ slug: "reports", name: "Reports" });
    await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
    const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [human.id] });
    const root = await service.createMessage(parent.id, { participantId: human.id, body: "Root", to: [] });
    const child = await service.createThread(parent.id, { actorIdentityId: human.id, rootMessageId: root.id });
    const source = await service.createMessage(child.id, { participantId: human.id, body: "Child result", to: [] });
    const message = { id: createResourceId("message"), conversationId: parent.id, participantId: human.id, body: "Rejected", to: [], createdAt: new Date().toISOString() };
    for (const context of [
      { threadId: parent.id, expiresAt: new Date(Date.now() + 5000).toISOString() },
      { threadId: child.id, sourceMessageId: root.id, expiresAt: new Date(Date.now() + 5000).toISOString() },
      { threadId: child.id, expiresAt: new Date(0).toISOString() },
    ]) await assert.rejects(storage.commitThreadReport(message, "rejected-report", "fingerprint", context), ConversationThreadUnavailableError);
    assert.equal((await service.listMessages(parent.id)).length, 1);
    const input = { actorIdentityId: human.id, requestId: randomUUID(), body: "Verified\nExact report", sourceMessageId: source.id };
    const [first, retried] = await Promise.all([service.reportThread(child.id, input), new ConversationService(other).reportThread(child.id, input)]);
    assert.equal(first.message.id, retried.message.id); assert.equal(first.message.sequence, 2);
    await storage.close(); storage = await DrizzleLibSqlConversationStorage.open({ url }); service = new ConversationService(storage);
    assert.deepEqual(await service.reportThread(child.id, input), first);
    const identity = (await other.getIdentity(human.id))!;
    await other.updateIdentity({ ...identity, status: "disabled" });
    await assert.rejects(service.reportThread(child.id, input));
    assert.equal((await service.listMessages(parent.id)).length, 2);
    assert.equal((await service.listMessages(child.id)).length, 1);
  } finally { await storage.close(); await other.close(); await rm(directory, { recursive: true, force: true }); }
});

test("SQLite reports reject identity loss after service admission and before commit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "thread-report-admission-")); const url = `file:${join(directory, "core.db")}`;
  const storage = await DrizzleLibSqlConversationStorage.open({ url }); const other = await DrizzleLibSqlConversationStorage.open({ url });
  const service = new ConversationService(storage);
  try {
    const human = await service.createIdentity({ type: "human", displayName: "Reporter" }); const workspace = await service.createWorkspace({ slug: "held", name: "Held" });
    await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
    const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [human.id] });
    const root = await service.createMessage(parent.id, { participantId: human.id, body: "Root", to: [] });
    const child = await service.createThread(parent.id, { actorIdentityId: human.id, rootMessageId: root.id });
    let entered!: () => void, resume!: () => void;
    const waiting = new Promise<void>(done => { entered = done; }), gate = new Promise<void>(done => { resume = done; });
    const original = storage.commitThreadReport.bind(storage);
    storage.commitThreadReport = async (...args) => { entered(); await gate; return original(...args); };
    const report = service.reportThread(child.id, { actorIdentityId: human.id, requestId: randomUUID(), body: "Must not be posted" });
    await waiting; await other.updateIdentity({ ...human, status: "disabled" }); resume();
    await assert.rejects(report, /unavailable/);
    assert.equal((await service.listMessages(parent.id)).length, 1);
  } finally { await storage.close(); await other.close(); await rm(directory, { recursive: true, force: true }); }
});
