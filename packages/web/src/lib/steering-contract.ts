import type { ConversationMessage, SteeringReceipt } from "@minu/channels-core";

export type {
  ConversationMessageDelivery,
  MessageMutationError,
  MessageMutationErrorCode,
  SteeringEligibility,
  SteeringReceipt,
  SteeringSubmission,
  SteeringUnavailableReason,
} from "@minu/channels-core";

export type SteeringNotDeliveredReason = Extract<SteeringReceipt, { state: "not_delivered" }>["notDeliveredReason"];
export type DeliveredMessage = ConversationMessage;
