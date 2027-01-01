import { randomUUID } from "node:crypto";
import type { ConversationMessage, ConversationService } from "@minu/channels-core";
import type { HostDeliveryStore, HostRoute } from "@minu/channels-relay-storage-drizzle";
import type { LocalConversationAgentState } from "./contracts.ts";
import type { HostEnrollment } from "./host-enrollment.ts";
import { TeamAccessError } from "./team-auth.ts";
import type { ConnectorCommand, ConnectorReply } from "./host-protocol.ts";

export type DeviceConnection = Awaited<ReturnType<HostEnrollment["exchange"]>>;
const leaseMs = 30_000;
function denied(): never { throw new TeamAccessError("forbidden", 403, "Connected delivery unavailable."); }
const started = (route: HostRoute) => route.stage === "admitted" || route.stage === "uncertain";
const pending = (route: HostRoute) => route.stage !== "ready" && route.stage !== "committed";
const addressed = (message: ConversationMessage, agent: string) => message.to.includes(agent)
  && !message.to.includes("@conversation") && message.delivery?.state !== "canceled"
  && message.delivery?.kind === "queued" && !message.authoredInvocationId;

/** The public message log is durable, including while the device is disconnected.
 * No device can select an author, write an arbitrary message or pick its own work. */
export class HostDelivery {
  private readonly live = new Map<string, DeviceConnection>();
  private readonly offsets = new WeakMap<DeviceConnection, number>();
  constructor(readonly enrollment: HostEnrollment, readonly service: ConversationService,
    readonly connectedOnly: (configId: string) => boolean) {}
  private now() { return this.enrollment.auth.now(); }

  async open(proof: unknown) {
    const connection = await this.enrollment.exchange(proof);
    if (!this.connectedOnly(connection.scope.configId)) denied();
    this.live.set(connection.scope.assignmentId, connection);
    return connection;
  }
  close(connection: DeviceConnection) {
    if (this.live.get(connection.scope.assignmentId) === connection) this.live.delete(connection.scope.assignmentId);
  }
  private async allowed(workspaceId: string, conversationId: string, agent: string, sender?: string) {
    const resources = this.service.storage;
    const conversation = await resources.getConversationMetadata(conversationId);
    if (!conversation || conversation.workspaceId !== workspaceId || conversation.deletionPending || conversation.thread?.task
      || !conversation.participants.some(p => p.id === agent && p.type === "agent" && p.status !== "disabled")
      || (await this.service.getConversationLifecycle(conversationId)).state !== "active") return false;
    if (!sender) return true;
    return conversation.participants.some(p => p.id === sender && p.type === "human" && p.status !== "disabled")
      && (await resources.getWorkspaceMember(workspaceId, sender))?.status === "active"
      && (await resources.getIdentity(sender))?.status === "active";
  }
  async start(workspaceId: string, configId: string, conversationId: string, actorId: string, assignmentId: string) {
    if (!this.connectedOnly(configId)) denied();
    await this.enrollment.withAssignment(workspaceId, configId, async (routes, assignment) => {
      if (assignment.id !== assignmentId || !await this.allowed(workspaceId, conversationId, assignment.agentIdentityId, actorId)) denied();
      // Explicit Start never replays messages addressed before this assignment was selected.
      const [head] = await this.service.listMessages(conversationId, { beforeSequence: Number.MAX_SAFE_INTEGER, limit: 1 });
      await routes.start(assignment.id, conversationId, head?.sequence ?? 0);
    });
  }
  async availability(workspaceId: string, configId: string): Promise<"online" | "offline" | "unavailable"> {
    try {
      return await this.enrollment.withAssignment(workspaceId, configId, async (_, assignment) =>
        this.live.get(assignment.id)?.generation === assignment.generation ? "online" as const : "offline" as const);
    } catch { return "unavailable"; }
  }
  async status(workspaceId: string, configId: string, conversationId: string): Promise<{
    state: LocalConversationAgentState; assignmentId?: string; waitingAfterSequence?: number;
    cursor?: number; turnSequence?: number;
  }> {
    try {
      return await this.enrollment.withAssignment(workspaceId, configId, async (routes, assignment) => {
        if (!await this.allowed(workspaceId, conversationId, assignment.agentIdentityId)) return { state: "disabled" as const };
        const route = await routes.route(assignment.id, conversationId);
        if (!route) return { state: "unbound" as const, assignmentId: assignment.id };
        const online = this.live.get(assignment.id)?.generation === assignment.generation;
        if (started(route)) {
          const active = online && route.stage === "admitted" && route.generation === assignment.generation
            && (route.expiresAt ?? 0) > this.now();
          return { state: active ? "running" as const : "uncertain" as const, cursor: route.cursor, turnSequence: route.sequence ?? undefined };
        }
        return online ? { state: "idle" as const, cursor: route.cursor } : { state: "offline" as const, cursor: route.cursor, waitingAfterSequence: route.cursor };
      });
    } catch { return { state: "offline" }; }
  }

  private async offer(connection: DeviceConnection, routes: HostDeliveryStore): Promise<ConnectorReply> {
    const { scope, generation } = connection;
    const rows = await routes.list(scope.assignmentId);
    const offset = this.offsets.get(connection) ?? 0;
    for (let n = 0; n < rows.length; n++) {
      const i = (offset + n) % rows.length, row = rows[i]!;
      this.offsets.set(connection, i + 1);
      if (pending(row) && row.generation === generation && (row.expiresAt ?? 0) > this.now()) continue;
      if (!await this.allowed(scope.workspaceId, row.conversationId, scope.agentIdentityId)) continue;
      // Participant removal can advance the public cursor even before admission.
      const cursor = await this.service.storage.getCursor(row.conversationId, scope.agentIdentityId);
      const messages = await this.service.listMessages(row.conversationId, { afterSequence: Math.max(row.cursor, cursor), limit: 64 });
      const message = messages.find(m => addressed(m, scope.agentIdentityId));
      if (started(row)) {
        // A completed public write can outlive the private transaction. Never start it again.
        if (row.sequence && cursor >= row.sequence) {
          await routes.update(row, { stage: "committed", cursor: row.sequence, expiresAt: null, lease: null });
          continue;
        }
        if (!message || message.id !== row.messageId || message.sequence !== row.sequence) continue;
      }
      if (!message) {
        if (messages.length) await routes.update(row, { cursor: messages.at(-1)!.sequence, stage: "ready" });
        continue;
      }
      if (!await this.allowed(scope.workspaceId, row.conversationId, scope.agentIdentityId, message.participantId)) {
        if (!started(row)) await routes.update(row, { cursor: message.sequence, stage: "ready" });
        continue;
      }
      const deliveryId = row.messageId === message.id && row.deliveryId ? row.deliveryId : randomUUID();
      const lease = randomUUID(), reconcile = started(row);
      await routes.update(row, { deliveryId, lease, generation, expiresAt: this.now() + leaseMs, stage: reconcile ? "uncertain" : "offered",
        cursor: message.sequence - 1, messageId: message.id, sequence: message.sequence, responseId: null });
      return { type: reconcile ? "reconcile" : "offer", conversationId: row.conversationId, deliveryId, lease };
    }
    return { type: "idle" };
  }

  async handle(connection: DeviceConnection, command: ConnectorCommand): Promise<ConnectorReply> {
    const { scope, generation } = connection;
    if (!this.connectedOnly(scope.configId) || this.live.get(scope.assignmentId) !== connection) denied();
    return connection.run<ConnectorReply>(scope, async routes => {
      if (command.type === "poll") return this.offer(connection, routes);
      const row = await routes.route(scope.assignmentId, command.conversationId);
      if (!row || !pending(row) || row.deliveryId !== command.deliveryId || row.generation !== generation
        || row.lease !== command.lease || !row.sequence || !row.messageId || (row.expiresAt ?? 0) <= this.now()) denied();
      const [message] = await this.service.listMessages(row.conversationId, { afterSequence: row.sequence - 1, limit: 1 });
      if (await this.service.storage.getCursor(row.conversationId, scope.agentIdentityId) >= row.sequence
        || !message || message.id !== row.messageId || !addressed(message, scope.agentIdentityId)
        || !await this.allowed(scope.workspaceId, row.conversationId, scope.agentIdentityId, message.participantId)) denied();
      if (command.type === "receipt") {
        if (row.stage !== "offered") denied();
        await routes.update(row, { stage: "received" });
        return { type: "received" };
      }
      if (command.type === "admit") {
        if (row.stage !== "received" || !message.delivery || !message.body.trim() || message.attachments?.length
          || !await this.service.admitMessageContext(row.conversationId, {
            messages: [{ messageId: message.id, revision: message.delivery.revision }],
          })) denied();
        await routes.update(row, { stage: "admitted", expiresAt: this.now() + leaseMs });
        return { type: "admitted", body: message.body };
      }
      if (!started(row)) denied();
      if (command.type === "renew") {
        await routes.update(row, { expiresAt: this.now() + leaseMs });
        return { type: "renewed" };
      }
      if (command.type === "uncertain") {
        await routes.update(row, { stage: "uncertain", lease: null, expiresAt: this.now() + leaseMs });
        return { type: "uncertain" };
      }
      // Core deduplicates by conversation, participant and trigger sequence. The connector
      // supplies text only. A crash between stores is reconciled against the durable cursor.
      const result = await this.service.createResponse(row.conversationId, { participantId: scope.agentIdentityId,
        triggerMessageId: row.messageId, triggerSequence: row.sequence, body: command.body });
      await routes.update(row, { stage: "committed", cursor: row.sequence, responseId: result.message.id, lease: null, expiresAt: null });
      return { type: "committed" };
    });
  }
}
