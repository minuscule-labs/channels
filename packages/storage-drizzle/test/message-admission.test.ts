import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { ConversationService, ConversationThreadUnavailableError, createResourceId } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

test("thread snapshot capture checks all revisions and rolls back partial sealing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "thread-admission-"));
  const url = `file:${join(directory, "data.db")}`;
  const storage = await DrizzleLibSqlConversationStorage.open({ url });
  const database = createClient({ url });
  const service = new ConversationService(storage);
  try {
    const human = await service.createIdentity({ type: "human" });
    const workspace = await service.createWorkspace({ slug: "capture", name: "Capture" });
    await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
    const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [human.id] });
    const a = await service.createMessage(parent.id, { participantId: human.id, body: "a" });
    const b = await service.createMessage(parent.id, { participantId: human.id, body: "b" });
    // Test-only opt-in; product creation remains sealed until Relay is guarded.
    await database.execute({ sql: "UPDATE messages SET delivery_state='pending' WHERE conversation_id=?", args: [parent.id] });
    const before = (await storage.getConversation(parent.id))!;
    const candidate = { ...before, id: createResourceId("conversation"), messages: [], thread: {
      parentConversationId: parent.id, rootMessageId: a.id, context: before.messages,
    } };
    const ref = (messageId: string, revision = 1) => ({ conversationId: parent.id, messageId, revision });
    assert.equal(await storage.mutatePendingMessage(ref(b.id), human.id, { type: "edit", body: "changed" }), true);
    await assert.rejects(storage.commitHumanThread(candidate, { actorIdentityId: human.id, expectedRosterRevision: parent.rosterRevision }), ConversationThreadUnavailableError);
    assert.equal(await storage.getConversation(candidate.id), undefined);
    assert.equal(await storage.mutatePendingMessage(ref(a.id), human.id, { type: "edit", body: "updated" }), true);
    const fresh = (await storage.getConversation(parent.id))!;
    await storage.commitHumanThread({ ...candidate, thread: { ...candidate.thread, context: fresh.messages } },
      { actorIdentityId: human.id, expectedRosterRevision: parent.rosterRevision });
    assert.equal(await storage.mutatePendingMessage(ref(a.id, 2), human.id, { type: "cancel" }), false);
    assert.equal(await storage.mutatePendingMessage(ref(b.id, 2), human.id, { type: "edit", body: "late" }), false);
    assert.deepEqual((await storage.getConversation(candidate.id))!.thread!.context.map(message => message.body), ["updated", "changed"]);
  } finally {
    database.close(); await storage.close(); await rm(directory, { recursive: true, force: true });
  }
});

test("admission atomically seals every selected revision across recipients and survives reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "message-admission-"));
  const url = `file:${join(directory, "data.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url });
  const observer = createClient({ url });
  const other = await DrizzleLibSqlConversationStorage.open({ url });
  const ref = (messageId: string, revision = 1) => ({ conversationId: "conversation", messageId, revision });
  const seed = async (id: string, sequence: number, state = "pending") => observer.execute({
    sql: "INSERT INTO messages(id,conversation_id,sequence,participant_id,targets_json,body,created_at,delivery_state) VALUES(?,'conversation',?,'author','[\"agent-a\",\"agent-b\"]','original','2026-11-29',?)",
    args: [id, sequence, state],
  });
  try {
    await observer.batch([
      "INSERT INTO identities(id,type,created_at,updated_at) VALUES('author','human','now','now')",
      "INSERT INTO workspaces(id,slug,name,created_at,updated_at) VALUES('workspace','workspace','Workspace','now','now')",
      "INSERT INTO workspace_members(workspace_id,identity_id,mention_handle,access_role,joined_at,updated_at) VALUES('workspace','author','author','owner','now','now')",
      "INSERT INTO conversations(id,workspace_id,created_at) VALUES('conversation','workspace','2026-11-29')",
      "INSERT INTO participants(conversation_id,id,type,position) VALUES('conversation','author','human',0)",
    ], "write");
    await seed("a", 1); await seed("b", 2);
    assert.equal(await storage.mutatePendingMessage(ref("b"), "intruder", { type: "edit", body: "bad" }), false);
    assert.equal(await storage.mutatePendingMessage(ref("b"), "author", { type: "edit", body: "revised" }), true);
    assert.equal(await storage.admitMessages([ref("a"), ref("b")]), false);
    // The failed read set must not partially seal a, even when a was validated first.
    assert.equal(await storage.mutatePendingMessage(ref("a"), "author", { type: "edit", body: "updated" }), true);
    assert.equal(await storage.admitMessages([ref("a", 2), ref("b", 2)]), true);
    assert.equal(await other.mutatePendingMessage(ref("a", 2), "author", { type: "cancel" }), false);
    assert.equal(await other.admitMessages([ref("a", 2)]), true);
    await storage.close(); storage = await DrizzleLibSqlConversationStorage.open({ url });
    assert.equal(await storage.mutatePendingMessage(ref("b", 2), "author", { type: "edit", body: "late" }), false);
    const rows = await observer.execute("SELECT body,sequence,targets_json,delivery_state FROM messages ORDER BY sequence");
    assert.deepEqual(rows.rows.map(row => [row.body, row.sequence, row.targets_json, row.delivery_state]), [
      ["updated", 1, '["agent-a","agent-b"]', "sealed"], ["revised", 2, '["agent-a","agent-b"]', "sealed"],
    ]);
    await seed("race", 3);
    const [admitted, edited] = await Promise.all([
      storage.admitMessages([ref("race")]),
      other.mutatePendingMessage(ref("race"), "author", { type: "edit", body: "race edit" }),
    ]);
    assert.notEqual(admitted, edited, "exactly one side of admission vs edit wins");
    await seed("cancel", 4);
    assert.equal(await storage.mutatePendingMessage(ref("cancel"), "author", { type: "cancel" }), true);
    assert.equal(await storage.admitMessages([ref("cancel", 2)]), false);
    assert.equal(await storage.mutatePendingMessage(ref("cancel", 2), "author", { type: "edit", body: "revive" }), false);
    // Ordinary/legacy writes are sealed until guarded dispatch and context capture are wired.
    await observer.execute("INSERT INTO messages(id,conversation_id,sequence,participant_id,targets_json,body,created_at) VALUES('legacy','conversation',5,'author','[]','historical','2026-11-29')");
    assert.equal(await storage.mutatePendingMessage(ref("legacy"), "author", { type: "cancel" }), false);
    assert.equal(await storage.admitMessages([ref("legacy")]), true);
    await seed("skill", 6);
    await observer.execute("UPDATE messages SET authored_invocation_id = 'invocation' WHERE id = 'skill'");
    assert.equal(await storage.mutatePendingMessage(ref("skill"), "author", { type: "edit", body: "rewrite skill" }), false);
    assert.equal(await storage.admitMessages([ref("a", Number.NaN)]), false);
    assert.equal(await storage.admitMessages([ref("missing")]), false);
    await seed("revoked", 7);
    await observer.batch([
      "INSERT INTO identities(id,type,created_at,updated_at) VALUES('remaining-owner','human','now','now')",
      "INSERT INTO workspace_members(workspace_id,identity_id,mention_handle,access_role,joined_at,updated_at) VALUES('workspace','remaining-owner','remaining-owner','owner','now','now')",
    ], "write");
    await observer.execute("UPDATE workspace_members SET status='disabled' WHERE identity_id='author'");
    assert.equal(await storage.mutatePendingMessage(ref("revoked"), "author", { type: "edit", body: "unauthorized" }), false);
  } finally {
    observer.close(); await other.close(); await storage.close();
    await rm(directory, { recursive: true, force: true });
  }
});
