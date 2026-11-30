import assert from "node:assert/strict";
import test from "node:test";
import { ConversationClient } from "../src/client.ts";
import { ConversationService } from "../src/conversation-service.ts";
import { createConversationHttpServer } from "../src/http-server.ts";
import { InMemoryConversationStorage } from "../src/storage.ts";

test("context admission is internal-only and validates the complete revision read set", async () => {
  const storage = new InMemoryConversationStorage();
  await storage.createIdentity({ id: "author", type: "human", status: "active", createdAt: "now", updatedAt: "now" });
  await storage.createWorkspace({ id: "workspace", slug: "workspace", name: "Workspace", status: "active", createdAt: "now", updatedAt: "now" });
  await storage.addWorkspaceMember({ workspaceId: "workspace", identityId: "author", mentionHandle: "author", accessRole: "owner", status: "active", joinedAt: "now", updatedAt: "now" });
  await storage.createConversation({
    id: "parent", workspaceId: "workspace", name: "Admission", rosterRevision: 1,
    createdAt: "2026-11-29", participants: [{ id: "author", type: "human", status: "active" }], messages: [{
      id: "pending", conversationId: "parent", sequence: 1, participantId: "author",
      to: ["agent"], body: "original", createdAt: "2026-11-29",
      delivery: { revision: 1, kind: "queued", state: "pending", editable: false },
    }],
  });
  const service = new ConversationService(storage);
  const server = await createConversationHttpServer({ service });
  const path = `${server.endpoint}/conversations/parent/message-admission`;
  const body = { messages: [{ messageId: "pending", revision: 1 }] };
  const post = (headers: Record<string, string>, payload: unknown = body) => fetch(path, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload),
  });
  const trusted = { authorization: `Bearer ${server.serviceToken}` };
  const revision = { conversationId: "parent", messageId: "pending", revision: 1 };
  try {
    assert.equal((await post({})).status, 401);
    assert.equal((await post({ ...trusted, "x-minu-actor-id": "author" })).status, 403,
      "a browser proxy session cannot seal messages");
    assert.equal((await post({ ...trusted, origin: "http://localhost:47412" })).status, 403);
    assert.equal((await post(trusted, { ...body, authorId: "author" })).status, 400);
    assert.equal((await post(trusted, { messages: [{ messageId: "pending", revision: 0 }] })).status, 400);
    assert.equal(await storage.mutatePendingMessage(revision, "author", { type: "edit", body: "revised" }), true,
      "rejected requests must not seal the pending revision");

    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    assert.deepEqual(await client.deliveryOperation("parent", { operation: "authorize", actorId: "outsider" }),
      { error: { code: "forbidden" } }, "the internal transport still requires an active human participant");
    assert.equal(await client.admitMessageContext("parent", body.messages), false,
      "the stale read set must fail even for an internal caller");
    assert.equal(await client.admitMessageContext("parent", [{ messageId: "pending", revision: 2 }]), true);
    assert.equal(await storage.mutatePendingMessage({ ...revision, revision: 2 }, "author", { type: "cancel" }), false,
      "the admitted revision cannot be canceled");
    assert.equal((await storage.getConversation("parent"))?.messages[0]?.body, "revised");
  } finally {
    await server.close();
  }
});
