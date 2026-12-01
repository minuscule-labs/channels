import type { ConversationMessage } from "@minu/channels-core/types";
import type {
  ConversationMessageDelivery,
  MessageMutationError,
  MessageMutationErrorCode,
  SteeringEligibility,
  SteeringReceipt,
  SteeringSubmission,
} from "./steering-contract";
import { confirmReviewedTarget, steeringSubmitFailure, type SteeringAttempt, type SteeringBlock } from "./steering";

/** Authenticated local-control operations agreed in backend-contract-draft.md. */
export interface SteeringControl {
  steeringEligibility(conversationId: string, participantId: string): Promise<SteeringEligibility>;
  submitSteering(conversationId: string, submission: SteeringSubmission): Promise<SteeringReceipt>;
  /** Lookup only; never dispatches. */
  steeringReceipt(conversationId: string, requestId: string): Promise<SteeringReceipt>;
}

/** Matches LocalControlClient on feat/steering-backend. */
export interface PendingMessageControl {
  editPendingMessage(conversationId: string, messageId: string, input: { expectedRevision: number; body: string }): Promise<ConversationMessage & { delivery?: ConversationMessageDelivery }>;
  cancelPendingMessage(conversationId: string, messageId: string, expectedRevision: number): Promise<ConversationMessage & { delivery?: ConversationMessageDelivery }>;
  /** Authenticated viewer-specific projection; `delivery` never appears in public message payloads. */
  conversationMessages(conversationId: string): Promise<Array<ConversationMessage & { delivery?: ConversationMessageDelivery }>>;
}

const steeringMethods = ["steeringEligibility", "submitSteering", "steeringReceipt"] as const;
const pendingMethods = ["editPendingMessage", "cancelPendingMessage", "conversationMessages"] as const;

function implementsAll(client: object, methods: readonly string[]): boolean {
  return methods.every((method) => typeof (client as Record<string, unknown>)[method] === "function");
}

function featureEnabled(capabilities: unknown, feature: string): boolean {
  const features = (capabilities as { features?: Record<string, unknown> } | undefined)?.features;
  return features?.[feature] === true;
}

/** Live controls exist only when the real client methods and a verified server capability both exist. */
export function resolveSteeringControl(client: object, capabilities: unknown): SteeringControl | undefined {
  return featureEnabled(capabilities, "messageSteering") && implementsAll(client, steeringMethods)
    ? client as unknown as SteeringControl : undefined;
}

export function resolvePendingMessageControl(client: object, capabilities: unknown): PendingMessageControl | undefined {
  return featureEnabled(capabilities, "pendingMessageEdits") && implementsAll(client, pendingMethods)
    ? client as unknown as PendingMessageControl : undefined;
}

const mutationCodes = new Set<MessageMutationErrorCode>(["revision_conflict", "sealed", "target_stale", "target_unavailable", "forbidden", "unknown_outcome", "request_id_conflict", "attachments_unsupported"]);
const deliveryStates = new Set(["pending", "sealed", "canceled"]);

function parseMutation(value: unknown): MessageMutationError | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { code, current } = value as { code?: unknown; current?: { revision?: unknown; state?: unknown } };
  if (typeof code !== "string" || !mutationCodes.has(code as MessageMutationErrorCode)) return undefined;
  const validCurrent = current && Number.isSafeInteger(current.revision) && typeof current.state === "string" && deliveryStates.has(current.state);
  return validCurrent
    ? { code: code as MessageMutationErrorCode, current: { revision: current.revision as number, state: current.state as "pending" | "sealed" | "canceled" } }
    : { code: code as MessageMutationErrorCode };
}

/** Recognizes only the discriminated contract (LocalControlClientError.delivery); anything else is an unknown outcome. */
export function mutationErrorOf(error: unknown): MessageMutationError | undefined {
  if (!error || typeof error !== "object") return undefined;
  return parseMutation((error as { delivery?: unknown }).delivery) ?? parseMutation(error);
}

export function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { status?: unknown }).status === 404);
}

export type SteeringOutcome =
  /** Nothing was sent: the pre-submit check failed. */
  | { kind: "blocked"; reason: SteeringBlock }
  | { kind: "receipt"; receipt: SteeringReceipt }
  /** The server proved nothing was dispatched. */
  | { kind: "rejected"; message: string }
  /** Lost response or unknown outcome: resolve only by lookup, never by resubmitting. */
  | { kind: "unknown"; attempt: SteeringAttempt };

export interface SteeringRequest {
  conversationId: string;
  participantId: string;
  reviewedToken: string;
  body: string;
  pendingMessage?: { messageId: string; expectedRevision: number };
  /** Fresh server read used only to confirm the reviewed target. */
  refreshEligibility(): Promise<SteeringEligibility>;
  /** Called before the request is sent and again with its receipt; undefined clears it. */
  persist(attempt: SteeringAttempt | undefined): void;
  createId?(): string;
}

export async function performSteering(control: SteeringControl, request: SteeringRequest): Promise<SteeringOutcome> {
  let refreshed: SteeringEligibility;
  try { refreshed = await request.refreshEligibility(); }
  catch { return { kind: "blocked", reason: "check_failed" }; }
  const changed = confirmReviewedTarget(request.reviewedToken, request.participantId, request.conversationId, refreshed);
  if (changed) return { kind: "blocked", reason: changed };
  const attempt: SteeringAttempt = {
    requestId: (request.createId ?? (() => crypto.randomUUID()))(),
    conversationId: request.conversationId,
    participantId: request.participantId,
    targetToken: request.reviewedToken,
    body: request.body,
  };
  request.persist(attempt);
  try {
    const receipt = await control.submitSteering(request.conversationId, {
      participantId: attempt.participantId,
      requestId: attempt.requestId,
      targetToken: attempt.targetToken,
      body: attempt.body,
      ...(request.pendingMessage ? { pendingMessage: { ...request.pendingMessage } } : {}),
    });
    request.persist(receipt.state === "pending" || receipt.state === "uncertain" ? { ...attempt, receipt } : undefined);
    return { kind: "receipt", receipt };
  } catch (error) {
    const failure = steeringSubmitFailure(mutationErrorOf(error));
    if (failure.kind === "rejected") {
      request.persist(undefined);
      return failure;
    }
    return { kind: "unknown", attempt };
  }
}

export type SteeringLookup =
  | { kind: "receipt"; receipt: SteeringReceipt }
  /** No record yet. The request may still arrive; it is not safe to treat as not delivered. */
  | { kind: "not_found" }
  | { kind: "unavailable" };

export async function lookupSteering(control: SteeringControl, conversationId: string, requestId: string): Promise<SteeringLookup> {
  try { return { kind: "receipt", receipt: await control.steeringReceipt(conversationId, requestId) }; }
  catch (error) { return isNotFound(error) ? { kind: "not_found" } : { kind: "unavailable" }; }
}
