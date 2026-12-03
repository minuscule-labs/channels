import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createClient } from "@libsql/client";
import { ConversationService, FilesystemAttachmentContentStore } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";
import { createV006ChannelsDatabase } from "./v006-fixture.ts";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
test("durable deletion survives SQLite reopen and file deletion failure; public rows cascade and receipts prevent recreation", async t => {
  const directory = await mkdtemp(join(tmpdir(), "conversation-deletion-"));
  const url = `file:${join(directory, "channels.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url });
  t.after(async () => { await storage.close(); await rm(directory, { recursive: true, force: true }); });
  const content = new FilesystemAttachmentContentStore(join(directory, "attachments"));
  let service = new ConversationService(storage, content);
  const owner = await service.createIdentity({ type: "human" });
  const workspace = await service.createWorkspace({ slug: "delete", name: "Delete" });
  await service.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  const input = { workspaceId: workspace.id, participantIds: [owner.id], actorIdentityId: owner.id, name: "Scratchpad" };
  const parent = await service.createConversation(input);
  const attachment = await service.uploadAttachment(parent.id, owner.id, "parent.png", "image/png", png);
  const root = await service.createMessage(parent.id, { participantId: owner.id, body: "Parent", attachmentIds: [attachment.id] });
  const thread = await service.createThread(parent.id, { actorIdentityId: owner.id, rootMessageId: root.id });
  const childAttachment = await service.uploadAttachment(thread.id, owner.id, "child.png", "image/png", png);
  await service.createMessage(thread.id, { participantId: owner.id, body: "Child", attachmentIds: [childAttachment.id] });
  await service.acknowledgeRead(thread.id, owner.id, 1);
  await service.updateConversationLifecycle(parent.id, { actorIdentityId: owner.id, state: "settled" });
  const remove = content.delete.bind(content);
  content.delete = async () => { throw new Error("File busy"); };
  await assert.rejects(service.deleteConversation(parent.id, owner.id, parent.name), /File busy/);
  await storage.close();
  storage = await DrizzleLibSqlConversationStorage.open({ url });
  service = new ConversationService(storage, content);
  assert.equal((await service.getConversationMetadata(parent.id)).deletionPending, true);
  assert.equal((await service.getConversationMetadata(thread.id)).deletionPending, true);
  assert.deepEqual(await content.get(attachment.id), Uint8Array.from(png));
  // Accepted intent remains valid if the original actor later becomes inactive.
  const revoked = createClient({ url });
  await revoked.execute({ sql: "UPDATE identities SET status = 'disabled' WHERE id = ?", args: [owner.id] });
  revoked.close();
  content.delete = remove;
  await service.retryConversationDeletion(parent.id);
  assert.equal(await content.get(attachment.id), undefined);
  assert.equal(await content.get(childAttachment.id), undefined);
  assert.equal(await storage.getConversationMetadata(thread.id), undefined);
  assert.equal((await storage.getConversationDeletionReceipt(parent.id))?.workspaceId, workspace.id);
  const raw = createClient({ url });
  try {
    for (const table of ["conversations", "messages", "participants", "conversation_lifecycles", "conversation_attachments", "human_read_cursors"]) {
      const column = table === "conversations" ? "id" : "conversation_id";
      assert.equal((await raw.execute({ sql: `SELECT count(*) AS n FROM ${table} WHERE ${column} IN (?, ?)`, args: [parent.id, thread.id] })).rows[0]!.n, 0, table);
    }
    assert.equal((await raw.execute("PRAGMA foreign_key_check")).rows.length, 0);
    await assert.rejects(raw.execute({ sql: "INSERT INTO conversations (id, name, created_at) VALUES (?, ?, ?)", args: [parent.id, "Recreated", new Date().toISOString()] }), /deleted/);
  } finally { raw.close(); }
});

test("deletion migration preserves populated legacy conversations without scheduling any deletion", async () => {
  const legacy = await createV006ChannelsDatabase();
  const raw = createClient({ url: legacy.url });
  await raw.execute("INSERT INTO channels (id, name, created_at) VALUES ('existing', 'Keep me', '2026-01-01T00:00:00.000Z')");
  const before = (await raw.execute("SELECT id, name, created_at FROM channels")).rows;
  raw.close();
  const storage = await DrizzleLibSqlConversationStorage.open({ url: legacy.url });
  try {
    assert.deepEqual(await storage.listPendingConversationDeletions(), []);
    const check = createClient({ url: legacy.url });
    try { assert.deepEqual((await check.execute("SELECT id, name, created_at FROM conversations")).rows, before); }
    finally { check.close(); }
  } finally { await storage.close(); await legacy.close(); }
});
