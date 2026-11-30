import { createHash } from "node:crypto";
import { createResourceId } from "./ids.ts";
import type { ConversationStorage } from "./storage.ts";
import type { Conversation } from "./types.ts";
import type { DeliveryResult, SteeringIntent } from "./steering-storage.ts";
import { steeringReceipt } from "./steering-storage.ts";
import type { SteeringSubmission } from "./message-delivery.ts";

const MAX_MESSAGE_BYTES = 64 * 1024;

export async function performDeliveryOperation(storage: ConversationStorage, conversation: Conversation, actorId: string,
  input: Record<string, unknown>, changed: () => void): Promise<DeliveryResult> {
  if (input.operation === "authorize") return {};
  const id = conversation.id;
  const messages = () => storage.listMessages(id).then(value => value ?? []);
  if (input.operation === "list") {
    const rows = await messages();
    for (const message of rows) if (message.delivery) {
      message.delivery.editable = message.participantId === actorId && message.delivery.kind === "queued"
        && message.delivery.state === "pending" && !message.authoredInvocationId && !message.authoredSkill;
      if (message.delivery.kind === "steering") {
        const intent = await storage.getMessageSteeringIntent(message.id);
        if (intent) message.delivery.receipt = steeringReceipt(intent);
      }
    }
    return { messages: rows };
  }
  if (input.operation === "recoverMessage") {
    if (typeof input.messageId !== "string") throw new Error("Invalid message receipt lookup");
    const intent = await storage.getMessageSteeringIntent(input.messageId);
    if (!intent || intent.conversationId !== id) return { error: { code: "target_unavailable" } };
    if (["pending", "dispatching"].includes(intent.phase)) {
      await storage.settleSteeringIntent(id, intent.actorId, intent.requestId, "uncertain"); changed();
    }
    return { receipt: steeringReceipt((await storage.getSteeringIntent(id, intent.actorId, intent.requestId))!) };
  }
  if (input.operation === "mutate") {
    if (typeof input.messageId !== "string" || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1
      || !["edit", "cancel"].includes(String(input.mutation)) || (input.mutation === "edit" && (typeof input.body !== "string" || !input.body.trim() || Buffer.byteLength(input.body) > MAX_MESSAGE_BYTES)))
      throw new Error("Invalid pending mutation");
    const before = (await messages()).find(message => message.id === input.messageId);
    if (!before || before.participantId !== actorId) return { error: { code: "forbidden" } };
    const success = await storage.mutatePendingMessage({ conversationId: id, messageId: before.id, revision: Number(input.expectedRevision) }, actorId,
      input.mutation === "cancel" ? { type: "cancel" } : { type: "edit", body: input.body as string });
    const current = (await messages()).find(message => message.id === before.id)!;
    if (!success) return { error: { code: current.delivery?.revision !== input.expectedRevision && current.delivery
      ? "revision_conflict" : "sealed", current: { revision: current.delivery?.revision ?? 1, state: current.delivery?.state ?? "sealed" } } };
    if (current.delivery) current.delivery.editable = current.delivery.state === "pending";
    changed();
    return { message: current };
  }
  if (typeof input.requestId !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(input.requestId)) throw new Error("Invalid steering request id");
  const requestId = input.requestId;
  if (input.operation === "create") {
    const { targetToken, body, pendingMessage } = input;
    if (typeof targetToken !== "string" || !targetToken || targetToken.length > 256 || typeof body !== "string" || !body.trim() || Buffer.byteLength(body) > MAX_MESSAGE_BYTES
      || typeof input.participantId !== "string" || !conversation.participants.some(p => p.id === input.participantId && p.type === "agent" && p.status !== "disabled")
      || (pendingMessage !== undefined && (!pendingMessage || typeof pendingMessage !== "object" || Array.isArray(pendingMessage)
        || Object.keys(pendingMessage).some(key => !["messageId", "expectedRevision"].includes(key))
        || typeof (pendingMessage as any).messageId !== "string" || !Number.isSafeInteger((pendingMessage as any).expectedRevision) || (pendingMessage as any).expectedRevision < 1))) throw new Error("Invalid steering submission");
    const intent: SteeringIntent = { conversationId: id, actorId, requestId, messageId: createResourceId("message"),
      participantId: input.participantId, targetToken, body, phase: "pending",
      fingerprint: createHash("sha256").update(JSON.stringify([targetToken, body, input.participantId, pendingMessage ?? null])).digest("hex") };
    const result = await storage.createSteeringIntent(intent, pendingMessage as SteeringSubmission["pendingMessage"]);
    if ("error" in result) return result;
    if (result.created) changed();
    return { receipt: steeringReceipt(result.intent), created: result.created };
  }
  const intent = await storage.getSteeringIntent(id, actorId, requestId);
  if (!intent) return { error: { code: "target_unavailable" } };
  if (input.operation === "claim") return { claimed: await storage.claimSteeringIntent(id, actorId, requestId) };
  if (input.operation === "settle") {
    if (!["accepted", "not_delivered", "uncertain"].includes(String(input.phase))
      || (input.phase === "not_delivered" && !["target_stale", "target_unavailable", "forbidden", "attachments_unsupported"].includes(String(input.reason)))) throw new Error("Invalid steering settlement");
    await storage.settleSteeringIntent(id, actorId, requestId, input.phase as "accepted" | "not_delivered" | "uncertain", input.reason as SteeringIntent["reason"]);
    changed();
  } else if (input.operation === "read" && input.recover === true && ["pending", "dispatching"].includes(intent.phase)) {
    // An abandoned persisted claim cannot authorize another Runtime side effect.
    await storage.settleSteeringIntent(id, actorId, requestId, "uncertain"); changed();
  } else if (input.operation !== "read") throw new Error("Invalid delivery operation");
  return { receipt: steeringReceipt((await storage.getSteeringIntent(id, actorId, requestId))!) };
}
