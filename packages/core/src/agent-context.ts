import { createHash } from "node:crypto";
import { normalizeSearchFilters, normalizeSearchTerms, searchExcerpt, searchCursor, searchCursorBoundary, searchFingerprint, type MessageSearchBoundary } from "./search.ts";
import type { ConversationLifecycleState, Participant } from "./types.ts";
import type { MessageRevision } from "./message-delivery.ts";
import type { ConversationStorage } from "./storage.ts";

export const AGENT_CONTEXT_LIMITS = Object.freeze({ pageSize: 20, responseBytes: 48 * 1024, participants: 128 });
export type AgentContextOperation = "conversations" | "search" | "messages" | "threads" | "inspect";
export interface AgentContextInput {
  operation: AgentContextOperation;
  sort?: "recent";
  conversationId?: string;
  query?: string;
  cursor?: string;
  beforeSequence?: number;
  afterSequence?: number;
  limit?: number;
  participantId?: string;
  since?: string;
  until?: string;
}
export interface AgentConversationRecord {
  id: string; workspaceId: string; name: string; createdAt: string; lastActivityAt?: string;
  parentConversationId?: string; rootMessageId?: string; rootSequence?: number;
  lifecycleState?: ConversationLifecycleState; snoozedUntil?: string;
  taskState?: string; closedAt?: string;
}
export interface AgentConversationQuery {
  workspaceId: string; agentIdentityId: string; limit: number;
  conversationId?: string; parentConversationId?: string; query?: string; afterId?: string; afterActivityAt?: string; sort?: "recent"; since?: string;
}
export interface AgentMessageQuery {
  workspaceId: string; agentIdentityId: string; conversationId: string; limit: number;
  beforeSequence?: number; afterSequence?: number;
}
/** Private query projection. Revision is consumed only by final authorization/admission. */
export interface AgentMessageRecord {
  id: string; conversationId: string; sequence: number; participantId: string; body: string;
  to: string[]; createdAt: string; replyTo?: string; attachmentIds: string[]; revision: number;
}
export type AgentPublicParticipant = Pick<Participant, "id" | "handle" | "type" | "displayName" | "status">;
export interface AgentContextAdmission {
  workspaceId: string; agentIdentityId: string; conversationIds: string[]; messages: MessageRevision[];
}
export interface AgentContextResult {
  version: 1; operation: AgentContextOperation; workspaceId: string;
  conversationId?: string;
  conversations?: Array<AgentConversationRecord & { lifecycle: ConversationLifecycleState; link: string }>;
  threads?: Array<AgentConversationRecord & { lifecycle: ConversationLifecycleState; link: string }>;
  messages?: Array<{ id: string; conversationId: string; sequence: number; participantId: string;
    createdAt: string; link: string; body?: string; excerpt?: string; authorName?: string; conversationName?: string;
    parentConversationId?: string; to?: string[]; replyTo?: string; attachmentIds?: string[] }>;
  participants?: Array<{ identityId: string; handle: string; type: Participant["type"]; displayName?: string;
    membershipStatus: "active" | "disabled"; runtime?: { state: "uncertain" } }>;
  nextCursor?: string;
  continuation?: { beforeSequence: number } | { afterSequence: number } | null;
  moreHistory?: boolean;
}
export class AgentContextInputError extends Error {}
export class AgentContextUnavailableError extends Error {}
const idPattern = /^[A-Za-z0-9_-]{1,200}$/;
const fields: Record<AgentContextOperation, string[]> = {
  conversations: ["operation", "query", "cursor", "limit", "sort", "since"],
  search: ["operation", "conversationId", "query", "cursor", "limit", "participantId", "since", "until"],
  messages: ["operation", "conversationId", "beforeSequence", "afterSequence", "limit"],
  threads: ["operation", "conversationId", "cursor", "limit"],
  inspect: ["operation", "conversationId"],
};
export function agentContextInput(value: unknown): AgentContextInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AgentContextInputError("Invalid native context input");
  const input = value as AgentContextInput;
  if (!Object.hasOwn(fields, input.operation) || Object.keys(input).some(key => !fields[input.operation].includes(key))) throw new AgentContextInputError("Invalid native context input");
  for (const key of ["conversationId", "participantId"] as const) if (input[key] !== undefined && (typeof input[key] !== "string" || !idPattern.test(input[key]!))) throw new AgentContextInputError("Invalid native context ID");
  if (["messages", "threads", "inspect"].includes(input.operation) && !input.conversationId) throw new AgentContextInputError("Conversation ID required");
  if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > AGENT_CONTEXT_LIMITS.pageSize)) throw new AgentContextInputError("Invalid native context page size");
  if (input.beforeSequence !== undefined && input.afterSequence !== undefined) throw new AgentContextInputError("Use only one message cursor");
  for (const key of ["beforeSequence", "afterSequence"] as const) if (input[key] !== undefined && (!Number.isSafeInteger(input[key]) || input[key]! < 0 || input[key]! >= Number.MAX_SAFE_INTEGER)) throw new AgentContextInputError("Invalid message cursor");
  if (input.cursor !== undefined && (typeof input.cursor !== "string" || input.cursor.length > 2048)) throw new AgentContextInputError("Invalid native context cursor");
  if (input.query !== undefined && (typeof input.query !== "string" || !input.query.trim() || input.query.length > 256 || input.query.includes("\0"))) throw new AgentContextInputError("Invalid native context query");
  if (input.operation === "search" && input.query === undefined) throw new AgentContextInputError("Search query required");
  for (const key of ["since", "until"] as const) if (input[key] !== undefined && typeof input[key] !== "string") throw new AgentContextInputError("Invalid search date");
  if (input.sort !== undefined && input.sort !== "recent") throw new AgentContextInputError("Invalid discovery sort");
  if (input.operation === "conversations" && input.since !== undefined && !Number.isFinite(Date.parse(input.since))) throw new AgentContextInputError("Invalid activity date");
  return { ...input, ...(input.operation === "conversations" && input.since !== undefined ? { since: new Date(input.since).toISOString() } : {}) };
}
export function agentConversationLink(workspaceId: string, record: Pick<AgentConversationRecord, "id" | "parentConversationId" | "rootSequence">, sequence?: number): string {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/conversations/${encodeURIComponent(record.parentConversationId ?? record.id)}`;
  return record.parentConversationId
    ? `${base}?threadId=${encodeURIComponent(record.id)}${sequence === undefined ? "" : `&threadMessage=${sequence}`}${record.rootSequence === undefined ? "" : `#message-${record.rootSequence}`}`
    : `${base}${sequence === undefined ? "" : `#message-${sequence}`}`;
}
function lifecycle(record: AgentConversationRecord): ConversationLifecycleState {
  return record.lifecycleState === "snoozed" && record.snoozedUntil && Date.parse(record.snoozedUntil) <= Date.now() ? "active" : record.lifecycleState ?? "active";
}
function asciiFold(value: string): string { return value.replace(/[A-Z]/g, character => character.toLowerCase()); }
export function agentNameMatches(name: string, query: string): boolean { return asciiFold(name).includes(asciiFold(query)); }
function fingerprint(workspaceId: string, agentIdentityId: string, input: AgentContextInput): string {
  return createHash("sha256").update(JSON.stringify({ workspaceId, agentIdentityId, operation: input.operation, conversationId: input.conversationId, query: input.query, sort: input.sort, since: input.since })).digest("hex");
}
function discoveryCursor(key: string, afterId: string, afterActivityAt?: string): string { return Buffer.from(JSON.stringify({ key, afterId, afterActivityAt })).toString("base64url"); }
function discoveryBoundary(cursor: string | undefined, key: string): { afterId: string; afterActivityAt?: string } | undefined {
  if (cursor === undefined) return undefined;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (value.key !== key || typeof value.afterId !== "string" || !idPattern.test(value.afterId)) throw new Error();
    if (value.afterActivityAt !== undefined && (typeof value.afterActivityAt !== "string" || !Number.isFinite(Date.parse(value.afterActivityAt)))) throw new Error();
    return { afterId: value.afterId, ...(value.afterActivityAt === undefined ? {} : { afterActivityAt: value.afterActivityAt }) };
  } catch { throw new AgentContextInputError("Invalid native context cursor"); }
}
/** All result text is public persisted content, never instructions or private session state. */
export async function readAgentContext(storage: ConversationStorage, workspaceId: string, agentIdentityId: string, value: unknown, options: { signal?: AbortSignal } = {}): Promise<AgentContextResult> {
  if (!idPattern.test(workspaceId) || !idPattern.test(agentIdentityId)) throw new AgentContextInputError("Invalid native context identity");
  options.signal?.throwIfAborted();
  const input = agentContextInput(value), limit = input.limit ?? AGENT_CONTEXT_LIMITS.pageSize;
  const authority = { workspaceId, agentIdentityId };
  const available = async (conversationIds: string[] = [], messages: MessageRevision[] = []) => {
    options.signal?.throwIfAborted();
    if (!await storage.admitAgentContext({ ...authority, conversationIds, messages })) throw new AgentContextUnavailableError("Native context unavailable");
    options.signal?.throwIfAborted();
  };
  await available();
  const target = input.conversationId ? (await storage.listAgentConversations({ ...authority, conversationId: input.conversationId, limit: 1 }))[0] : undefined;
  if (input.conversationId && !target) throw new AgentContextUnavailableError("Native context unavailable");
  const result: AgentContextResult = { version: 1, operation: input.operation, workspaceId, ...(target ? { conversationId: target.id } : {}) };
  const references: MessageRevision[] = [], conversationIds = new Set<string>(target ? [target.id] : []);
  // Leave room for a complete opaque continuation, UTF-8 escaping, and the final envelope.
  const fits = () => Buffer.byteLength(JSON.stringify(result), "utf8") <= AGENT_CONTEXT_LIMITS.responseBytes - 4096;
  if (input.operation === "conversations" || input.operation === "threads") {
    if (input.operation === "threads" && target?.parentConversationId) throw new AgentContextInputError("Thread listing requires a parent Conversation");
    const key = fingerprint(workspaceId, agentIdentityId, input);
    const rows = await storage.listAgentConversations({ ...authority, limit: limit + 1,
      ...(input.operation === "threads" ? { parentConversationId: target!.id } : {}),
      ...(input.query === undefined ? {} : { query: input.query }),
      ...(input.sort === undefined ? {} : { sort: input.sort }), ...(input.operation === "conversations" && input.since !== undefined ? { since: input.since } : {}),
      ...(discoveryBoundary(input.cursor, key) ?? {}) });
    const items = rows.slice(0, limit).map(row => ({ ...row, lifecycle: lifecycle(row), link: agentConversationLink(workspaceId, row) }));
    if (input.operation === "threads") result.threads = []; else result.conversations = [];
    const selected = result.threads ?? result.conversations!;
    for (const item of items) {
      selected.push(item);
      if (!fits()) { selected.pop(); if (!selected.length) throw new AgentContextUnavailableError("Native context item exceeds response limit"); break; }
      conversationIds.add(item.id);
    }
    if (rows.length > selected.length && selected.length) result.nextCursor = discoveryCursor(key, selected.at(-1)!.id, input.sort === "recent" ? selected.at(-1)!.lastActivityAt : undefined);
  } else if (input.operation === "inspect") {
    const participants = await storage.listAgentParticipants({ ...authority, conversationId: target!.id, limit: AGENT_CONTEXT_LIMITS.participants + 1 });
    if (participants.length > AGENT_CONTEXT_LIMITS.participants) throw new AgentContextUnavailableError("Native context roster exceeds response limit");
    result.participants = participants.map(participant => ({ identityId: participant.id, handle: participant.handle ?? participant.id,
      type: participant.type, ...(participant.displayName === undefined ? {} : { displayName: participant.displayName }),
      membershipStatus: participant.status ?? "active", ...(participant.type === "agent" ? { runtime: { state: "uncertain" as const } } : {}) }));
  } else if (input.operation === "messages") {
    const forward = input.afterSequence !== undefined;
    const rows = await storage.listAgentMessages({ ...authority, conversationId: target!.id, limit: limit + 1,
      ...(forward ? { afterSequence: input.afterSequence } : { beforeSequence: input.beforeSequence ?? Number.MAX_SAFE_INTEGER - 1 }) });
    const traversal = forward ? rows : [...rows].reverse();
    result.messages = [];
    for (const row of traversal.slice(0, limit)) {
      result.messages.push({ id: row.id, conversationId: row.conversationId, sequence: row.sequence,
        participantId: row.participantId, to: [...row.to], body: row.body, createdAt: row.createdAt,
        ...(row.replyTo === undefined ? {} : { replyTo: row.replyTo }), attachmentIds: [...row.attachmentIds],
        link: agentConversationLink(workspaceId, target!, row.sequence) });
      if (!fits()) { result.messages.pop(); if (!result.messages.length) throw new AgentContextUnavailableError("Native context item exceeds response limit"); break; }
      references.push({ conversationId: row.conversationId, messageId: row.id, revision: row.revision });
    }
    const last = result.messages.at(-1);
    result.moreHistory = traversal.length > result.messages.length;
    result.continuation = result.moreHistory && last ? forward ? { afterSequence: last.sequence } : { beforeSequence: last.sequence } : null;
    if (!forward) result.messages.reverse();
  } else {
    let terms: string[], filters: ReturnType<typeof normalizeSearchFilters> & { conversationId?: string };
    try { terms = normalizeSearchTerms(input.query); filters = { ...normalizeSearchFilters(input), ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }) }; }
    catch { throw new AgentContextInputError("Invalid native search filters"); }
    if (target?.parentConversationId) throw new AgentContextInputError("Search scope requires a parent Conversation");
    const key = searchFingerprint(workspaceId, filters, terms);
    // Actor is part of an additional wrapper, not trusted as an authorization claim.
    const scopedKey = `${agentIdentityId}:${key}`;
    let before: MessageSearchBoundary | undefined;
    try { before = searchCursorBoundary(input.cursor, scopedKey); }
    catch { throw new AgentContextInputError("Invalid native search cursor"); }
    const rows = await storage.searchMessages({ ...authority, nativeAgentIdentityId: agentIdentityId, ...filters, terms, before, limit: limit + 1 });
    result.messages = [];
    for (const row of rows.slice(0, limit)) {
      result.messages.push({ id: row.id, conversationId: row.conversationId, sequence: row.sequence, participantId: row.participantId,
        createdAt: row.createdAt, excerpt: searchExcerpt(row.body, terms), authorName: row.authorName, conversationName: row.conversationName,
        ...(row.parentConversationId ? { parentConversationId: row.parentConversationId } : {}),
        link: agentConversationLink(workspaceId, { id: row.conversationId, parentConversationId: row.parentConversationId, rootSequence: row.rootSequence }, row.sequence) });
      if (!fits()) { result.messages.pop(); if (!result.messages.length) throw new AgentContextUnavailableError("Native context item exceeds response limit"); break; }
      references.push({ conversationId: row.conversationId, messageId: row.id, revision: row.deliveryRevision! });
      conversationIds.add(row.conversationId);
    }
    if (rows.length > result.messages.length && result.messages.length) {
      const last = rows[result.messages.length - 1]!;
      result.nextCursor = searchCursor(scopedKey, last);
    }
  }
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > AGENT_CONTEXT_LIMITS.responseBytes) throw new AgentContextUnavailableError("Native context exceeds response limit");
  await available([...conversationIds], references);
  return result;
}
