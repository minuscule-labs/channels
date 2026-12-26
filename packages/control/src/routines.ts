import { randomUUID } from "node:crypto";
import { ConversationConflictError, ConversationValidationError, type ConversationService } from "@minu/channels-core";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { ConversationClientError, type ConversationClient } from "@minu/channels-core/client";
import type { RoutineRecord, RoutineStorage } from "@minu/channels-relay-storage-drizzle";
import { z } from "zod";
import { LocalConfigurationRequestError } from "./configuration.ts";
import type { LocalConversationAgent, LocalRoutine, RoutineDefinition, RoutineRun } from "./contracts.ts";
import { routineSchedule, sameSchedule } from "./routine-calendar.ts";

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const definition = z.strictObject({
  name: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f\x7f]+$/),
  kind: z.enum(["prompt", "playbook", "workflow"]),
  instructions: z.string().trim().min(1).max(16_000).refine(value => !value.includes("\0")),
  firstDueAtMs: z.int(),
  rrule: z.string().min(1).max(64),
  tzid: z.string().min(1).max(80),
});
const creation = definition.extend({
  kind: z.literal("prompt"), conversationId: identifier, agentIdentityId: identifier, requestId: z.uuid(), paused: z.boolean(),
});
const expectedRevision = z.int().positive();
const mutation = z.union([
  z.strictObject({ action: z.literal("edit"), expectedRevision, definition }),
  z.strictObject({ action: z.literal("run_now"), requestId: z.uuid(), expectedRevision }),
  z.strictObject({ action: z.enum(["turn_off", "turn_on", "delete"]), expectedRevision }),
]);

type Resources = Pick<ConversationClient, "getIdentity" | "getWorkspace" | "listWorkspaceMembers"
  | "getConversation" | "getConversationLifecycle">;

function invalid(): never {
  throw new LocalConfigurationRequestError("Check the routine name, instructions, destination and schedule.", 400, "invalid");
}

function conflict(): never {
  throw new LocalConfigurationRequestError("The routine has changed. Refresh and try again.", 409, "unavailable");
}

function summary({ workspaceId, ownerIdentityId, ...routine }: RoutineRecord): LocalRoutine {
  return routine;
}

function future(def: RoutineDefinition, observedAtMs: number) {
  try {
    const schedule = routineSchedule(def);
    const nextDueAtMs = schedule.next(observedAtMs);
    // The next tick must itself be processable, including when the anchor is in the future.
    schedule.next(nextDueAtMs);
    return nextDueAtMs;
  } catch { invalid(); }
}

type Occurrence = { dueAtMs: number; skippedCount: number; nextDueAtMs: number }
  | { dueAtMs: null; requestId: string };

class SkipDelivery extends Error {
  constructor(readonly reason: RoutineRun["outcome"]) { super(reason); }
}

export class RoutineService {
  constructor(private readonly options: {
    client: Resources; store: RoutineStorage; now?: () => Date;
    agentStatus(conversation: ConversationMetadata, identityId: string): Promise<Pick<LocalConversationAgent, "state" | "wakePolicy">>;
    createMessage: ConversationService["createMessage"];
  }) {}

  private creationGeneration = 0;

  // A deletion can finish while a create is waiting for its final metadata read. Only creates
  // can bring back a purged row. All other writes require a matching existing revision.
  invalidatePendingCreations() { this.creationGeneration++; }

  private now() { return this.options.now?.().getTime() ?? Date.now(); }

  async authorize(workspaceId: string, actor: string) {
    if (!identifier.safeParse(workspaceId).success) invalid();
    const { client } = this.options;
    const [workspace, identity, members] = await Promise.all([
      client.getWorkspace(workspaceId), client.getIdentity(actor), client.listWorkspaceMembers(workspaceId),
    ]);
    const member = members.find(m => m.workspaceId === workspaceId && m.identityId === actor);
    if (workspace.id !== workspaceId || workspace.status !== "active" || identity.id !== actor
      || identity.status !== "active" || identity.type !== "human" || member?.status !== "active"
      || (member.accessRole !== "admin" && member.accessRole !== "owner")) {
      throw new LocalConfigurationRequestError("Active workspace owner or admin required.", 403, "forbidden");
    }
    return members;
  }

  private async checkTarget(row: RoutineRecord, forDelivery = false): Promise<RoutineRun["outcome"] | undefined> {
    const { client } = this.options;
    const { workspaceId, ownerIdentityId, conversationId, agentIdentityId } = row;
    try {
      const members = await this.authorize(workspaceId, ownerIdentityId);
      if (!members.some(m => m.workspaceId === workspaceId && m.identityId === agentIdentityId && m.status === "active")) {
        return "access_revoked";
      }
      const [conversation, agent] = await Promise.all([
        client.getConversation(conversationId), client.getIdentity(agentIdentityId),
      ]);
      if (conversation.workspaceId !== workspaceId || conversation.id !== conversationId
        || conversation.thread || conversation.deletionPending
        || agent.id !== agentIdentityId || agent.status !== "active" || agent.type !== "agent"
        || !conversation.participants.some(p => p.id === ownerIdentityId && p.type === "human" && p.status === "active")
        || !conversation.participants.some(p => p.id === agentIdentityId && p.type === "agent" && p.status === "active")) {
        return "access_revoked";
      }
      if ((await client.getConversationLifecycle(conversationId)).state !== "active") return "conversation_inactive";
      if (!forDelivery) return;
      const { state, wakePolicy } = await this.options.agentStatus(conversation, agentIdentityId);
      if (state === "running" || state === "starting" || state === "waking") return "agent_busy";
      if (state !== "idle" && state !== "sleeping") return "agent_unavailable";
      if (wakePolicy === "muted") return "agent_muted";
    } catch (error) {
      if (error instanceof LocalConfigurationRequestError && error.status === 403
        || error instanceof ConversationClientError && [403, 404, 410].includes(error.status)) return "access_revoked";
      throw error; // Transport failures are not a revocation. Leave this occurrence pending.
    }
  }

  private async requireTarget(row: RoutineRecord) {
    if (await this.checkTarget(row) === "access_revoked") {
      throw new LocalConfigurationRequestError("Choose a conversation where you and the agent both participate.", 403, "forbidden");
    }
  }

  async list(workspaceId: string, actor: string) {
    await this.authorize(workspaceId, actor);
    return (await this.options.store.list(workspaceId, actor)).map(summary);
  }

  private async load(workspaceId: string, actor: string, id: string) {
    await this.authorize(workspaceId, actor);
    const row = await this.options.store.get(workspaceId, actor, id);
    if (!row) throw new LocalConfigurationRequestError("Routine unavailable.", 404, "unavailable");
    return row;
  }

  async history(workspaceId: string, actor: string, id?: string): Promise<RoutineRun[]> {
    if (id === undefined) await this.authorize(workspaceId, actor);
    else await this.load(workspaceId, actor, id);
    const rows = await this.options.store.history({ workspaceId, ownerIdentityId: actor, id });
    return rows.map(({ deliveryKey, ...run }) => run);
  }

  async create(workspaceId: string, actor: string, body: unknown) {
    await this.authorize(workspaceId, actor);
    const parsed = creation.safeParse(body);
    if (!parsed.success) invalid();
    const input = parsed.data;
    future(input, this.now());
    const row: RoutineRecord = {
      ...input, id: randomUUID(), workspaceId, ownerIdentityId: actor,
      revision: 1, nextDueAtMs: input.firstDueAtMs,
    };
    const generation = this.creationGeneration;
    await this.requireTarget(row);
    if (generation !== this.creationGeneration) conflict();
    const created = await this.options.store.create(row);
    if (!created) throw new LocalConfigurationRequestError("This creation request was already saved.", 409, "invalid");
    return summary(created);
  }

  async change(workspaceId: string, actor: string, id: string, body: unknown, requireSession?: () => void): Promise<Pick<RoutineRun, "outcome"> | void> {
    const row = await this.load(workspaceId, actor, id);
    const parsed = mutation.safeParse(body);
    if (!parsed.success) invalid();
    const change = parsed.data;
    if (change.expectedRevision !== row.revision) conflict();
    const { store } = this.options;
    switch (change.action) {
      case "delete":
        if (!await store.remove(row)) conflict();
        return;
      case "turn_off":
        if (row.paused || !await store.update(row, { paused: true })) conflict();
        return;
      case "run_now": {
        if (row.kind !== "prompt") invalid();
        const outcome = await this.run(row, { dueAtMs: null, requestId: change.requestId }, this.now(), undefined, requireSession);
        if (!outcome) conflict();
        return { outcome };
      }
      case "turn_on":
      case "edit": {
        if (change.action === "turn_on" && (!row.paused || row.kind !== "prompt")) conflict();
        if (change.action === "edit" && change.definition.kind !== row.kind) invalid();
        await this.requireTarget(row);
        const { name, kind, instructions, firstDueAtMs, rrule, tzid } = change.action === "edit" ? change.definition : row;
        const def = { name, kind, instructions, firstDueAtMs, rrule, tzid };
        const next = future(def, this.now());
        const sameGrid = sameSchedule(def, row);
        // Never reinterpret missed ticks using edited instructions, or move a cursor back after rollback.
        if (!await store.update(row, { ...def, paused: change.action === "edit" && row.paused,
          nextDueAtMs: sameGrid ? Math.max(next, row.nextDueAtMs) : next })) conflict();
      }
    }
  }

  private async run(row: RoutineRecord, occurrence: Occurrence, observedAtMs: number, signal?: AbortSignal, requireSession?: () => void): Promise<RoutineRun["outcome"] | false> {
    const { store, createMessage } = this.options;
    const { workspaceId, ownerIdentityId, conversationId, agentIdentityId } = row;
    const deliveryKey = occurrence.dueAtMs === null ? `routine:${row.id}:manual:${occurrence.requestId}`
      : `routine:${row.id}:${row.revision}:${occurrence.dueAtMs}`;
    const skip = await this.checkTarget(row);
    if (signal?.aborted) return false;
    requireSession?.();
    // Claim before sending. A crash or lost receipt leaves an uncertain run, never a new send.
    if (!await store.record(row, { ...occurrence, observedAtMs, deliveryKey, outcome: skip ?? "delivery_unknown" })) return false;
    if (skip) return skip;

    // The local message service repeats admission under its conversation lock immediately before commit.
    const admit = async () => {
      if (row.kind !== "prompt" || signal?.aborted) throw new SkipDelivery("canceled");
      const unavailable = await this.checkTarget(row, true);
      if (unavailable) throw new SkipDelivery(unavailable);
      const current = await store.get(workspaceId, ownerIdentityId, row.id);
      if (current?.revision !== row.revision || signal?.aborted) throw new SkipDelivery("canceled");
      requireSession?.();
    };
    let outcome: RoutineRun["outcome"];
    try {
      await createMessage(conversationId, {
        participantId: ownerIdentityId, to: [agentIdentityId], body: `Routine · ${row.name}\n\n${row.instructions}`,
      }, deliveryKey, admit);
      outcome = "sent";
    } catch (error) {
      if (error instanceof SkipDelivery) outcome = error.reason;
      else if (error instanceof LocalConfigurationRequestError || error instanceof ConversationValidationError
        || error instanceof ConversationConflictError || error instanceof ConversationClientError && error.status < 500) outcome = "failed";
      else return "delivery_unknown"; // The message may already have committed.
    }
    await store.finish(row, deliveryKey, outcome);
    return outcome;
  }

  async tick(signal?: AbortSignal) {
    const observedAtMs = this.now();
    const { store } = this.options;
    let failures = 0;
    for await (const row of store.due(observedAtMs)) {
      if (signal?.aborted) break;
      try {
        // Keep the original calendar anchor. Only the first unprocessed instant moves.
        const { dueAtMs, skippedCount, nextDueAtMs } = routineSchedule(row).due(row.nextDueAtMs, observedAtMs);
        if (dueAtMs === null) continue;
        await this.run(row, { dueAtMs, skippedCount, nextDueAtMs }, observedAtMs, signal);
      } catch {
        // Before a claim the occurrence remains due. Never log the prompt or an underlying error.
        failures++;
      }
    }
    return failures;
  }
}
