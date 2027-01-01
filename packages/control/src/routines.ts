import { randomUUID } from "node:crypto";
import { ConversationConflictError, ConversationValidationError, type ConversationService } from "@minu/channels-core";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { ConversationClientError, type ConversationClient } from "@minu/channels-core/client";
import type { RoutineRecord, RoutineStorage } from "@minu/channels-relay-storage-drizzle";
import { creation, identifier, mutation, routinePageSize } from "./routine-contract.ts";
import { LocalConfigurationRequestError } from "./configuration.ts";
import type { LocalConversationAgent, LocalRoutine, RoutineDefinition, RoutineRun } from "./contracts.ts";
import { routineSchedule, sameSchedule } from "./routine-calendar.ts";
import { DEFAULT_TURN_TIMEOUT_MS, RelayPrivateTurnError } from "@minu/channels-relay";
import { abortable, type BackgroundResult, type RoutineBackground } from "./routine-background.ts";

export interface RoutineAccess {
  conversationId: string;
  credentialId: string;
  displayName: string;
  verify(continuing?: boolean): Promise<void>;
}

type Resources = Pick<ConversationClient, "getIdentity" | "getWorkspace" | "listWorkspaceMembers"
  | "getConversation" | "getConversationLifecycle">;

function invalid(): never {
  throw new LocalConfigurationRequestError("Check the routine name, instructions, destination and schedule.", 400, "invalid");
}

function conflict(): never {
  throw new LocalConfigurationRequestError("The routine has changed. Refresh and try again.", 409, "unavailable");
}

function ended(row: RoutineRecord, now: number) {
  return row.endsAtMs !== null && now >= row.endsAtMs;
}

function summary(row: RoutineRecord, now: number): LocalRoutine {
  const { workspaceId, ownerIdentityId, delegation, ...routine } = row;
  return { ...routine, ended: ended(row, now) };
}

function future(def: RoutineDefinition, observedAtMs: number) {
  if (def.endsAtMs != null && def.endsAtMs <= Math.max(def.firstDueAtMs, observedAtMs)) invalid();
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
    delegatedName?(row: RoutineRecord): Promise<string | undefined>;
    background?: RoutineBackground;
    resolveTurnTimeoutMs?(workspaceId: string): Promise<number | undefined>;
  }) {}

  private creationGeneration = 0;
  private readonly stopping = new AbortController();
  private readonly backgroundTasks = new Set<Promise<void>>();
  private readonly backgroundAgents = new Set<string>();

  async waitForBackground() { await Promise.all([...this.backgroundTasks]); }
  async close() { this.stopping.abort(); await this.waitForBackground(); }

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

  private async checkTarget(row: RoutineRecord, forDelivery = false, executing = false): Promise<RoutineRun["outcome"] | undefined> {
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
      // Once the normal Relay owns the slot it verifies its own lease/Stop/wake policy.
      // The public status projection deliberately calls that reserved preflight uncertain.
      if (!forDelivery || executing) return;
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
    const rows = await this.options.store.list(workspaceId, actor);
    const now = this.now();
    return rows.map(({ lastRun, ...row }) => ({ ...summary(row, now), ...(lastRun && { lastRun }) }));
  }

  async page(workspaceId: string, actor: string, conversationId: string, after?: string) {
    await this.authorize(workspaceId, actor);
    const rows = await this.options.store.page(workspaceId, actor, conversationId, after, routinePageSize + 1);
    const now = this.now();
    const routines = rows.slice(0, routinePageSize).map(row => {
      const { conversationId, ...item } = summary(row, now);
      return item;
    });
    return { routines, ...(rows.length > routinePageSize ? { after: routines.at(-1)!.id } : {}) };
  }

  private async load(workspaceId: string, actor: string, id: string, conversationId?: string) {
    await this.authorize(workspaceId, actor);
    const row = await this.options.store.get(workspaceId, actor, id);
    if (!row || (conversationId !== undefined && row.conversationId !== conversationId)) throw new LocalConfigurationRequestError("Routine unavailable.", 404, "unavailable");
    return row;
  }

  async history(workspaceId: string, actor: string, id?: string, conversationId?: string): Promise<RoutineRun[]> {
    if (id === undefined) await this.authorize(workspaceId, actor);
    else await this.load(workspaceId, actor, id, conversationId);
    const rows = await this.options.store.history({ workspaceId, ownerIdentityId: actor, id, conversationId });
    return rows.map(({ deliveryKey, ...run }) => run);
  }

  async create(workspaceId: string, actor: string, body: unknown, access?: RoutineAccess) {
    await this.authorize(workspaceId, actor);
    const parsed = creation.safeParse(body);
    if (!parsed.success) invalid();
    const input = parsed.data;
    if (access && access.conversationId !== input.conversationId) invalid();
    future(input, this.now());
    const row: RoutineRecord = {
      ...input, id: randomUUID(), workspaceId, ownerIdentityId: actor,
      delegation: access ? { credentialId: access.credentialId, capability: "routine.create" } : null,
      revision: 1, nextDueAtMs: input.firstDueAtMs, endsAtMs: input.endsAtMs ?? null,
      mode: input.mode ?? "message",
    };
    const generation = this.creationGeneration;
    await this.requireTarget(row);
    if (access) await access.verify();
    if (generation !== this.creationGeneration) conflict();
    const created = await this.options.store.create(row);
    if (!created) throw new LocalConfigurationRequestError("This creation request was already saved.", 409, "invalid");
    return summary(created, this.now());
  }

  async change(workspaceId: string, actor: string, id: string, body: unknown, requireSession?: () => void, access?: RoutineAccess): Promise<Pick<RoutineRun, "outcome"> | void> {
    const row = await this.load(workspaceId, actor, id, access?.conversationId);
    const parsed = mutation.safeParse(body);
    if (!parsed.success) invalid();
    const change = parsed.data;
    if (change.expectedRevision !== row.revision) conflict();
    if ((change.action === "run_now" || change.action === "turn_on") && ended(row, this.now())) conflict();
    const { store } = this.options;
    switch (change.action) {
      case "delete":
        if (access) await access.verify();
        if (!await store.remove(row)) conflict();
        return;
      case "turn_off":
        if (access) await access.verify();
        if (row.paused || !await store.update(row, { paused: true })) conflict();
        return;
      case "run_now": {
        if (row.kind !== "prompt") invalid();
        const outcome = await this.run(row, { dueAtMs: null, requestId: change.requestId }, this.now(), undefined, requireSession, access);
        if (!outcome) conflict();
        return { outcome };
      }
      case "turn_on":
      case "edit": {
        if (change.action === "turn_on" && (!row.paused || row.kind !== "prompt")) conflict();
        if (change.action === "edit" && change.definition.kind !== row.kind) invalid();
        await this.requireTarget(row);
        const { name, kind, instructions, firstDueAtMs, rrule, tzid, endsAtMs = row.endsAtMs,
          mode = row.mode } =
          change.action === "edit" ? change.definition : row;
        const def = { name, kind, instructions, firstDueAtMs, rrule, tzid, endsAtMs, mode };
        if (mode === "background" && kind !== "prompt") invalid();
        if (access) await access.verify();
        const now = this.now();
        const next = future(def, now);
        // Changing only the deadline does not move the recurrence grid or replay an occurrence.
        const sameGrid = sameSchedule(def, row);
        // Never reinterpret missed ticks using edited instructions, or move a cursor back after rollback.
        if (!await store.update(row, { ...def,
          // A human editing the name or deadline does not silently remove the integration's grant check.
          delegation: access ? { credentialId: access.credentialId, capability: "routine.manage" }
            : change.action === "turn_on" ? null : row.delegation,
          paused: change.action === "edit" && (row.paused || ended(row, now)),
          nextDueAtMs: sameGrid ? Math.max(next, row.nextDueAtMs) : next })) conflict();
      }
    }
  }

  private async run(row: RoutineRecord, occurrence: Occurrence, observedAtMs: number, signal?: AbortSignal, requireSession?: () => void, access?: RoutineAccess): Promise<RoutineRun["outcome"] | false> {
    const { store, createMessage } = this.options;
    const { workspaceId, ownerIdentityId, conversationId, agentIdentityId } = row;
    const deliveryKey = occurrence.dueAtMs === null ? `routine:${row.id}:manual:${occurrence.requestId}`
      : `routine:${row.id}:${row.revision}:${occurrence.dueAtMs}`;
    if (ended(row, this.now())) return false;
    // Manual runs use the caller's authority, not the recurring schedule's grant.
    const delegated = occurrence.dueAtMs !== null && row.delegation !== null;
    const via = delegated ? await this.options.delegatedName?.(row) : access?.displayName;
    let skip = delegated && !via ? "access_revoked" as const : await this.checkTarget(row);
    let turnTimeoutMs = DEFAULT_TURN_TIMEOUT_MS;
    const backgroundKey = `${workspaceId}:${agentIdentityId}`;
    if (!skip && row.mode === "background") {
      if (!this.options.background) skip = "agent_unavailable";
      else if (await store.hasRunning(row)) skip = "agent_busy";
      else turnTimeoutMs = await this.options.resolveTurnTimeoutMs?.(workspaceId) ?? DEFAULT_TURN_TIMEOUT_MS;
    }
    if (access) await access.verify();
    if (signal?.aborted || this.stopping.signal.aborted || ended(row, this.now())) return false;
    requireSession?.();
    // Reserve synchronously after authorization, before the asynchronous database claim.
    // Count reservations too: concurrent requests must not all pass the capacity/agent checks.
    let reserved = false;
    if (!skip && row.mode === "background") {
      if (this.backgroundAgents.has(backgroundKey) || this.backgroundAgents.size >= 4) skip = "agent_busy";
      else { this.backgroundAgents.add(backgroundKey); reserved = true; }
    }
    try {
      // Claim before sending. A crash or lost receipt leaves an uncertain run, never a new send.
      if (!await store.record(row, { ...occurrence, observedAtMs, deliveryKey,
        outcome: skip ?? (row.mode === "background" ? "running" : "delivery_unknown") })) return false;
      if (skip) return skip;
      if (row.mode === "background") {
        const backgroundSignal = AbortSignal.any([this.stopping.signal, ...(signal ? [signal] : []),
          ...(turnTimeoutMs === 0 ? [] : [AbortSignal.timeout(turnTimeoutMs)])]);
        const task = this.runBackground(row, deliveryKey, backgroundSignal, occurrence.dueAtMs !== null, delegated, requireSession, access)
          .catch(() => undefined).finally(() => { this.backgroundTasks.delete(task); this.backgroundAgents.delete(backgroundKey); });
        this.backgroundTasks.add(task);
        reserved = false; // The task now owns the reservation until it settles.
        return "running";
      }
    } finally {
      if (reserved) this.backgroundAgents.delete(backgroundKey);
    }

    // The local message service repeats admission under its conversation lock immediately before commit.
    const admit = async () => {
      if (row.kind !== "prompt" || signal?.aborted) throw new SkipDelivery("canceled");
      const unavailable = await this.checkTarget(row, true);
      if (unavailable) throw new SkipDelivery(unavailable);
      if (delegated && !await this.options.delegatedName?.(row)) throw new SkipDelivery("access_revoked");
      if (access) {
        try { await access.verify(); } catch { throw new SkipDelivery("canceled"); }
      }
      // Off, edits and deletion may race the external authorization reads.
      const current = await store.get(workspaceId, ownerIdentityId, row.id);
      if (current?.revision !== row.revision || signal?.aborted || ended(current, this.now())) throw new SkipDelivery("canceled");
      requireSession?.();
    };
    let outcome: RoutineRun["outcome"];
    try {
      await createMessage(conversationId, {
        participantId: ownerIdentityId, to: [agentIdentityId], body: `Routine${via ? ` via ${via}` : ""} · ${row.name}\n\n${row.instructions}`,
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

  private async runBackground(row: RoutineRecord, deliveryKey: string, signal: AbortSignal, scheduled: boolean, delegated: boolean,
    requireSession?: () => void, access?: RoutineAccess) {
    const { store, createMessage } = this.options;
    const admit = async (executing = false) => {
      if (signal.aborted) throw new SkipDelivery("canceled");
      const unavailable = await this.checkTarget(row, true, executing);
      if (unavailable) throw new SkipDelivery(unavailable);
      if (delegated && !await this.options.delegatedName?.(row)) throw new SkipDelivery("access_revoked");
      if (access) {
        try { await access.verify(true); } catch { throw new SkipDelivery(scheduled ? "access_revoked" : "canceled"); }
      }
      const current = await store.get(row.workspaceId, row.ownerIdentityId, row.id);
      if (current?.revision !== row.revision || signal.aborted || ended(current, this.now())) throw new SkipDelivery("canceled");
      requireSession?.();
    };
    let publishing = false;
    let checking: Promise<BackgroundResult> | undefined;
    let outcome: RoutineRun["outcome"];
    let complete = false;
    let cleanupUnconfirmed = false;
    try {
      await abortable(admit(), signal);
      checking = this.options.background!.check(row, signal, admit, scheduled);
      const result = await abortable(checking, signal);
      await abortable(admit(), signal);
      if (result.kind === "quiet") outcome = "quiet";
      else {
        publishing = true;
        // Explicit empty recipients suppress mention routing and never wake peers.
        await abortable(createMessage(row.conversationId, { participantId: row.agentIdentityId, to: [],
          body: `Routine · ${row.name}\n\n${result.summary}` }, deliveryKey, admit), signal);
        outcome = "reported";
        complete = result.complete;
      }
    } catch (error) {
      if (error instanceof SkipDelivery) outcome = error.reason;
      else if (error instanceof RelayPrivateTurnError) { outcome = error.reason; cleanupUnconfirmed = error.reason === "delivery_unknown"; }
      else if (signal.aborted && !publishing) outcome = "canceled";
      else outcome = publishing ? "delivery_unknown" : "failed";
    }
    // Allow the normal Relay's bounded interrupt/settlement before closing daemon storage.
    if (signal.aborted && checking) {
      const error = await abortable(checking.then(() => undefined, error => error), AbortSignal.timeout(5_500)).catch(() => undefined);
      if (error instanceof RelayPrivateTurnError && error.reason === "delivery_unknown") { outcome = "delivery_unknown"; cleanupUnconfirmed = true; }
    }
    // Only scheduled runs may change the schedule. Finish history and the exact-revision
    // pause together; manual credential revocation or COMPLETE must never adopt the schedule.
    await store.finish(row, deliveryKey, outcome, scheduled && ((complete && outcome === "reported") || cleanupUnconfirmed));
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
