import type { ConversationMessage, DeliveryResult, MessageMutationError, SteeringEligibility, SteeringReceipt, SteeringSubmission } from "@minu/channels-core";
import type { LocalControlAgentLifecyclePort, LocalControlConversationDirectory } from "./server.ts";

export class DeliveryControlError extends Error {
  constructor(readonly detail: MessageMutationError, readonly status = detail.code === "forbidden" ? 403 : 409) {
    super(detail.code); this.name = "DeliveryControlError";
  }
}
export class SteeringControl {
  private readonly active = new Set<string>();
  private readonly submissions = new Map<string, Promise<SteeringReceipt>>();
  constructor(private readonly conversations: LocalControlConversationDirectory, private readonly lifecycle?: LocalControlAgentLifecyclePort) {}
  private key(conversationId: string, actorId: string, requestId: string) { return JSON.stringify([conversationId, actorId, requestId]); }
  private async operation(conversationId: string, actorId: string, input: Record<string, unknown>): Promise<DeliveryResult> {
    if (!this.conversations.deliveryOperation) throw new DeliveryControlError({ code: "target_unavailable" });
    let result: DeliveryResult;
    try { result = await this.conversations.deliveryOperation(conversationId, { ...input, actorId }); }
    catch (error) {
      if (error && typeof error === "object" && (error as { status?: number }).status === 400)
        throw new DeliveryControlError({ code: "target_unavailable" }, 400);
      throw error;
    }
    if (result.error) throw new DeliveryControlError(result.error);
    return result;
  }
  async messages(conversationId: string, actorId: string): Promise<ConversationMessage[]> {
    const rows = (await this.operation(conversationId, actorId, { operation: "list" })).messages!;
    for (const message of rows) {
      const receipt = message.delivery?.receipt;
      if (receipt?.state === "pending" && !this.active.has(this.key(conversationId, message.participantId, receipt.requestId)))
        message.delivery!.receipt = (await this.operation(conversationId, actorId, { operation: "recoverMessage", messageId: message.id })).receipt;
    }
    return rows;
  }
  async mutate(conversationId: string, actorId: string, messageId: string, mutation: "edit" | "cancel", value: unknown): Promise<ConversationMessage> {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["body", "expectedRevision"].includes(key)))
      throw new DeliveryControlError({ code: "revision_conflict" }, 400);
    const input = value as Record<string, unknown>;
    const result = await this.operation(conversationId, actorId, { operation: "mutate", messageId, mutation, ...input }).catch(error => {
      if (error instanceof DeliveryControlError) throw error;
      throw new DeliveryControlError({ code: "unknown_outcome" }, 503);
    });
    return result.message!;
  }
  async eligibility(conversationId: string, actorId: string, participantId: string): Promise<SteeringEligibility> {
    await this.operation(conversationId, actorId, { operation: "authorize" });
    const conversation = await this.conversations.getConversation(conversationId);
    if (!conversation.participants.some(p => p.id === participantId && p.type === "agent" && p.status !== "disabled"))
      return { participantId, turnScope: conversationId, canSteer: false, reason: "not_member" };
    return this.lifecycle?.steeringEligibility?.(conversationId, participantId)
      ?? { participantId, turnScope: conversationId, canSteer: false, reason: "unsupported" };
  }
  async receipt(conversationId: string, actorId: string, requestId: string): Promise<SteeringReceipt> {
    try {
      const result = await this.operation(conversationId, actorId, { operation: "read", requestId,
        recover: !this.active.has(this.key(conversationId, actorId, requestId)) });
      return result.receipt!;
    } catch (error) {
      if (error instanceof DeliveryControlError && error.detail.code === "target_unavailable")
        throw new DeliveryControlError(error.detail, 404);
      throw error;
    }
  }
  async submit(conversationId: string, actorId: string, value: unknown): Promise<SteeringReceipt> {
    if (value && typeof value === "object" && ["images", "attachments", "attachmentIds"].some(key => Object.hasOwn(value, key)))
      throw new DeliveryControlError({ code: "attachments_unsupported" }, 400);
    if (!value || typeof value !== "object" || Array.isArray(value)
      || Object.keys(value).some(key => !["participantId", "requestId", "targetToken", "body", "pendingMessage"].includes(key)))
      throw new DeliveryControlError({ code: "target_unavailable" }, 400);
    const input = value as SteeringSubmission;
    const key = this.key(conversationId, actorId, input.requestId);
    const previous = this.submissions.get(key) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(async () => {
      // Cover persistence and invalidation as well as dispatch: a receipt can be
      // observed before the create operation's transport response arrives.
      this.active.add(key);
      try { return await this.submitOnce(conversationId, actorId, input); }
      finally { this.active.delete(key); }
    });
    this.submissions.set(key, task);
    try { return await task; }
    catch (error) {
      if (error instanceof DeliveryControlError) throw error;
      throw new DeliveryControlError({ code: "unknown_outcome" }, 503);
    }
    finally { if (this.submissions.get(key) === task) this.submissions.delete(key); }
  }

  private async submitOnce(conversationId: string, actorId: string, input: SteeringSubmission): Promise<SteeringReceipt> {
    const result = await this.operation(conversationId, actorId, { ...input, operation: "create" });
    // Same request id always observes the durable record; it never sends again.
    if (!result.created) return result.receipt!;
    const claimed = await this.operation(conversationId, actorId, { operation: "claim", requestId: input.requestId });
    if (claimed.claimed) {
      let outcome: { state: "accepted" | "not_delivered" | "uncertain"; reason?: "target_stale" | "target_unavailable" | "forbidden" };
      try {
        await this.operation(conversationId, actorId, { operation: "authorize" });
        outcome = await this.lifecycle?.steerReviewed?.(conversationId, input.participantId, input.targetToken, input.body)
          ?? { state: "not_delivered", reason: "target_unavailable" };
      } catch { outcome = { state: "uncertain" }; }
      await this.operation(conversationId, actorId, { operation: "settle", requestId: input.requestId, phase: outcome.state, reason: outcome.reason });
    }
    return (await this.operation(conversationId, actorId, { operation: "read", requestId: input.requestId })).receipt!;
  }
}
