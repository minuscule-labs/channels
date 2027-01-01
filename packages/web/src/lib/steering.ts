import type { LocalConversationAgent } from "@minu/channels-control/contracts";
import type { Participant } from "@minu/channels-core/types";
import type {
  DeliveredMessage,
  MessageMutationError,
  SteeringEligibility,
  SteeringNotDeliveredReason,
  SteeringReceipt,
  SteeringUnavailableReason,
} from "./steering-contract";

export type ComposerEnterAction = "steer" | "newline" | "submit";

/** Cmd/Ctrl+Shift+Enter must be classified before the Cmd/Ctrl+Enter newline shortcut. */
export function composerEnterAction(event: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): ComposerEnterAction | undefined {
  if (event.key !== "Enter") return undefined;
  if (event.metaKey || event.ctrlKey) return event.shiftKey ? "steer" : "newline";
  return event.shiftKey ? undefined : "submit";
}

export const STEER_SHORTCUT_KEYS = "Meta+Shift+Enter Control+Shift+Enter";

export function steerShortcutLabel(mac: boolean): string {
  return mac ? "⌘⇧↵" : "Ctrl+Shift+Enter";
}

export type AgentActivityState = { identityId: string; state: string; waitingAfterSequence?: number; device?: LocalConversationAgent["device"]; activity?: Pick<NonNullable<LocalConversationAgent["activity"]>, "phase" | "triggerSequence"> };

/** A Runtime turn is in progress and not already being canceled. Eligibility remains the server's decision. */
export function isWorkingAgent(agent?: AgentActivityState): boolean {
  return agent?.state === "running" && Boolean(agent.activity) && agent.activity?.phase !== "canceling";
}

export type SteeringBlock =
  | "control_unavailable" | "not_working" | "multiple_targets" | "checking" | "check_failed" | "other_scope"
  | "target_changed" | "unresolved" | "skill" | "images" | "reply" | "empty" | "too_large" | "recipients" | "unsaved_edit"
  | SteeringUnavailableReason;

export type EligibilityState =
  | { status: "pending" }
  | { status: "error" }
  | { status: "success"; data: SteeringEligibility };

export type SteeringReadiness =
  | { offered: false; ready: false; reason: SteeringBlock }
  | { offered: true; participantId: string; ready: false; reason: SteeringBlock }
  | { offered: true; participantId: string; ready: true; targetToken: string };

/** First working agent among the selected recipients; Steer is only offered while one is working. */
export function workingTarget(targets: readonly string[], participants: readonly Participant[], agents: readonly AgentActivityState[] | undefined): string | undefined {
  return targets.find((id) => participants.some((participant) => participant.id === id && participant.type === "agent" && participant.status !== "disabled")
    && isWorkingAgent(agents?.find((agent) => agent.identityId === id)));
}

/** Server eligibility for an exact composer/thread scope. A result for another participant is stale. */
export function eligibilityBlock(participantId: string, scope: string, eligibility: EligibilityState): SteeringBlock | { targetToken: string } {
  if (eligibility.status === "pending") return "checking";
  if (eligibility.status === "error") return "check_failed";
  const data = eligibility.data;
  if (data.participantId !== participantId) return "checking";
  if (!data.canSteer) return data.reason;
  if (data.turnScope !== scope) return "other_scope";
  return { targetToken: data.targetToken };
}

export interface ComposerSteeringInput {
  controlAvailable: boolean;
  scope: string;
  targets: readonly string[];
  participants: readonly Participant[];
  agents: readonly AgentActivityState[] | undefined;
  eligibility: EligibilityState;
  draft: { unresolvedAttempt: boolean; skill: boolean; images: boolean; reply: boolean; empty: boolean; tooLarge: boolean; recipientInvalid: boolean };
}

export function composerSteering(input: ComposerSteeringInput): SteeringReadiness {
  if (!input.controlAvailable) return { offered: false, ready: false, reason: "control_unavailable" };
  const participantId = workingTarget(input.targets, input.participants, input.agents);
  if (!participantId) return { offered: false, ready: false, reason: "not_working" };
  const blocked = (reason: SteeringBlock): SteeringReadiness => ({ offered: true, participantId, ready: false, reason });
  if (input.targets.length !== 1) return blocked("multiple_targets");
  const target = eligibilityBlock(participantId, input.scope, input.eligibility);
  if (typeof target === "string") return blocked(target);
  const { draft } = input;
  if (draft.unresolvedAttempt) return blocked("unresolved");
  if (draft.skill) return blocked("skill");
  if (draft.images) return blocked("images");
  if (draft.reply) return blocked("reply");
  if (draft.recipientInvalid) return blocked("recipients");
  if (draft.empty) return blocked("empty");
  if (draft.tooLarge) return blocked("too_large");
  return { offered: true, participantId, ready: true, targetToken: target.targetToken };
}

/** Pre-submit refresh may only confirm the reviewed target; it never substitutes a newer turn. */
export function confirmReviewedTarget(reviewedToken: string, participantId: string, scope: string, refreshed: SteeringEligibility): SteeringBlock | undefined {
  const result = eligibilityBlock(participantId, scope, { status: "success", data: refreshed });
  if (typeof result === "string") return result === "checking" ? "target_changed" : result;
  return result.targetToken === reviewedToken ? undefined : "target_changed";
}

export function steeringBlockMessage(reason: SteeringBlock, handle = "the agent"): string {
  switch (reason) {
    case "control_unavailable": return "Steering isn’t available from this MinuCrew server.";
    case "not_working": return "No recipient agent is working right now. Send queues the message.";
    case "multiple_targets": return "Steering needs exactly one agent recipient.";
    case "checking": return `Checking whether ${handle} can be steered…`;
    case "check_failed": return `Couldn’t confirm whether ${handle} can be steered. Send still queues the message.`;
    case "other_scope": return `${handle} is working in another conversation or thread. Steer it there.`;
    case "target_changed": return `${handle}’s turn changed. Nothing was sent. Review the new turn and steer again.`;
    case "unresolved": return "Check the earlier steering status before steering again.";
    case "skill": return "Skill requests can’t steer. Send queues the skill.";
    case "images": return "Steering can’t include images. Remove them, or Send to queue.";
    case "images_unsupported": return `${handle}’s Runtime can’t receive images while steering.`;
    case "reply": return "Replies can’t steer. Send queues the reply.";
    case "empty": return "Write guidance to steer.";
    case "too_large": return "This message is too large to send.";
    case "recipients": return "Fix the recipients before steering.";
    case "unsaved_edit": return "Save or discard your edit before steering.";
    case "not_member": return "You can’t steer agents in this conversation.";
    case "unsupported": return `${handle}’s Runtime doesn’t support steering. Send queues the message.`;
    case "unverified": return `Steering isn’t verified for ${handle}’s Runtime yet. Send queues the message.`;
    case "unavailable": return `${handle} can’t be steered right now. Send queues the message.`;
  }
}

const notDeliveredText: Record<SteeringNotDeliveredReason, string> = {
  target_stale: "the agent’s turn ended or changed first",
  target_unavailable: "the agent became unavailable",
  forbidden: "you aren’t allowed to steer this agent",
  attachments_unsupported: "steering can’t include images",
};

/** A queued message has no Send fallback to mention: whatever happens, it stays queued. */
export function queuedSteerMessage(reason: SteeringBlock, handle: string): string {
  switch (reason) {
    case "not_working": return `${handle} isn’t working right now. This message stays queued.`;
    case "check_failed": return `Couldn’t confirm whether ${handle} can be steered. This message stays queued.`;
    case "images": return "Steering can’t include images.";
    case "unsupported": return `${handle}’s Runtime doesn’t support steering.`;
    case "unverified": return `Steering isn’t verified for ${handle}’s Runtime yet.`;
    case "unavailable": return `${handle} can’t be steered right now.`;
    default: return steeringBlockMessage(reason, handle);
  }
}

export function receiptLabel(receipt: SteeringReceipt): { label: string; detail?: string; tone: "muted" | "accent" | "warning" | "danger" } {
  switch (receipt.state) {
    case "pending": return { label: "Steering pending", detail: "Waiting for the Runtime to respond. It won’t be resent.", tone: "muted" };
    // Success speaks for itself; only unresolved or failed states explain recovery.
    case "accepted": return { label: "Accepted by Runtime", tone: "accent" };
    case "uncertain": return { label: "Outcome unknown", detail: "MinuCrew couldn’t confirm delivery and won’t resend it automatically.", tone: "warning" };
    case "not_delivered": return { label: "Not delivered", detail: `Not delivered: ${notDeliveredText[receipt.notDeliveredReason]}.`, tone: "danger" };
  }
}

export type SubmitFailure = { kind: "rejected"; message: string } | { kind: "unknown" };

/** Only the discriminated contract proves nothing was dispatched; everything else needs a receipt lookup. */
export function steeringSubmitFailure(error: MessageMutationError | undefined): SubmitFailure {
  switch (error?.code) {
    case "target_stale": return { kind: "rejected", message: "Nothing was sent: the agent’s turn changed. Review the new turn and steer again." };
    case "target_unavailable": return { kind: "rejected", message: "Nothing was sent: the agent is no longer available to steer." };
    case "forbidden": return { kind: "rejected", message: "Nothing was sent: you aren’t allowed to steer this agent." };
    case "attachments_unsupported": return { kind: "rejected", message: "Nothing was sent: steering can’t include images." };
    case "request_id_conflict": return { kind: "rejected", message: "Nothing new was sent: this request id was already used for different content." };
    case "revision_conflict": return { kind: "rejected", message: "Nothing was sent: the queued message changed. Review it and try again." };
    case "sealed": return { kind: "rejected", message: "Nothing was sent: the queued message was already delivered." };
    default: return { kind: "unknown" };
  }
}

export type EditFailure = "delivered" | "canceled" | "changed" | "forbidden" | "unknown";

export function pendingMutationFailure(error: MessageMutationError | undefined): EditFailure {
  if (!error) return "unknown";
  if (error.code === "forbidden") return "forbidden";
  if (error.current?.state === "canceled") return "canceled";
  if (error.code === "sealed" || error.current?.state === "sealed") return "delivered";
  if (error.code === "revision_conflict") return "changed";
  return "unknown";
}

export function editFailureMessage(failure: EditFailure, action: "edit" | "cancel"): string {
  switch (failure) {
    case "delivered": return action === "edit"
      ? "Delivery began before your edit could be saved. Your edited text is kept here."
      : "Delivery began before the message could be canceled.";
    case "canceled": return action === "edit" ? "This message was canceled. Your edited text is kept here." : "This message is already canceled.";
    case "changed": return "This message changed since you started. Review the latest version.";
    case "forbidden": return action === "edit" ? "You can’t edit this message." : "You can’t cancel this message.";
    case "unknown": return action === "edit" ? "Couldn’t confirm the edit. Your text is kept; saving again is safe." : "Couldn’t confirm the cancellation. Trying again is safe.";
  }
}

export type PendingMessageView =
  | { kind: "none" }
  | { kind: "canceled" }
  | { kind: "queued"; actions: false; note?: "skill_immutable" }
  /** `steerTarget` is the single recipient a queued message could be converted for; the server still decides. */
  | { kind: "queued"; actions: true; steerTarget?: string; steerBlock?: SteeringBlock }
  | { kind: "steering"; receipt?: SteeringReceipt; canLookup: boolean };

/** Viewer-specific: only the server's `editable` projection unlocks mutations; authored invocations stay immutable. */
export function pendingMessageView(message: DeliveredMessage, viewerId: string | undefined): PendingMessageView {
  const delivery = message.delivery;
  if (!delivery) return { kind: "none" };
  if (delivery.state === "canceled") return { kind: "canceled" };
  const author = Boolean(viewerId) && message.participantId === viewerId;
  if (delivery.kind === "steering") {
    const receipt = delivery.receipt;
    return { kind: "steering", receipt, canLookup: author && Boolean(receipt) && (receipt!.state === "pending" || receipt!.state === "uncertain") };
  }
  if (delivery.state !== "pending") return { kind: "none" };
  if (message.authoredInvocationId || message.authoredSkill) return { kind: "queued", actions: false, note: "skill_immutable" };
  if (!author || !delivery.editable) return { kind: "queued", actions: false };
  if (message.to.length !== 1 || message.to[0] === "@conversation") return { kind: "queued", actions: true, steerBlock: "multiple_targets" };
  if (message.attachments?.length) return { kind: "queued", actions: true, steerTarget: message.to[0], steerBlock: "images" };
  return { kind: "queued", actions: true, steerTarget: message.to[0] };
}

/** The viewer's newest message that the server still lets them edit; Up from an empty composer opens it. */
export function latestEditablePendingMessage<T extends DeliveredMessage>(messages: readonly T[], viewerId: string | undefined): T | undefined {
  let latest: T | undefined;
  for (const message of messages) {
    const view = pendingMessageView(message, viewerId);
    if (view.kind === "queued" && view.actions && (!latest || message.sequence > latest.sequence)) latest = message;
  }
  return latest;
}

/** Plain ArrowUp in a genuinely empty composer: no text, skill, images or reply, and no open picker. */
export function opensPendingEdit(event: { key: string; shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean },
  composer: { body: string; skill: boolean; images: number; reply: boolean }): boolean {
  return event.key === "ArrowUp" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
    && composer.body === "" && !composer.skill && composer.images === 0 && !composer.reply;
}

export function withDeliveries<T extends DeliveredMessage>(messages: readonly T[], deliveries: ReadonlyMap<string, NonNullable<DeliveredMessage["delivery"]>> | undefined): T[] {
  if (!deliveries?.size) return [...messages];
  return messages.map((message) => {
    const delivery = deliveries.get(message.id);
    return delivery ? { ...message, delivery } : message;
  });
}

/** Persisted before the request so a lost response can only be resolved by lookup. */
export interface SteeringAttempt {
  requestId: string;
  conversationId: string;
  participantId: string;
  targetToken: string;
  body: string;
  receipt?: SteeringReceipt;
}

const receiptStates = new Set(["pending", "accepted", "uncertain", "not_delivered"]);

function parseReceipt(value: unknown): SteeringReceipt | undefined {
  if (!value || typeof value !== "object") return undefined;
  const receipt = value as Record<string, unknown>;
  if (typeof receipt.requestId !== "string" || typeof receipt.messageId !== "string" || typeof receipt.participantId !== "string"
    || typeof receipt.state !== "string" || !receiptStates.has(receipt.state)) return undefined;
  if (receipt.state === "not_delivered" && typeof receipt.notDeliveredReason !== "string") return undefined;
  return value as SteeringReceipt;
}

export function parseSteeringAttempt(raw: string | null, conversationId: string): SteeringAttempt | undefined {
  try {
    const value = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!value || value.conversationId !== conversationId) return undefined;
    if (![value.requestId, value.participantId, value.targetToken, value.body].every((field) => typeof field === "string")) return undefined;
    const receipt = value.receipt === undefined ? undefined : parseReceipt(value.receipt);
    if (value.receipt !== undefined && !receipt) return undefined;
    return { requestId: value.requestId as string, conversationId, participantId: value.participantId as string,
      targetToken: value.targetToken as string, body: value.body as string, ...(receipt ? { receipt } : {}) };
  } catch { return undefined; }
}

/** No receipt yet: the request may or may not have dispatched. */
export function attemptUnresolved(attempt: SteeringAttempt | undefined): boolean {
  return Boolean(attempt && !attempt.receipt);
}

export interface PendingEditDraft {
  baseRevision: number;
  body: string;
  outcome?: "delivered" | "canceled";
}

export function editDraftKey(conversationId: string, messageId: string, viewerId: string): string {
  return `minu.conversations.pending-edit.${conversationId}.${messageId}.${viewerId}`;
}

export function parseEditDraft(raw: string | null): PendingEditDraft | undefined {
  try {
    const value = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!value || !Number.isSafeInteger(value.baseRevision) || typeof value.body !== "string") return undefined;
    const outcome = value.outcome === "delivered" || value.outcome === "canceled" ? value.outcome : undefined;
    return { baseRevision: value.baseRevision as number, body: value.body, ...(outcome ? { outcome } : {}) };
  } catch { return undefined; }
}
