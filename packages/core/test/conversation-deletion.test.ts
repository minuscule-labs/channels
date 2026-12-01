import assert from "node:assert/strict";
import test from "node:test";
import { ConversationService } from "../src/conversation-service.ts";
import { ConversationClient } from "../src/client.ts";
import { createConversationHttpServer } from "../src/http-server.ts";
import { InMemoryConversationStorage } from "../src/storage.ts";
import { InMemoryAttachmentContentStore } from "../src/attachment-storage.ts";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
async function fixture(beforeDelete?: (ids: string[]) => Promise<void>) {
  const storage = new InMemoryConversationStorage();
  const content = new InMemoryAttachmentContentStore();
  const service = new ConversationService(storage, content, { beforeConversationDeletion: beforeDelete });
  const owner = await service.createIdentity({ type: "human" });
  const member = await service.createIdentity({ type: "human" });
  const workspace = await service.createWorkspace({ slug: "deletion", name: "Deletion" });
  await service.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await service.addWorkspaceMember(workspace.id, { identityId: member.id, mentionHandle: "member", accessRole: "member" });
  const input = { workspaceId: workspace.id, actorIdentityId: owner.id, participantIds: [owner.id], name: "Scratchpad" };
  const conversation = await service.createConversation(input);
  const archive = () => service.updateConversationLifecycle(conversation.id, { actorIdentityId: owner.id, state: "settled" });
  return { storage, content, service, owner, member, workspace, input, conversation, archive };
}

test("delete preflight validates current authority and exact name before claiming; child threads cannot delete independently", async () => {
  const f = await fixture();
  const root = await f.service.createMessage(f.conversation.id, { participantId: f.owner.id, body: "Root" });
  const thread = await f.service.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
  await assert.rejects(f.service.authorizeConversationDeletion(f.conversation.id, f.member.id, f.conversation.name), /owner or admin/);
  await assert.rejects(f.service.authorizeConversationDeletion(f.conversation.id, f.owner.id, "old name"), /name changed/);
  await assert.rejects(f.service.authorizeConversationDeletion(thread.id, f.owner.id, thread.name), /parent/);
  await assert.rejects(f.service.deleteConversation(f.conversation.id, f.owner.id, f.conversation.name), /archived/);
  assert.equal((await f.service.getConversationMetadata(f.conversation.id)).deletionPending, undefined);
  assert.deepEqual(await f.service.listPendingConversationDeletions(), []);
});

test("deletion removes the full public scope and image bytes, retires IDs, and retries lost responses safely", async () => {
  let cleaned: string[] = [];
  const f = await fixture(async ids => { cleaned = ids; });
  const attachment = await f.service.uploadAttachment(f.conversation.id, f.owner.id, "pixel.png", "image/png", png);
  const root = await f.service.createMessage(f.conversation.id, { participantId: f.owner.id, body: "Delete me", attachmentIds: [attachment.id] });
  const thread = await f.service.createThread(f.conversation.id, { actorIdentityId: f.owner.id, rootMessageId: root.id });
  await f.service.createMessage(thread.id, { participantId: f.owner.id, body: "Child message" });
  await f.service.acknowledgeRead(thread.id, f.owner.id, 1);
  await f.archive();
  await f.service.deleteConversation(f.conversation.id, f.owner.id, f.conversation.name);
  assert.deepEqual(new Set(cleaned), new Set([f.conversation.id, thread.id]));
  assert.equal(await f.content.get(attachment.id), undefined);
  assert.equal(await f.storage.getConversationMetadata(thread.id), undefined);
  assert.equal(await f.storage.getAttachment(f.conversation.id, attachment.id), undefined);
  assert.deepEqual(await f.service.listWorkspaceConversations(f.workspace.id), []);
  assert.deepEqual(await f.service.listInbox(f.owner.id), []);
  await assert.rejects(f.service.getConversationMetadata(f.conversation.id), /permanently deleted/);
  await f.service.deleteConversation(f.conversation.id, f.owner.id, f.conversation.name);
  await assert.rejects(f.service.deleteConversation(f.conversation.id, f.member.id, f.conversation.name), /owner or admin/);
  await assert.rejects(f.service.createConversation({ ...f.input, id: f.conversation.id }), /already exists/);
});

test("failed cleanup persists an accepted deletion, blocks reopen/writes, and retries without initiating other deletions", async () => {
  let fail = true;
  const f = await fixture(async () => { if (fail) throw new Error("Cleanup disconnected"); });
  await assert.rejects(f.service.retryConversationDeletion(f.conversation.id), /No accepted/);
  await f.archive();
  await assert.rejects(f.service.deleteConversation(f.conversation.id, f.owner.id, f.conversation.name), /Cleanup disconnected/);
  assert.equal((await f.service.getConversationMetadata(f.conversation.id)).deletionPending, true);
  assert.deepEqual(await f.service.listPendingConversationDeletions(), [f.conversation.id]);
  await assert.rejects(f.service.updateConversationLifecycle(f.conversation.id, { actorIdentityId: f.owner.id, state: "active" }), /deletion is in progress/);
  await assert.rejects(f.service.createMessage(f.conversation.id, { participantId: f.owner.id, body: "Late" }), /frozen/);
  fail = false;
  await f.service.retryConversationDeletion(f.conversation.id);
  assert.deepEqual(await f.service.listPendingConversationDeletions(), []);
});

test("private deletion transport rejects browser actors and supports owner-scoped deleted receipts", async t => {
  const f = await fixture();
  const server = await createConversationHttpServer({ service: f.service });
  t.after(() => server.close());
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const headers = { authorization: `Bearer ${server.serviceToken}`, "x-minu-actor-id": f.owner.id, "content-type": "application/json" };
  assert.equal((await fetch(`${server.endpoint}/internal/conversations/${f.conversation.id}`, { method: "DELETE", headers,
    body: JSON.stringify({ actorIdentityId: f.owner.id, confirmedName: f.conversation.name }) })).status, 400);
  assert.equal((await fetch(`${server.endpoint}/internal/conversation-deletions`, { headers })).status, 400);
  await f.archive();
  await client.deleteConversation(f.conversation.id, f.owner.id, f.conversation.name);
  assert.equal(await client.authorizeConversationDeletion(f.conversation.id, f.owner.id, f.conversation.name), undefined);
  await assert.rejects(client.getConversation(f.conversation.id), { status: 410 });
});
