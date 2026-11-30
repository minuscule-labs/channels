import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationMessage } from "@minu/channels-core";
import { AgentCredentialError } from "../src/agent-credentials.ts";
import { AgentMessageReads, type AgentMessagesResult } from "../src/agent-messages.ts";

function message(id: string, sequence: number, state: "pending" | "canceled" | "steering"): ConversationMessage {
  return { id, sequence, conversationId: "conversation", participantId: "human", to: ["agent"], body: id,
    createdAt: "2026-11-29T00:00:00.000Z", delivery: { revision: 3, editable: false,
      kind: state === "steering" ? "steering" : "queued", state: state === "steering" ? "sealed" : state } };
}

function reads(rows: ConversationMessage[], admit?: (conversationId: string, refs: Array<{ messageId: string; revision: number }>) => Promise<boolean>) {
  return new AgentMessageReads({
    authorization: { async read(_secret, _input, read, release) {
      release(await read({ conversationId: "conversation", workspaceId: "workspace", conversation: {} as never }));
    } },
    conversations: { async listMessages() { return rows; }, ...(admit ? { admitMessageContext: admit } : {}) },
  });
}

test("agent history seals returned pending revisions before release and excludes canceled/steering content", async () => {
  let sealed = false;
  const source = reads([message("pending", 1, "pending"), message("canceled", 2, "canceled"), message("steered", 3, "steering")],
    async (conversationId, refs) => {
      assert.equal(conversationId, "conversation");
      assert.deepEqual(refs, [{ messageId: "pending", revision: 3 }]);
      sealed = true;
      return true;
    });
  let result: AgentMessagesResult | undefined;
  await source.read("credential", "list", async () => ({ conversationId: "conversation" }), value => {
    assert.equal(sealed, true, "content must not leave before its durable admission");
    result = value;
  });
  assert.deepEqual(result?.messages.map(row => row.body), ["pending"]);
  assert.equal(result?.scannedMessages, 3);
  assert.equal("delivery" in result!.messages[0]!, false);
});

test("agent content reads fail closed when pending revisions change or admission is unavailable", async () => {
  for (const admit of [undefined, async () => false]) {
    const source = reads([message("pending", 1, "pending")], admit);
    let exposed = false;
    await assert.rejects(source.read("credential", "search", async () => ({ conversationId: "conversation", query: "pending" }),
      () => { exposed = true; }), error => error instanceof AgentCredentialError && error.status === 503);
    assert.equal(exposed, false);
  }
  const legacy = { ...message("immutable", 1, "pending"), delivery: undefined };
  let exposed = false;
  await reads([legacy]).read("credential", "list", async () => ({ conversationId: "conversation" }), () => { exposed = true; });
  assert.equal(exposed, true, "legacy immutable history does not require a new admission capability");
});
