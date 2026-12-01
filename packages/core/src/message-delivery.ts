/** Storage-only admission contract. Authentication belongs to the calling service. */
export interface MessageRevision {
  conversationId: string;
  messageId: string;
  revision: number;
}

export type MessageDeliveryState = "pending" | "sealed" | "canceled" | "steering";
export interface MessageDelivery {
  revision: number;
  state: MessageDeliveryState;
}

export type PendingMessageMutation =
  | { type: "edit"; body: string }
  | { type: "cancel" };

export type SteeringUnavailableReason = "not_working" | "unsupported" | "unverified" | "images_unsupported" | "not_member" | "unavailable";

/** turnScope is the public Conversation/thread id, never a Runtime session id. */
export type SteeringEligibility = { participantId: string; turnScope: string; triggerSequence?: number } & (
  | { canSteer: true; targetToken: string; reason?: never }
  | { canSteer: false; targetToken?: never; reason: SteeringUnavailableReason }
);

export type SteeringReceipt = { requestId: string; messageId: string; participantId: string } & (
  | { state: "pending" | "accepted" | "uncertain"; notDeliveredReason?: never }
  | { state: "not_delivered"; notDeliveredReason: "target_stale" | "target_unavailable" | "forbidden" | "attachments_unsupported" }
);

export interface ConversationMessageDelivery {
  revision: number;
  kind: "queued" | "steering";
  state: "pending" | "sealed" | "canceled";
  /** Viewer-specific; must be recomputed after authorization, not persisted or broadcast. */
  editable: boolean;
  receipt?: SteeringReceipt;
}

export interface SteeringSubmission {
  participantId: string;
  requestId: string;
  targetToken: string;
  body: string;
  /** Convert this exact revision in place; body must match the stored message. */
  pendingMessage?: { messageId: string; expectedRevision: number };
}

export type MessageMutationErrorCode = "revision_conflict" | "sealed" | "target_stale" | "target_unavailable" | "forbidden" | "unknown_outcome" | "request_id_conflict" | "attachments_unsupported";
export interface MessageMutationError {
  code: MessageMutationErrorCode;
  /** Omitted when the caller is not authorized to read the message. */
  current?: { revision: number; state: ConversationMessageDelivery["state"] };
}

export interface MessageAdmissionStorage {
  /** All-or-nothing across Conversations/recipients; sealed matching revisions can be readmitted. */
  admitMessages(messages: MessageRevision[]): Promise<boolean>;
  /** Author check and revision/state CAS happen in the same write transaction. */
  mutatePendingMessage(message: MessageRevision, authorId: string, mutation: PendingMessageMutation): Promise<boolean>;
}
