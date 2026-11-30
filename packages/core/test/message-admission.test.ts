import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryConversationStorage, ConversationThreadUnavailableError } from "../src/storage.ts";
import type { Conversation, ConversationMessage } from "../src/types.ts";
import { ConversationService } from "../src/conversation-service.ts";
import { ConversationClient } from "../src/client.ts";
import { createConversationHttpServer } from "../src/http-server.ts";

test("message context admission is internal-only and validates the revision read set", async () => {
  const storage = new InMemoryConversationStorage();
  const server = await createConversationHttpServer({ service: new ConversationService(storage) });
  try {
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    const conversation = await client.createConversation({ participants: [{ id: "user", type: "human" }] });
    const message = await client.postMessage(conversation.id, { participantId: "user", body: "context" });
    assert.equal(await client.admitMessageContext(conversation.id, [{ messageId: message.id, revision: 1 }]), true);
    assert.equal(await client.admitMessageContext(conversation.id, [{ messageId: message.id, revision: 2 }]), false);
    const browser = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken, actorIdentityId: "user" });
    await assert.rejects(browser.admitMessageContext(conversation.id, [{ messageId: message.id, revision: 1 }]), /Internal admission only/);
    await assert.rejects(client.admitMessageContext(conversation.id, [{ messageId: message.id, revision: 0 }]), /Invalid message admission/);
    const response = await fetch(`${server.endpoint}/conversations/${conversation.id}/message-admission`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [] }),
    });
    assert.equal(response.status, 401);
  } finally { await server.close(); }
});

test("in-memory revision admission and thread capture reject stale context atomically", async () => {
  const storage = new InMemoryConversationStorage();
  const message = (id: string, sequence: number): ConversationMessage => ({ id, sequence, conversationId: "parent",
    participantId: "author", to: ["a", "b"], body: id, createdAt: "2026-11-29",
    delivery: { revision: 1, kind: "queued", state: "pending", editable: false } });
  await storage.createIdentity({ id: "author", type: "human", status: "active", createdAt: "now", updatedAt: "now" });
  await storage.createWorkspace({ id: "workspace", slug: "workspace", name: "Workspace", status: "active", createdAt: "now", updatedAt: "now" });
  await storage.addWorkspaceMember({ workspaceId: "workspace", identityId: "author", mentionHandle: "author", accessRole: "owner", status: "active", joinedAt: "now", updatedAt: "now" });
  const parent: Conversation = { id: "parent", workspaceId: "workspace", name: "parent", rosterRevision: 1, createdAt: "2026-11-29", participants: [{ id: "author", type: "human", status: "active" }], messages: [message("a", 1), message("b", 2)] };
  await storage.createConversation(parent);
  const ref = (id: string, revision = 1) => ({ conversationId: parent.id, messageId: id, revision });
  assert.equal(await storage.mutatePendingMessage(ref("b"), "outsider", { type: "cancel" }), false);
  assert.equal(await storage.mutatePendingMessage(ref("b"), "author", { type: "edit", body: "changed" }), true);
  const candidate: Conversation = { ...parent, id: "child", messages: [], thread: { parentConversationId: parent.id, rootMessageId: "a", context: parent.messages } };
  await assert.rejects(storage.createConversation(candidate), ConversationThreadUnavailableError);
  assert.equal(await storage.mutatePendingMessage(ref("a"), "author", { type: "edit", body: "updated" }), true);
  assert.equal(await storage.admitMessages([ref("a", 2), ref("b")]), false);
  const fresh = (await storage.getConversation(parent.id))!;
  await storage.createConversation({ ...candidate, thread: { ...candidate.thread!, context: fresh.messages } });
  assert.equal(await storage.mutatePendingMessage(ref("a", 2), "author", { type: "cancel" }), false);
  assert.equal(await storage.admitMessages([ref("a", 2), ref("b", 2)]), true);
  // Readers cannot change canonical metadata through returned references.
  fresh.messages[0]!.delivery!.state = "pending";
  assert.equal(await storage.mutatePendingMessage(ref("a", 2), "author", { type: "edit", body: "late" }), false);
  assert.equal((await storage.getConversation("child"))?.thread?.context[0]?.body, "updated");
});
