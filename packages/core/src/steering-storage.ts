import type { ConversationMessage } from "./types.ts";
import type { MessageMutationError, SteeringReceipt, SteeringSubmission } from "./message-delivery.ts";

/** Internal storage record. Never return tokens/fingerprints through public receipts. */
export interface SteeringIntent {
  conversationId: string;
  actorId: string;
  requestId: string;
  messageId: string;
  participantId: string;
  targetToken: string;
  body: string;
  fingerprint: string;
  phase: "pending" | "dispatching" | "accepted" | "not_delivered" | "uncertain";
  reason?: Extract<SteeringReceipt, { state: "not_delivered" }>["notDeliveredReason"];
}
export type SteeringIntentResult = { intent: SteeringIntent; created: boolean } | { error: MessageMutationError };
export interface SteeringStorage {
  createSteeringIntent(intent: SteeringIntent, pending?: SteeringSubmission["pendingMessage"]): Promise<SteeringIntentResult>;
  getSteeringIntent(conversationId: string, actorId: string, requestId: string): Promise<SteeringIntent | undefined>;
  getMessageSteeringIntent(messageId: string): Promise<SteeringIntent | undefined>;
  claimSteeringIntent(conversationId: string, actorId: string, requestId: string): Promise<boolean>;
  settleSteeringIntent(conversationId: string, actorId: string, requestId: string,
    phase: "accepted" | "not_delivered" | "uncertain", reason?: SteeringIntent["reason"]): Promise<void>;
}
export function steeringReceipt(intent: SteeringIntent): SteeringReceipt {
  const base = { requestId: intent.requestId, messageId: intent.messageId, participantId: intent.participantId };
  return intent.phase === "not_delivered"
    ? { ...base, state: "not_delivered", notDeliveredReason: intent.reason ?? "target_unavailable" }
    : { ...base, state: intent.phase === "dispatching" ? "pending" : intent.phase };
}
export type DeliveryResult = { message?: ConversationMessage; messages?: ConversationMessage[]; receipt?: SteeringReceipt;
  created?: boolean; claimed?: boolean; error?: MessageMutationError };
