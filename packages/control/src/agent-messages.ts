import { performance } from "node:perf_hooks";
import { z } from "zod";
import type { ConversationClient } from "@minu/channels-core/client";
import type { ConversationMessage } from "@minu/channels-core/types";
import type { AgentConversationAuthorization } from "./agent-conversation-authorization.ts";
import { AgentCredentialError } from "./agent-credentials.ts";

export const AGENT_MESSAGES_PATH = "/api/agent/v1/conversation/messages/list";
export const AGENT_MESSAGE_SEARCH_PATH = "/api/agent/v1/conversation/messages/search";
export const AGENT_MESSAGES_BOUNDS = Object.freeze({ deadlineMs: 5000, responseBytes: 512 * 1024,
  inputBytes: 4096, pageSize: 20, scanMessages: 50, activeReads: 4, sourceReads: 4 });
const id = z.string().min(1).max(200);
const sequence = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const fields = { conversationId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  beforeSequence: sequence.optional(), afterSequence: sequence.optional(),
  limit: z.number().int().min(1).max(AGENT_MESSAGES_BOUNDS.pageSize).optional() };
const oneCursor = (input: { beforeSequence?: number; afterSequence?: number }) => input.beforeSequence === undefined || input.afterSequence === undefined;
export const agentMessagesInputSchema = z.strictObject(fields).refine(oneCursor, "Use only one sequence cursor.");
export const agentSearchInputSchema = z.strictObject({ ...fields,
  query: z.string().min(1).max(256).refine(value => Boolean(value.trim()) && !value.includes("\0"), "Use nonempty literal text.")
}).refine(oneCursor, "Use only one sequence cursor.");
const messageSchema = z.strictObject({ id, sequence: sequence.refine(value => value > 0), participantId: id,
  to: z.array(id).max(128), body: z.string().refine(value => Buffer.byteLength(value, "utf8") <= 64 * 1024),
  replyTo: id.optional(), createdAt: z.iso.datetime(), attachmentIds: z.array(id).max(16) });
export const agentMessagesResultSchema = z.strictObject({ version: z.literal(1), conversationId: fields.conversationId,
  messages: z.array(messageSchema).max(AGENT_MESSAGES_BOUNDS.pageSize),
  scannedMessages: z.number().int().min(0).max(AGENT_MESSAGES_BOUNDS.scanMessages),
  moreHistory: z.boolean(), continuation: z.union([
    z.strictObject({ beforeSequence: sequence }), z.strictObject({ afterSequence: sequence }), z.null(),
  ]),
}).refine(value => value.moreHistory === (value.continuation !== null)
  && value.scannedMessages >= value.messages.length
  && (!value.moreHistory || value.scannedMessages > 0)
  && new Set(value.messages.map(item => item.id)).size === value.messages.length
  && value.messages.every((item, index) => index === 0 || item.sequence > value.messages[index - 1]!.sequence));
export type AgentMessagesResult = z.infer<typeof agentMessagesResultSchema>;
type Input = z.infer<typeof agentMessagesInputSchema> & { query?: string };
function unavailable(): never { throw new AgentCredentialError(503, "messages_unavailable"); }

function waitFor<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) { void pending.catch(() => undefined); return Promise.reject(new AgentCredentialError(503, "messages_unavailable")); }
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(new AgentCredentialError(503, "messages_unavailable")); };
    signal.addEventListener("abort", abort, { once: true });
    void pending.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); });
  });
}

// Real source promises retain their slots until actual settlement, independently of a caller timeout.
let outstandingSourceReads = 0;
let activeReads = 0;
export class AgentMessageReads {
  constructor(private readonly options: {
    authorization: Pick<AgentConversationAuthorization, "read">;
    conversations: Pick<ConversationClient, "listMessages"> & Partial<Pick<ConversationClient, "admitMessageContext">>;
  }) {}

  private async page(input: Input, signal: AbortSignal, cutoff: number): Promise<AgentMessagesResult> {
    if (signal.aborted || performance.now() >= cutoff || outstandingSourceReads >= AGENT_MESSAGES_BOUNDS.sourceReads) unavailable();
    const forward = input.afterSequence !== undefined;
    const size = input.limit ?? AGENT_MESSAGES_BOUNDS.pageSize;
    const scan = input.query === undefined ? size : AGENT_MESSAGES_BOUNDS.scanMessages;
    outstandingSourceReads++;
    let source: Promise<ConversationMessage[]>;
    try {
      source = this.options.conversations.listMessages(input.conversationId, { limit: scan + 1, signal,
        ...(forward ? { afterSequence: input.afterSequence! } : { beforeSequence: input.beforeSequence ?? Number.MAX_SAFE_INTEGER - 1 }) });
    } catch (error) { outstandingSourceReads--; throw error; }
    void source.then(() => { outstandingSourceReads--; }, () => { outstandingSourceReads--; });
    const rows = await waitFor(source, signal);
    if (!Array.isArray(rows) || rows.length > scan + 1 || signal.aborted) unavailable();
    const ordered = forward ? [...rows] : [...rows].reverse();
    const matches: AgentMessagesResult["messages"] = [];
    let consumed = 0;
    let lastSequence = forward ? input.afterSequence! : input.beforeSequence ?? Number.MAX_SAFE_INTEGER - 1;
    const result = (): AgentMessagesResult => ({ version: 1, conversationId: input.conversationId,
      messages: forward ? [...matches] : [...matches].reverse(), scannedMessages: consumed,
      moreHistory: consumed < ordered.length,
      continuation: consumed < ordered.length
        ? forward ? { afterSequence: lastSequence } : { beforeSequence: lastSequence } : null });
    const query = input.query?.toLowerCase();
    for (const row of ordered.slice(0, scan)) {
      if (signal.aborted || performance.now() >= cutoff || row.conversationId !== input.conversationId || !Number.isSafeInteger(row.sequence)
        || (forward ? row.sequence <= lastSequence : row.sequence >= lastSequence)
        || typeof row.body !== "string" || Buffer.byteLength(row.body, "utf8") > 64 * 1024) unavailable();
      const matchesQuery = row.delivery?.state !== "canceled" && row.delivery?.kind !== "steering"
        && (query === undefined || row.body.toLowerCase().includes(query));
      if (matchesQuery) {
        const projected = messageSchema.parse({ id: row.id, sequence: row.sequence, participantId: row.participantId,
          to: row.to, body: row.body, ...(row.replyTo === undefined ? {} : { replyTo: row.replyTo }), createdAt: row.createdAt,
          attachmentIds: (row.attachments ?? []).map(attachment => attachment.id) });
        matches.push(projected);
        // Reserve more than enough space for the final cursor/count, including JSON escaping.
        if (Buffer.byteLength(JSON.stringify(result()), "utf8") > AGENT_MESSAGES_BOUNDS.responseBytes - 1024) {
          matches.pop();
          if (!consumed) unavailable();
          break;
        }
      }
      consumed++;
      lastSequence = row.sequence;
      if (matches.length >= size) break;
    }
    const page = result();
    if (Buffer.byteLength(JSON.stringify(page), "utf8") > AGENT_MESSAGES_BOUNDS.responseBytes) unavailable();
    const selectedIds = new Set(page.messages.map(message => message.id));
    const selected = rows.filter(row => selectedIds.has(row.id));
    if (selected.some(row => row.delivery?.state === "pending")) {
      // Native tools can consume history outside Relay's initial prompt. Seal the
      // exact returned revisions before exposing them to that Runtime context.
      const admit = this.options.conversations.admitMessageContext;
      if (!admit || signal.aborted || performance.now() >= cutoff || outstandingSourceReads >= AGENT_MESSAGES_BOUNDS.sourceReads) unavailable();
      outstandingSourceReads++;
      const admission = Promise.resolve().then(() => admit.call(this.options.conversations, input.conversationId,
        selected.map(row => ({ messageId: row.id, revision: row.delivery?.revision ?? 1 })), { signal }));
      void admission.then(() => { outstandingSourceReads--; }, () => { outstandingSourceReads--; });
      if (!await waitFor(admission, signal)) unavailable();
    }
    return agentMessagesResultSchema.parse(page);
  }

  async read(secret: string, operation: "list" | "search", readInput: (signal: AbortSignal) => Promise<unknown>,
    release: (result: AgentMessagesResult) => void, options: { signal?: AbortSignal } = {}): Promise<void> {
    if (options.signal?.aborted || activeReads >= AGENT_MESSAGES_BOUNDS.activeReads) unavailable();
    activeReads++;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, AGENT_MESSAGES_BOUNDS.deadlineMs);
    const cutoff = performance.now() + AGENT_MESSAGES_BOUNDS.deadlineMs;
    try {
      const raw = await waitFor(readInput(cancellation.signal), cancellation.signal);
      const parsed = (operation === "list" ? agentMessagesInputSchema : agentSearchInputSchema).safeParse(raw);
      if (!parsed.success) throw new AgentCredentialError(400, "invalid_request");
      if (cancellation.signal.aborted || performance.now() >= cutoff) unavailable();
      await this.options.authorization.read(secret, { conversationId: parsed.data.conversationId },
        () => this.page(parsed.data, cancellation.signal, cutoff), value => {
          if (cancellation.signal.aborted || performance.now() >= cutoff) unavailable();
          release(value);
        }, { signal: cancellation.signal });
    } catch (error) {
      if (error instanceof AgentCredentialError && [400, 401, 404].includes(error.status)) throw error;
      unavailable();
    } finally {
      clearTimeout(timer); cancellation.abort(); options.signal?.removeEventListener("abort", abort); activeReads--;
    }
  }
}
