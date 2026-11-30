import assert from "node:assert/strict";
import test from "node:test";
import { ConversationService } from "../src/conversation-service.ts";

test("ordinary human messages start pending while generated messages stay immutable", async () => {
  const service = new ConversationService();
  const conversation = await service.createConversation({ participants: [
    { id: "human", type: "human" }, { id: "agent", type: "agent" },
  ] });
  const human = await service.createMessage(conversation.id, { participantId: "human", to: ["agent"], body: "follow-up" });
  assert.equal(human.delivery?.state, "pending");
  const generated = await service.createMessage(conversation.id, { participantId: "agent", to: [], body: "shared result" });
  assert.equal(generated.delivery?.state ?? "sealed", "sealed");
  assert.equal(await service.storage.mutatePendingMessage({ conversationId: conversation.id, messageId: generated.id, revision: 1 },
    "agent", { type: "edit", body: "rewritten result" }), false);
});

test("pending edits and steering use the same UTF-8 message limit as ordinary sends", async () => {
  const service = new ConversationService();
  const conversation = await service.createConversation({ participants: [
    { id: "human", type: "human" }, { id: "agent", type: "agent" },
  ] });
  const pending = await service.createMessage(conversation.id, { participantId: "human", to: ["agent"], body: "pending" });
  const body = "é".repeat(32 * 1024);
  const edit = await service.deliveryOperation(conversation.id, { operation: "mutate", actorId: "human",
    messageId: pending.id, expectedRevision: 1, mutation: "edit", body });
  assert.equal(edit.message?.body, body);
  const input = { operation: "create", actorId: "human", participantId: "agent", requestId: "boundary_request_123", targetToken: "reviewed", body };
  assert.equal((await service.deliveryOperation(conversation.id, input)).created, true);
  await assert.rejects(service.deliveryOperation(conversation.id, { ...input, requestId: "oversize_request_123", body: body + "x" }), /Invalid steering submission/);
});
