import type { ConversationMetadata } from "@minu/channels-core/types";

export function isRoutineTarget(conversation: ConversationMetadata, identityId: string) {
  return !conversation.thread && !conversation.deletionPending
    && conversation.participants.some(p => p.id === identityId && p.type === "human" && p.status === "active")
    && conversation.participants.some(p => p.type === "agent" && p.status === "active");
}
