import { performance } from "node:perf_hooks";
import { z } from "zod";
import type { ConversationClient } from "@minu/channels-core/client";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { credentialExternalAgent, AgentCredentialError, type AgentCredentialService } from "./agent-credentials.ts";

export const AGENT_THREAD_CREATE_PATH = "/api/agent/v1/conversation/threads/create";
export const AGENT_THREAD_BOUNDS = Object.freeze({ deadlineMs: 5000, inputBytes: 4096, responseBytes: 2048, activeWrites: 4 });
const publicId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
export const agentThreadInputSchema = z.strictObject({ conversationId: publicId, rootMessageId: publicId });
export const agentThreadResultSchema = z.strictObject({ version: z.literal(1), conversationId: publicId, threadId: publicId });
export type AgentThreadResult = z.infer<typeof agentThreadResultSchema>;
function unavailable(): never { throw new AgentCredentialError(503, "thread_create_unavailable"); }
function denied(): never { throw new AgentCredentialError(404, "target_unavailable"); }
function waitFor<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) { void pending.catch(() => undefined); return Promise.reject(new AgentCredentialError(503, "thread_create_unavailable")); }
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(new AgentCredentialError(503, "thread_create_unavailable")); };
    signal.addEventListener("abort", abort, { once: true });
    void pending.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); });
  });
}

let activeWrites = 0;
let sourceWrites = 0;
/** Delegated human message-thread creation. Managed agent initiation is a separate authority. */
export class AgentThreadCreates {
  constructor(private readonly options: {
    credentials: Pick<AgentCredentialService, "authenticate" | "authorizeAdministrator">;
    conversations: Pick<ConversationClient, "getConversation" | "createThread">;
    canCreateTarget(principalIdentityId: string, target: ConversationMetadata): Promise<boolean>;
  }) {}

  async create(secret: string, readInput: (signal: AbortSignal) => Promise<unknown>,
    release: (result: AgentThreadResult) => void, options: { signal?: AbortSignal; transport?: "api" | "mcp" } = {}): Promise<void> {
    if (options.signal?.aborted || activeWrites >= AGENT_THREAD_BOUNDS.activeWrites) unavailable();
    activeWrites++;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, AGENT_THREAD_BOUNDS.deadlineMs);
    const cutoff = performance.now() + AGENT_THREAD_BOUNDS.deadlineMs;
    const expiresAt = Date.now() + AGENT_THREAD_BOUNDS.deadlineMs;
    const guard = () => { if (cancellation.signal.aborted || performance.now() >= cutoff) unavailable(); };
    try {
      const raw = await waitFor(readInput(cancellation.signal), cancellation.signal);
      const parsed = agentThreadInputSchema.safeParse(raw);
      if (!parsed.success) throw new AgentCredentialError(400, "invalid_request");
      guard();
      const record = await waitFor(this.options.credentials.authenticate(secret), cancellation.signal);
      guard();
      if (!record.capabilities.includes("conversation.thread.create")) denied();
      const grants = record.scope.mode === "locked" ? [record.scope] : record.scope.grants;
      if (!grants.some(grant => grant.conversationId === parsed.data.conversationId)) denied();
      let parent: ConversationMetadata;
      try {
        await waitFor(this.options.credentials.authorizeAdministrator(record.workspaceId, record.principalIdentityId), cancellation.signal);
        guard();
        parent = await waitFor(this.options.conversations.getConversation(parsed.data.conversationId), cancellation.signal);
        guard();
        if (parent.id !== parsed.data.conversationId || parent.workspaceId !== record.workspaceId || parent.thread
          || !parent.participants.some(p => p.id === record.principalIdentityId && p.type === "human" && p.status !== "disabled")
          || !await waitFor(this.options.canCreateTarget(record.principalIdentityId, parent), cancellation.signal)) denied();
        guard();
        await waitFor(this.options.credentials.authorizeAdministrator(record.workspaceId, record.principalIdentityId), cancellation.signal);
      } catch (error) {
        guard();
        if (error instanceof AgentCredentialError && error.status === 503) unavailable();
        denied();
      }
      guard();
      const current = await waitFor(this.options.credentials.authenticate(secret), cancellation.signal);
      guard();
      if (current.id !== record.id || current.revision !== record.revision || current.secretGeneration !== record.secretGeneration
        || current.workspaceId !== record.workspaceId || current.principalIdentityId !== record.principalIdentityId) denied();
      const admissionExpiry = Math.min(expiresAt, Date.parse(current.expiresAt));
      if (!Number.isFinite(admissionExpiry) || admissionExpiry <= Date.now() || sourceWrites >= AGENT_THREAD_BOUNDS.activeWrites) unavailable();
      // Irrevocable credential admission. A later revoke/disconnect cannot prove this write did not commit.
      // Core independently checks current resource/principal authority and this expiry in its transaction.
      sourceWrites++;
      const pending = Promise.resolve().then(() => {
        guard();
        return this.options.conversations.createThread(parsed.data.conversationId, {
          actorIdentityId: current.principalIdentityId, rootMessageId: parsed.data.rootMessageId,
          administratorAdmission: { workspaceId: current.workspaceId, expiresAt: new Date(admissionExpiry).toISOString(),
            externalAgent: credentialExternalAgent(current), transport: options.transport ?? "api" },
        });
      });
      void pending.then(() => { sourceWrites--; }, () => { sourceWrites--; });
      let thread: Awaited<typeof pending>;
      try { thread = await waitFor(pending, cancellation.signal); }
      catch { unavailable(); }
      guard();
      if (thread.thread.parentConversationId !== parsed.data.conversationId || thread.thread.rootMessageId !== parsed.data.rootMessageId
        || thread.workspaceId !== current.workspaceId) unavailable();
      release(agentThreadResultSchema.parse({ version: 1, conversationId: parsed.data.conversationId, threadId: thread.id }));
    } catch (error) {
      if (error instanceof AgentCredentialError && [400, 401, 404].includes(error.status)) throw error;
      unavailable();
    } finally {
      clearTimeout(timer); cancellation.abort(); options.signal?.removeEventListener("abort", abort); activeWrites--;
    }
  }
}
