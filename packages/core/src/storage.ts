import { TeamJoinError, teamJoinFingerprint, validateTeamJoin, type TeamJoinRequest, type TeamJoinResult } from "./team-membership.ts";
import { agentNameMatches, type AgentConversationQuery, type AgentConversationRecord, type AgentMessageQuery, type AgentMessageRecord, type AgentPublicParticipant, type AgentContextAdmission } from "./agent-context.ts";
import { compareSearchHits, afterSearchBoundary } from "./search.ts";
import type { SteeringIntent, SteeringStorage, SteeringIntentResult } from "./steering-storage.ts";
import type { SteeringSubmission } from "./message-delivery.ts";
import type { MessageAdmissionStorage, MessageRevision, PendingMessageMutation } from "./message-delivery.ts";
import { activityBoundary, activityCursor, activityKind, type ActivityPage, type ActivityItem, type ActivityView, type ConversationUnreadSummary } from "./inbox.ts";
import { assertConversationLifecycle, normalizeConversationFolderName } from "./types.ts";
import { messageMatchesFilters, messageMatchesTerms, type MessageSearchHit, type MessageSearchQuery } from "./search.ts";
import { assertTaskActor, taskTerminal, ThreadTaskConflictError, ThreadTaskUnavailableError,
  type FocusedTaskCommit, type FocusedTaskReceipt, type FocusedTaskTransition, type FocusedThreadTask } from "./thread-tasks.ts";
import type {
  Conversation,
  ConversationCursorStore,
  ConversationFolder,
  ConversationLifecycle,
  ConversationMessage,
  ConversationMetadata,
  ConversationThread,
  Identity,
  Participant,
  ResponseResult,
  Workspace,
  WorkspaceMember,
  MessageAttachment,
} from "./types.ts";

export type ConversationAttachmentStatus = "staged" | "attached" | "deleting";

export class ConversationMessageIdConflictError extends Error {}
export class ConversationAttachmentUnavailableError extends Error {}
export class ConversationResponseRetiredError extends Error {}
export class ConversationFolderConflictError extends Error {}
export class ConversationThreadUnavailableError extends Error {}
export interface ThreadReportCommitContext {
  threadId: string;
  sourceMessageId?: string;
  expiresAt: string;
}
export interface HumanThreadCommitOptions {
  actorIdentityId: string;
  expectedRosterRevision: number;
  administratorAdmission?: import("./types.ts").ThreadAdministratorAdmission;
}

/** Canonicalize trusted service attribution independently of caller-supplied candidate metadata. */
export function threadCreationAttribution(actorIdentityId: string, admission?: import("./types.ts").ThreadAdministratorAdmission): import("./types.ts").ThreadCreationAttribution {
  if (!admission?.externalAgent) return { identityId: actorIdentityId, source: admission ? "api" : "human" };
  const agent = admission.externalAgent;
  if (typeof agent !== "object" || !/^external_agent_[a-f0-9]{24}$/.test(agent.id)
    || typeof agent.displayName !== "string" || !agent.displayName.trim() || agent.displayName !== agent.displayName.trim()
    || agent.displayName.length > 100 || /[\u0000-\u001f\u007f]/.test(agent.displayName)
    || (admission.transport !== undefined && !["api", "mcp"].includes(admission.transport))) {
    throw new ConversationThreadUnavailableError("Invalid external agent attribution");
  }
  return { identityId: agent.id, source: "api", externalAgent: { id: agent.id, displayName: agent.displayName },
    authorizedByIdentityId: actorIdentityId, transport: admission.transport ?? "api" };
}

export interface ConversationAttachmentRecord {
  id: string;
  conversationId: string;
  uploaderIdentityId: string;
  filename: string;
  mimeType: MessageAttachment["mimeType"];
  size: number;
  contentHash: string;
  status: ConversationAttachmentStatus;
  messageId?: string;
  position?: number;
  createdAt: string;
}

export type NewConversationMessage = Omit<ConversationMessage, "sequence">;
export type NewResponseMessage = NewConversationMessage & { replyTo: string };

export interface MessageListOptions {
  afterSequence?: number;
  beforeSequence?: number;
  limit?: number;
}

export interface MessageCommitResult {
  message: ConversationMessage;
  outcome: "created" | "replayed" | "conflict";
}

export interface IdentityUpdateResult {
  identity: Identity;
  rosters: Array<{ conversationId: string; rosterRevision: number }>;
}

export interface WorkspaceMemberUpdateResult {
  member: WorkspaceMember;
  rosters: Array<{ conversationId: string; rosterRevision: number }>;
}

export interface ConversationRosterUpdateResult {
  conversation: ConversationMetadata;
  removedParticipantIds: string[];
}

export interface TeamWorkspaceRoleChange {
  workspaceId: string; actorIdentityId: string; targetIdentityId: string;
  expectedRole: "member" | "admin"; expectedUpdatedAt: string;
  action: "member" | "admin" | "transfer";
}
export interface ConversationStorage extends ConversationCursorStore, MessageAdmissionStorage, SteeringStorage {
  changeTeamWorkspaceRole(input: TeamWorkspaceRoleChange, beforeCommit?: () => Promise<void>): Promise<boolean>;
  /** Native identity/resource predicates are applied before ordering and LIMIT. */
  listAgentConversations(query: AgentConversationQuery): Promise<AgentConversationRecord[]>;
  listAgentMessages(query: AgentMessageQuery): Promise<AgentMessageRecord[]>;
  listAgentParticipants(query: Pick<AgentMessageQuery, "workspaceId" | "agentIdentityId" | "conversationId" | "limit">): Promise<AgentPublicParticipant[]>;
  /** Atomically authorize the complete release and seal its exact persisted read set. */
  admitAgentContext(admission: AgentContextAdmission): Promise<boolean>;
  listInbox(identityId: string): Promise<ConversationUnreadSummary[]>;
  listActivity(identityId: string, before?: string, workspaceId?: string, view?: ActivityView): Promise<ActivityPage>;
  /** Read-only. Persisted message rows only (never thread context snapshots), newest first by (createdAt, id). */
  searchMessages(query: MessageSearchQuery): Promise<MessageSearchHit[]>;
  acknowledgeRead(conversationId: string, identityId: string, sequence: number): Promise<number>;
  createIdentity(identity: Identity): Promise<Identity>;
  updateIdentity(identity: Identity): Promise<IdentityUpdateResult | undefined>;
  /** Trusted account projection; never changes status, type or public profile. */
  updateHumanDisplayName(identityId: string, displayName: string, updatedAt: string): Promise<IdentityUpdateResult | undefined>;
  getIdentity(identityId: string): Promise<Identity | undefined>;
  listIdentities(): Promise<Identity[]>;
  createWorkspace(workspace: Workspace): Promise<Workspace>;
  updateWorkspace(workspace: Workspace): Promise<Workspace | undefined>;
  getWorkspace(workspaceId: string): Promise<Workspace | undefined>;
  listWorkspaces(): Promise<Workspace[]>;
  addWorkspaceMember(member: WorkspaceMember): Promise<WorkspaceMember>;
  updateWorkspaceMember(
    member: WorkspaceMember,
    participant: Participant,
    expectedUpdatedAt: string,
    approvalActorId?: string,
    teamActorIdentityId?: string,
  ): Promise<WorkspaceMemberUpdateResult | undefined>;
  getWorkspaceMember(workspaceId: string, identityId: string): Promise<WorkspaceMember | undefined>;
  listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  createConversationFolder(folder: ConversationFolder): Promise<ConversationFolder>;
  getConversationFolder(folderId: string): Promise<ConversationFolder | undefined>;
  listWorkspaceConversationFolders(workspaceId: string): Promise<ConversationFolder[]>;
  updateConversationFolderName(folderId: string, name: string, updatedAt: string): Promise<ConversationFolder | undefined>;
  assignConversationFolder(conversationId: string, folderId: string | null): Promise<ConversationMetadata | undefined>;
  createConversation(conversation: Conversation): Promise<Conversation>;
  getConversationDeletionReceipt(conversationId: string): Promise<{ workspaceId: string } | undefined>;
  listPendingConversationDeletions(): Promise<string[]>;
  claimConversationDeletion(conversationId: string, actorIdentityId: string, confirmedName: string): Promise<{ conversationIds: string[]; attachmentIds: string[] } | undefined>;
  getConversationDeletionClaim(conversationId: string): Promise<{ conversationIds: string[]; attachmentIds: string[] } | undefined>;
  completeConversationDeletion(conversationId: string): Promise<void>;
  commitHumanThread(conversation: Conversation, options: HumanThreadCommitOptions): Promise<{ conversation: Conversation; created: boolean }>;
  setAgentTaskPolicy(conversationId: string, actorIdentityId: string, policy: "approval_required" | "allowed"): Promise<void>;
  commitFocusedThread(input: FocusedTaskCommit): Promise<FocusedTaskReceipt>;
  transitionFocusedThread(threadId: string, input: FocusedTaskTransition): Promise<{ task: FocusedThreadTask; report?: ConversationMessage; changed: boolean }>;
  listWorkspaceConversations(workspaceId: string): Promise<ConversationMetadata[]>;
  /** Direct children only; count all persisted reply rows (including canceled), not context snapshots or sequence allocation. */
  listThreadSummaries(parentConversationId: string): Promise<ConversationThread[]>;
  getConversation(conversationId: string): Promise<Conversation | undefined>;
  getConversationMetadata(conversationId: string): Promise<ConversationMetadata | undefined>;
  getConversationLifecycle(conversationId: string): Promise<ConversationLifecycle | undefined>;
  putConversationLifecycle(lifecycle: ConversationLifecycle): Promise<ConversationLifecycle>;
  listMessages(conversationId: string, options?: MessageListOptions): Promise<ConversationMessage[] | undefined>;
  updateConversationName(conversationId: string, name: string): Promise<ConversationMetadata | undefined>;
  replaceConversationParticipants(
    conversationId: string,
    participants: Participant[],
    expectedRosterRevision: number,
    updatedAt: string,
  ): Promise<ConversationRosterUpdateResult | undefined>;
  stageAttachment(attachment: ConversationAttachmentRecord): Promise<void>;
  hasAttachment(attachmentId: string): Promise<boolean>;
  getAttachment(conversationId: string, attachmentId: string): Promise<ConversationAttachmentRecord | undefined>;
  claimStagedAttachmentsForCleanup(cutoff: string, limit: number): Promise<ConversationAttachmentRecord[]>;
  completeAttachmentDeletion(attachmentIds: string[]): Promise<void>;
  appendMessage(message: NewConversationMessage, attachmentIds?: string[]): Promise<ConversationMessage>;
  commitAgentMessage(message: NewConversationMessage, idempotencyKey: string, requestFingerprint: string, workspaceId: string): Promise<MessageCommitResult>;
  commitMessage(
    message: NewConversationMessage,
    idempotencyKey: string,
    requestFingerprint: string,
    attachmentIds?: string[],
  ): Promise<MessageCommitResult>;
  /** Required authority-bearing operation, not an ignorable hint on ordinary writes. */
  commitThreadReport(message: NewConversationMessage, idempotencyKey: string, requestFingerprint: string,
    context: ThreadReportCommitContext): Promise<MessageCommitResult>;
  commitResponse(
    message: NewResponseMessage,
    triggerSequence: number,
  ): Promise<ResponseResult>;
  close?(): Promise<void> | void;
}

function messageAttachment(attachment: ConversationAttachmentRecord): MessageAttachment {
  return {
    id: attachment.id,
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    size: attachment.size,
    altText: attachment.filename,
    contentUrl: `/conversations/${attachment.conversationId}/attachments/${attachment.id}/content`,
  };
}

function copyMessage(message: ConversationMessage): ConversationMessage {
  return {
    ...message,
    to: [...message.to],
    ...(message.attachments ? { attachments: message.attachments.map((attachment) => ({ ...attachment })) } : {}),
    ...(message.delivery ? { delivery: structuredClone(message.delivery) } : {}),
  };
}

function copyConversation(conversation: Conversation): Conversation {
  return {
    ...conversation,
    folderId: conversation.folderId ?? null,
    ...(conversation.thread ? { thread: { ...structuredClone(conversation.thread), context: conversation.thread.context.map(message => ({ ...copyMessage(message),
      ...(message.delivery ? { delivery: { ...structuredClone(message.delivery), state: "sealed" as const, editable: false } } : {}) })) } } : {}),
    participants: conversation.participants.map((participant) => ({ ...participant })),
    messages: conversation.messages.map(copyMessage),
  };
}

export class InMemoryConversationStorage implements ConversationStorage, ConversationCursorStore {
  async changeTeamWorkspaceRole(input: TeamWorkspaceRoleChange, beforeCommit?: () => Promise<void>): Promise<boolean> {
    if (!["admin", "member", "transfer"].includes(input.action) || !["admin", "member"].includes(input.expectedRole) || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) return false;
    await beforeCommit?.();
    const actor = this.workspaceMembers.get(`${input.workspaceId}:${input.actorIdentityId}`), target = this.workspaceMembers.get(`${input.workspaceId}:${input.targetIdentityId}`);
    if (this.workspaces.get(input.workspaceId)?.status !== "active" || input.actorIdentityId === input.targetIdentityId
      || actor?.status !== "active" || actor.accessRole !== "owner" || target?.status !== "active"
      || target.accessRole !== input.expectedRole || target.updatedAt !== input.expectedUpdatedAt
      || !["admin", "member"].includes(target.accessRole)
      || [input.actorIdentityId, input.targetIdentityId].some(id => this.identities.get(id)?.type !== "human" || this.identities.get(id)?.status !== "active")) return false;
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(actor.updatedAt) + 1, Date.parse(target.updatedAt) + 1)).toISOString();
    this.workspaceMembers.set(`${input.workspaceId}:${target.identityId}`, { ...target, accessRole: input.action === "transfer" ? "owner" : input.action, updatedAt });
    if (input.action === "transfer") this.workspaceMembers.set(`${input.workspaceId}:${actor.identityId}`, { ...actor, accessRole: "admin", updatedAt });
    return true;
  }
  private nativeActor(workspaceId: string, agentIdentityId: string): boolean {
    const actor = this.identities.get(agentIdentityId);
    return this.workspaces.get(workspaceId)?.status === "active" && actor?.type === "agent" && actor.status === "active"
      && this.workspaceMembers.get(`${workspaceId}:${agentIdentityId}`)?.status === "active";
  }

  private nativeConversation(workspaceId: string, agentIdentityId: string, conversationId: string): Conversation | undefined {
    const conversation = this.conversations.get(conversationId);
    const parent = conversation?.thread ? this.conversations.get(conversation.thread.parentConversationId) : conversation;
    if (!this.nativeActor(workspaceId, agentIdentityId) || !conversation || !parent || parent.thread
      || conversation.workspaceId !== workspaceId || parent.workspaceId !== workspaceId || conversation.deletionPending || parent.deletionPending
      || (!this.workspaceMembers.get(`${workspaceId}:${agentIdentityId}`)?.manageChannels
        && !parent.participants.some(participant => participant.id === agentIdentityId && participant.type === "agent" && participant.status !== "disabled"))) return undefined;
    return conversation;
  }

  async listAgentConversations(query: AgentConversationQuery): Promise<AgentConversationRecord[]> {
    const records: AgentConversationRecord[] = [];
    const compare = (left: AgentConversationRecord, right: AgentConversationRecord) => (query.sort === "recent" ? (right.lastActivityAt ?? "").localeCompare(left.lastActivityAt ?? "") : 0) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
    for (const conversation of this.conversations.values()) {
      if (query.conversationId !== undefined ? conversation.id !== query.conversationId
        : query.parentConversationId !== undefined ? conversation.thread?.parentConversationId !== query.parentConversationId : Boolean(conversation.thread)) continue;
      const streams = [...this.conversations.values()].filter(c => c.id === conversation.id || c.thread?.parentConversationId === conversation.id);
      const lastActivityAt = streams.flatMap(c => c.deletionPending ? [] : c.messages.filter(m => m.delivery?.state !== "canceled" && m.delivery?.kind !== "steering").map(m => m.createdAt))
        .reduce((a, b) => a > b ? a : b, conversation.createdAt);
      if (query.since !== undefined && lastActivityAt < query.since) continue;
      if (query.afterId !== undefined && (query.sort === "recent"
        ? !query.afterActivityAt || lastActivityAt > query.afterActivityAt || (lastActivityAt === query.afterActivityAt && conversation.id <= query.afterId)
        : conversation.id <= query.afterId)) continue;
      if (query.query !== undefined && !agentNameMatches(conversation.name, query.query)) continue;
      if (!this.nativeConversation(query.workspaceId, query.agentIdentityId, conversation.id)) continue;
      const parent = conversation.thread ? this.conversations.get(conversation.thread.parentConversationId)! : conversation;
      const lifecycle = this.lifecycles.get(parent.id);
      const root = conversation.thread ? parent.messages.find(message => message.id === conversation.thread!.rootMessageId) : undefined;
      records.push({ id: conversation.id, workspaceId: conversation.workspaceId, name: conversation.name, createdAt: conversation.createdAt, lastActivityAt,
        ...(conversation.thread ? { parentConversationId: parent.id, rootMessageId: conversation.thread.rootMessageId } : {}),
        ...(root ? { rootSequence: root.sequence } : {}),
        ...(lifecycle ? { lifecycleState: lifecycle.state, ...(lifecycle.snoozedUntil ? { snoozedUntil: lifecycle.snoozedUntil } : {}) } : {}),
        ...(conversation.thread?.task ? { taskState: conversation.thread.task.state, ...(conversation.thread.task.closedAt ? { closedAt: conversation.thread.task.closedAt } : {}) } : {}) });
      records.sort(compare);
      if (records.length > query.limit) records.pop();
    }
    return records.sort(compare).slice(0, query.limit);
  }

  async listAgentMessages(query: AgentMessageQuery): Promise<AgentMessageRecord[]> {
    const conversation = this.nativeConversation(query.workspaceId, query.agentIdentityId, query.conversationId);
    if (!conversation) return [];
    const rows = conversation.messages.filter(message => message.delivery?.state !== "canceled" && message.delivery?.kind !== "steering"
      && (query.beforeSequence === undefined || message.sequence < query.beforeSequence)
      && (query.afterSequence === undefined || message.sequence > query.afterSequence));
    const page = query.beforeSequence === undefined ? rows.slice(0, query.limit) : rows.slice(-query.limit);
    return page.map(message => ({ id: message.id, conversationId: message.conversationId, sequence: message.sequence,
      participantId: message.participantId, body: message.body, to: [...message.to], createdAt: message.createdAt,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}), attachmentIds: (message.attachments ?? []).map(attachment => attachment.id),
      revision: message.delivery?.revision ?? 1 }));
  }

  async listAgentParticipants(query: Pick<AgentMessageQuery, "workspaceId" | "agentIdentityId" | "conversationId" | "limit">): Promise<AgentPublicParticipant[]> {
    const conversation = this.nativeConversation(query.workspaceId, query.agentIdentityId, query.conversationId);
    if (!conversation) return [];
    const parent = conversation.thread ? this.conversations.get(conversation.thread.parentConversationId)! : conversation;
    return parent.participants.slice(0, query.limit).map(participant => ({ id: participant.id, handle: participant.handle, type: participant.type,
      ...(participant.displayName === undefined ? {} : { displayName: participant.displayName }), status: participant.status ?? "active" }));
  }

  async admitAgentContext(admission: AgentContextAdmission): Promise<boolean> {
    if (!this.nativeActor(admission.workspaceId, admission.agentIdentityId)
      || admission.conversationIds.some(id => !this.nativeConversation(admission.workspaceId, admission.agentIdentityId, id))
      || admission.messages.some(message => !this.nativeConversation(admission.workspaceId, admission.agentIdentityId, message.conversationId))) return false;
    return this.admitMessagesNow(admission.messages);
  }

  private mutableDeliveryActor(conversationId: string, actorId: string): boolean {
    const child = this.conversations.get(conversationId);
    const parent = child?.thread ? this.conversations.get(child.thread.parentConversationId) : child;
    const actor = this.identities.get(actorId);
    return Boolean(child && parent && !child.thread?.task?.closedAt && child.workspaceId === parent.workspaceId
      && this.workspaces.get(parent.workspaceId)?.status === "active" && this.lifecycles.get(parent.id)?.state !== "settled"
      && actor?.type === "human" && actor.status === "active"
      && parent.participants.some(p => p.id === actorId && p.type === "human" && p.status !== "disabled")
      && this.workspaceMembers.get(`${parent.workspaceId}:${actorId}`)?.status === "active");
  }

  private messageRevision(reference: MessageRevision): ConversationMessage | undefined {
    return this.conversations.get(reference.conversationId)?.messages.find(message => message.id === reference.messageId);
  }

  private admitMessagesNow(references: MessageRevision[]): boolean {
    if (references.some(reference => !Number.isSafeInteger(reference.revision) || reference.revision < 1)) return false;
    const messages = references.map(reference => this.messageRevision(reference));
    if (messages.some((message, index) => !message || (message.delivery?.revision ?? 1) !== references[index]!.revision
      || (message.delivery && (message.delivery.kind !== "queued" || !["pending", "sealed"].includes(message.delivery.state))))) return false;
    for (const message of messages) if (message!.delivery) message!.delivery = { ...message!.delivery!, state: "sealed", editable: false };
    return true;
  }

  async admitMessages(references: MessageRevision[]): Promise<boolean> {
    return this.admitMessagesNow(references);
  }

  async mutatePendingMessage(reference: MessageRevision, authorId: string, mutation: PendingMessageMutation): Promise<boolean> {
    const message = this.messageRevision(reference);
    if (!this.mutableDeliveryActor(reference.conversationId, authorId) || !Number.isSafeInteger(reference.revision) || reference.revision < 1 || reference.revision >= Number.MAX_SAFE_INTEGER
      || !message || message.participantId !== authorId || message.authoredInvocationId || message.authoredSkill
      || message.delivery?.revision !== reference.revision || message.delivery.state !== "pending" || message.delivery.kind !== "queued") return false;
    if (mutation.type === "edit") message.body = mutation.body;
    message.delivery = { ...message.delivery, revision: reference.revision + 1,
      state: mutation.type === "cancel" ? "canceled" : "pending", editable: false };
    return true;
  }

  private sealThreadContext(parentId: string, context: ConversationMessage[]): void {
    if (context.some(snapshot => snapshot.conversationId !== parentId
      || this.conversations.get(parentId)?.messages.find(message => message.id === snapshot.id)?.body !== snapshot.body)
      || !this.admitMessagesNow(context.map(message => ({ conversationId: parentId, messageId: message.id, revision: message.delivery?.revision ?? 1 })))) {
      throw new ConversationThreadUnavailableError("Thread context changed before capture");
    }
  }

  private readonly steeringIntents = new Map<string, SteeringIntent>();
  private steeringKey(conversationId: string, actorId: string, requestId: string) { return JSON.stringify([conversationId, actorId, requestId]); }
  async getSteeringIntent(conversationId: string, actorId: string, requestId: string): Promise<SteeringIntent | undefined> {
    const intent = this.steeringIntents.get(this.steeringKey(conversationId, actorId, requestId));
    return intent && structuredClone(intent);
  }
  async getMessageSteeringIntent(messageId: string): Promise<SteeringIntent | undefined> {
    const intent = [...this.steeringIntents.values()].find(value => value.messageId === messageId);
    return intent && structuredClone(intent);
  }
  async createSteeringIntent(intent: SteeringIntent, pending?: SteeringSubmission["pendingMessage"]): Promise<SteeringIntentResult> {
    if (!this.mutableDeliveryActor(intent.conversationId, intent.actorId)) return { error: { code: "forbidden" } };
    const key = this.steeringKey(intent.conversationId, intent.actorId, intent.requestId);
    const prior = this.steeringIntents.get(key);
    if (prior) return prior.fingerprint === intent.fingerprint ? { intent: structuredClone(prior), created: false } : { error: { code: "request_id_conflict" } };
    const conversation = this.conversations.get(intent.conversationId);
    if (!conversation || conversation.thread?.task?.closedAt) throw new ConversationThreadUnavailableError();
    if (pending) {
      const message = conversation.messages.find(message => message.id === pending.messageId);
      if (!message || message.participantId !== intent.actorId) return { error: { code: "forbidden" } };
      const current = { revision: message.delivery?.revision ?? 1, state: message.delivery?.state ?? "sealed" as const };
      if (current.revision !== pending.expectedRevision || message.body !== intent.body) return { error: { code: "revision_conflict", current } };
      if (JSON.stringify(message.to) !== JSON.stringify([intent.participantId])) return { error: { code: "target_unavailable", current } };
      if (current.state !== "pending" || message.authoredInvocationId || message.authoredSkill) return { error: { code: "sealed", current } };
      if (message.attachments?.length) return { error: { code: "attachments_unsupported", current } };
      intent = { ...intent, messageId: message.id };
      message.delivery = { revision: current.revision + 1, state: "sealed", kind: "steering", editable: false };
    } else {
      if ([...this.conversations.values()].some(value => value.messages.some(message => message.id === intent.messageId))) throw new ConversationMessageIdConflictError();
      conversation.messages.push({ id: intent.messageId, conversationId: intent.conversationId,
        sequence: (conversation.messages.at(-1)?.sequence ?? 0) + 1, participantId: intent.actorId, to: [intent.participantId], body: intent.body,
        createdAt: new Date().toISOString(), attachments: [], delivery: { revision: 1, state: "sealed", kind: "steering", editable: false } });
    }
    this.steeringIntents.set(key, structuredClone(intent));
    return { intent: structuredClone(intent), created: true };
  }
  async claimSteeringIntent(conversationId: string, actorId: string, requestId: string): Promise<boolean> {
    const intent = this.steeringIntents.get(this.steeringKey(conversationId, actorId, requestId));
    if (!intent || intent.phase !== "pending" || !this.mutableDeliveryActor(conversationId, actorId)) return false;
    intent.phase = "dispatching"; return true;
  }
  async settleSteeringIntent(conversationId: string, actorId: string, requestId: string, phase: "accepted" | "not_delivered" | "uncertain", reason?: SteeringIntent["reason"]): Promise<void> {
    const intent = this.steeringIntents.get(this.steeringKey(conversationId, actorId, requestId));
    if (intent && ["pending", "dispatching"].includes(intent.phase)) { intent.phase = phase; intent.reason = reason; }
  }

  private readonly identities = new Map<string, Identity>();
  private readonly workspaces = new Map<string, Workspace>();
  private readonly workspaceMembers = new Map<string, WorkspaceMember>();
  private readonly conversations = new Map<string, Conversation>();
  private readonly folders = new Map<string, ConversationFolder>();
  private readonly lifecycles = new Map<string, ConversationLifecycle>();
  private readonly cursors = new Map<string, number>();
  private readonly humanReadCursors = new Map<string, number>();
  private readonly responses = new Map<string, ConversationMessage>();
  private readonly attachments = new Map<string, ConversationAttachmentRecord>();
  private readonly messageRequests = new Map<
    string,
    { requestFingerprint: string; message: ConversationMessage }
  >();
  private readonly pendingMessages = new Map<string, Promise<MessageCommitResult>>();
  private readonly pendingResponses = new Map<string, Promise<ResponseResult>>();
  private readonly taskRequests = new Map<string, { threadId: string; fingerprint: string }>();

  private inboxConversations(identityId: string): Conversation[] {
    const identity = this.identities.get(identityId);
    if (identity?.type !== "human" || identity.status !== "active") return [];
    return [...this.conversations.values()].filter(conversation =>
      this.workspaceMembers.get(`${conversation.workspaceId}:${identityId}`)?.status === "active"
      && (this.conversations.get(conversation.thread?.parentConversationId ?? conversation.id)?.participants ?? [])
        .some(p => p.id === identityId && p.status !== "disabled"));
  }

  async listInbox(identityId: string): Promise<ConversationUnreadSummary[]> {
    return this.inboxConversations(identityId).map(conversation => {
      const readSequence = this.humanReadCursors.get(`${conversation.id}:${identityId}`);
      const unread = conversation.messages.filter(message => message.sequence > (readSequence ?? 0) && message.participantId !== identityId);
      return { conversationId: conversation.id, workspaceId: conversation.workspaceId,
        parentConversationId: conversation.thread?.parentConversationId, readSequence,
        latestSequence: conversation.messages.at(-1)?.sequence ?? 0,
        latestMessageAt: conversation.messages.at(-1)?.createdAt,
        count: unread.length, mentionCount: unread.filter(m => m.to.includes(identityId)).length,
        activityCount: unread.filter(message => activityKind(conversation, message, identityId)).length,
        firstUnreadSequence: unread[0]?.sequence };
    });
  }

  async listActivity(identityId: string, before?: string, workspaceId?: string, view?: ActivityView): Promise<ActivityPage> {
    const items: ActivityItem[] = [];
    for (const conversation of this.inboxConversations(identityId)) {
      if (workspaceId !== undefined && conversation.workspaceId !== workspaceId) continue;
      const floor = this.humanReadCursors.get(`${conversation.id}:${identityId}`) ?? 0;
      const root = conversation.thread?.context.find(message => message.id === conversation.thread!.rootMessageId);
      if (view === "threads" && !conversation.thread) continue;
      const matching = conversation.messages.filter(message => (view === "unread"
        ? message.participantId !== identityId && message.sequence > floor : activityKind(conversation, message, identityId))
        && (view !== "mentions" || message.to.includes(identityId) || message.to.includes("@conversation")));
      const grouped = view !== undefined && Boolean(conversation.thread);
      const representatives = grouped ? [...matching].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(0, 1) : matching;
      for (const message of representatives) {
        const kind = activityKind(conversation, message, identityId)
          ?? (view === "unread" ? conversation.thread ? "thread-reply" : "message" : undefined);
        if (!kind) continue;
        items.push({ id: message.id, conversationId: conversation.id, workspaceId: conversation.workspaceId,
          parentConversationId: conversation.thread?.parentConversationId, rootSequence: root?.sequence,
          conversationName: conversation.name,
          channelName: this.conversations.get(conversation.thread?.parentConversationId ?? conversation.id)?.name ?? conversation.name,
          threadPreview: root?.body.slice(0, 256),
          authorName: this.identities.get(message.participantId)?.displayName ?? message.participantId,
          preview: message.body.slice(0, 256), sequence: message.sequence, createdAt: message.createdAt,
          kind, unread: grouped ? matching.some(item => item.sequence > floor) : message.sequence > floor,
          ...(view === undefined ? {} : {
            authorCount: grouped ? new Set(matching.map(item => item.participantId)).size : 1,
            unreadCount: grouped ? matching.filter(item => item.sequence > floor).length : Number(message.sequence > floor),
          }),
          firstUnreadSequence: conversation.messages.find(m => m.sequence > floor && m.participantId !== identityId)?.sequence });
      }
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const boundary = activityBoundary(before);
    const remaining = boundary ? items.filter(item => item.createdAt < boundary.createdAt || (item.createdAt === boundary.createdAt && item.id < boundary.id)) : items;
    const page = remaining.slice(0, 50);
    return { items: page, ...(remaining.length > 50 ? { nextCursor: activityCursor(page.at(-1)!) } : {}) };
  }

  async searchMessages({ workspaceId, conversationId, terms, before, limit, sort, nativeAgentIdentityId, ...filters }: MessageSearchQuery): Promise<MessageSearchHit[]> {
    const hits: MessageSearchHit[] = [];
    for (const conversation of this.conversations.values()) {
      const parentId = conversation.thread?.parentConversationId ?? conversation.id;
      if (conversation.workspaceId !== workspaceId || (conversationId !== undefined && parentId !== conversationId)) continue;
      if (nativeAgentIdentityId !== undefined && !this.nativeConversation(workspaceId, nativeAgentIdentityId, conversation.id)) continue;
      const parent = this.conversations.get(parentId);
      const root = conversation.thread ? parent?.messages.find(message => message.id === conversation.thread!.rootMessageId)
        ?? conversation.thread.context.find(message => message.id === conversation.thread!.rootMessageId) : undefined;
      const lifecycle = this.lifecycles.get(parentId);
      for (const message of conversation.messages) {
        if (nativeAgentIdentityId !== undefined && (message.delivery?.state === "canceled" || message.delivery?.kind === "steering")) continue;
        if (!messageMatchesFilters(message, filters) || !messageMatchesTerms(message.body, terms)) continue;
        hits.push({ id: message.id, conversationId: conversation.id, workspaceId,
          ...(conversation.thread ? { parentConversationId: parentId } : {}),
          ...(root ? { rootSequence: root.sequence, threadPreview: root.body.slice(0, 256) } : {}),
          sequence: message.sequence, participantId: message.participantId,
          authorName: this.identities.get(message.participantId)?.displayName ?? message.participantId,
          createdAt: message.createdAt, body: message.body, conversationName: parent?.name ?? conversation.name,
          ...(nativeAgentIdentityId === undefined ? {} : { deliveryRevision: message.delivery?.revision ?? 1 }),
          ...(lifecycle ? { lifecycleState: lifecycle.state, ...(lifecycle.snoozedUntil ? { snoozedUntil: lifecycle.snoozedUntil } : {}) } : {}) });
        if (nativeAgentIdentityId !== undefined) {
          if (before && !afterSearchBoundary(hits.at(-1)!, before, sort)) hits.pop();
          hits.sort((left, right) => compareSearchHits(left, right, sort));
          if (hits.length > limit) hits.pop();
        }
      }
    }
    // Binary string order, matching SQLite and the cursor boundary.
    return hits.filter(hit => !before || afterSearchBoundary(hit, before, sort)).sort((a, b) => compareSearchHits(a, b, sort)).slice(0, limit);
  }

  async acknowledgeRead(conversationId: string, identityId: string, sequence: number): Promise<number> {
    const key = `${conversationId}:${identityId}`;
    const next = Math.max(this.humanReadCursors.get(key) ?? 0, sequence);
    this.humanReadCursors.set(key, next);
    return next;
  }

  async createIdentity(identity: Identity): Promise<Identity> {
    if (this.identities.has(identity.id)) throw new Error(`Identity id already exists: ${identity.id}`);
    this.identities.set(identity.id, { ...identity });
    return { ...identity };
  }

  async updateHumanDisplayName(identityId: string, displayName: string, updatedAt: string): Promise<IdentityUpdateResult | undefined> {
    const identity = this.identities.get(identityId);
    if (!identity || identity.type !== "human" || identity.status !== "active") return undefined;
    return this.updateIdentity({ ...identity, displayName, updatedAt });
  }

  async updateIdentity(identity: Identity): Promise<IdentityUpdateResult | undefined> {
    if (!this.identities.has(identity.id)) return undefined;
    this.identities.set(identity.id, { ...identity });
    const rosters: IdentityUpdateResult["rosters"] = [];
    for (const conversation of this.conversations.values()) {
      if (this.lifecycles.get(conversation.id)?.state === "settled") continue;
      const participant = conversation.participants.find(({ id }) => id === identity.id);
      if (!participant) continue;
      participant.displayName = identity.displayName;
      conversation.rosterRevision += 1;
      rosters.push({ conversationId: conversation.id, rosterRevision: conversation.rosterRevision });
    }
    return { identity: { ...identity }, rosters };
  }

  async getIdentity(identityId: string): Promise<Identity | undefined> {
    const identity = this.identities.get(identityId);
    return identity ? { ...identity } : undefined;
  }

  async listIdentities(): Promise<Identity[]> {
    return [...this.identities.values()].map((identity) => ({ ...identity }));
  }

  async createWorkspace(workspace: Workspace): Promise<Workspace> {
    if (this.workspaces.has(workspace.id)) throw new Error(`Workspace id already exists: ${workspace.id}`);
    this.workspaces.set(workspace.id, { ...workspace });
    return { ...workspace };
  }

  async updateWorkspace(workspace: Workspace): Promise<Workspace | undefined> {
    if (!this.workspaces.has(workspace.id)) return undefined;
    this.workspaces.set(workspace.id, { ...workspace });
    return { ...workspace };
  }

  async getWorkspace(workspaceId: string): Promise<Workspace | undefined> {
    const workspace = this.workspaces.get(workspaceId);
    return workspace ? { ...workspace } : undefined;
  }

  async listWorkspaces(): Promise<Workspace[]> {
    return [...this.workspaces.values()].map((workspace) => ({ ...workspace }));
  }

  private readonly teamJoinReceipts = new Map<string, string>();

  async commitTeamJoin(request: TeamJoinRequest): Promise<TeamJoinResult> {
    const fingerprint = teamJoinFingerprint(request), key = `${request.member.workspaceId}:${request.member.identityId}`;
    const previous = this.teamJoinReceipts.get(request.id), existing = this.workspaceMembers.get(key);
    if (previous !== undefined) {
      if (previous !== fingerprint) throw new TeamJoinError("conflict");
      return existing?.status === "active" ? { state: "already-joined", member: { ...existing } } : { state: "removed" };
    }
    validateTeamJoin(request, { identity: this.identities.get(request.member.identityId), workspace: this.workspaces.get(request.member.workspaceId),
      issuer: request.issuerIdentityId ? this.identities.get(request.issuerIdentityId) : undefined,
      issuerMember: request.issuerIdentityId ? this.workspaceMembers.get(`${request.member.workspaceId}:${request.issuerIdentityId}`) : undefined, member: existing });
    if (!existing && [...this.workspaceMembers.values()].some(other => other.workspaceId === request.member.workspaceId && other.mentionHandle.toLowerCase() === request.member.mentionHandle.toLowerCase())) throw new TeamJoinError("conflict");
    if (request.bootstrapWorkspace) this.workspaces.set(request.bootstrapWorkspace.id, { ...request.bootstrapWorkspace });
    if (!existing) this.workspaceMembers.set(key, { ...request.member });
    this.teamJoinReceipts.set(request.id, fingerprint);
    return { state: existing ? "already-joined" : "joined", member: { ...(existing ?? request.member) } };
  }

  async addWorkspaceMember(member: WorkspaceMember): Promise<WorkspaceMember> {
    this.workspaceMembers.set(`${member.workspaceId}:${member.identityId}`, { ...member });
    return { ...member };
  }

  async updateWorkspaceMember(
    member: WorkspaceMember,
    participant: Participant,
    expectedUpdatedAt: string,
    approvalActorId?: string,
    teamActorIdentityId?: string,
  ): Promise<WorkspaceMemberUpdateResult | undefined> {
    const key = `${member.workspaceId}:${member.identityId}`;
    const current = this.workspaceMembers.get(key);
    if (teamActorIdentityId !== undefined) {
      const actor = this.workspaceMembers.get(`${member.workspaceId}:${teamActorIdentityId}`), identity = this.identities.get(teamActorIdentityId);
      if (this.workspaces.get(member.workspaceId)?.status !== "active" || identity?.type !== "human" || identity.status !== "active" || actor?.status !== "active"
        || !["owner", "admin"].includes(actor.accessRole) || current?.accessRole === "owner" || (actor.accessRole === "admin" && current?.accessRole !== "member")
        || member.status !== "disabled" || member.accessRole !== current?.accessRole) throw new TeamJoinError("forbidden");
    }
    if (current?.updatedAt !== expectedUpdatedAt) return undefined;
    if (approvalActorId) {
      const administrator = this.workspaceMembers.get(`${member.workspaceId}:${approvalActorId}`);
      const identity = this.identities.get(approvalActorId);
      if (identity?.type !== "human" || identity.status !== "active" || administrator?.status !== "active"
        || !["owner", "admin"].includes(administrator.accessRole) || this.workspaces.get(member.workspaceId)?.status !== "active"
        || this.identities.get(member.identityId)?.type !== "agent") throw new Error("Approval administrator unavailable");
    }
    if (current.status === "active" && current.accessRole === "owner"
      && (member.status !== "active" || member.accessRole !== "owner")
      && ![...this.workspaceMembers.values()].some((candidate) =>
        candidate.workspaceId === member.workspaceId
        && candidate.identityId !== member.identityId
        && candidate.status === "active"
        && candidate.accessRole === "owner")) {
      throw new Error("Workspace must retain an active owner");
    }
    const duplicate = [...this.workspaceMembers.values()].find(
      (candidate) => candidate.workspaceId === member.workspaceId
        && candidate.identityId !== member.identityId
        && candidate.mentionHandle === member.mentionHandle,
    );
    if (duplicate) throw new Error("Workspace mention handle already exists");
    this.workspaceMembers.set(key, { ...member });
    const rosters: WorkspaceMemberUpdateResult["rosters"] = [];
    for (const conversation of this.conversations.values()) {
      if (conversation.workspaceId !== member.workspaceId || this.lifecycles.get(conversation.id)?.state === "settled") continue;
      const index = conversation.participants.findIndex(({ id }) => id === member.identityId);
      if (index < 0) continue;
      conversation.participants[index] = { ...participant };
      conversation.rosterRevision += 1;
      if (member.status === "disabled") {
        this.cursors.set(
          `${conversation.id}:${member.identityId}`,
          conversation.messages.at(-1)?.sequence ?? 0,
        );
      }
      rosters.push({ conversationId: conversation.id, rosterRevision: conversation.rosterRevision });
    }
    return { member: { ...member }, rosters };
  }

  async getWorkspaceMember(
    workspaceId: string,
    identityId: string,
  ): Promise<WorkspaceMember | undefined> {
    const member = this.workspaceMembers.get(`${workspaceId}:${identityId}`);
    return member ? { ...member } : undefined;
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return [...this.workspaceMembers.values()]
      .filter((member) => member.workspaceId === workspaceId)
      .map((member) => ({ ...member }));
  }

  async createConversationFolder(folder: ConversationFolder): Promise<ConversationFolder> {
    if (!this.workspaces.has(folder.workspaceId)) throw new Error("Folder Workspace not found");
    const name = normalizeConversationFolderName(folder.name);
    if (this.folders.has(folder.id) || [...this.folders.values()].some((existing) =>
      existing.workspaceId === folder.workspaceId && existing.name.toLowerCase() === name.toLowerCase())) {
      throw new ConversationFolderConflictError("Folder id or name already exists in this Workspace");
    }
    const stored = { ...folder, name };
    this.folders.set(folder.id, stored);
    return { ...stored };
  }

  async getConversationFolder(folderId: string): Promise<ConversationFolder | undefined> {
    const folder = this.folders.get(folderId);
    return folder ? { ...folder } : undefined;
  }

  async listWorkspaceConversationFolders(workspaceId: string): Promise<ConversationFolder[]> {
    return [...this.folders.values()].filter((folder) => folder.workspaceId === workspaceId)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id))
      .map((folder) => ({ ...folder }));
  }

  async updateConversationFolderName(folderId: string, name: string, updatedAt: string): Promise<ConversationFolder | undefined> {
    const folder = this.folders.get(folderId);
    if (!folder) return undefined;
    const normalized = normalizeConversationFolderName(name);
    if ([...this.folders.values()].some((existing) =>
      existing.id !== folderId && existing.workspaceId === folder.workspaceId
      && existing.name.toLowerCase() === normalized.toLowerCase())) {
      throw new ConversationFolderConflictError("Folder name already exists in this Workspace");
    }
    const updated = { ...folder, name: normalized, updatedAt };
    this.folders.set(folderId, updated);
    return { ...updated };
  }

  private assertFolderAssignment(conversation: Conversation, folderId: string | null | undefined): void {
    if (folderId == null) return;
    if (conversation.thread) throw new Error("Threads cannot be independently filed");
    const folder = this.folders.get(folderId);
    if (!folder || folder.workspaceId !== conversation.workspaceId) {
      throw new Error("Folder must belong to the Conversation Workspace");
    }
  }

  async assignConversationFolder(conversationId: string, folderId: string | null): Promise<ConversationMetadata | undefined> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return undefined;
    if (conversation.thread) throw new Error("Threads cannot be independently filed");
    this.assertFolderAssignment(conversation, folderId);
    conversation.folderId = folderId;
    return await this.getConversationMetadata(conversationId);
  }

  private readonly deletedConversations = new Map<string, { workspaceId: string }>();
  async getConversationDeletionReceipt(conversationId: string) { return this.deletedConversations.get(conversationId); }

  async listPendingConversationDeletions(): Promise<string[]> {
    return [...this.conversations.values()].filter(c => !c.thread && c.deletionPending).map(c => c.id);
  }

  async claimConversationDeletion(conversationId: string, actorIdentityId: string, confirmedName: string) {
    const parent = this.conversations.get(conversationId);
    if (!parent || parent.thread || parent.name !== confirmedName || this.lifecycles.get(parent.id)?.state !== "settled") return undefined;
    const member = this.workspaceMembers.get(`${parent.workspaceId}:${actorIdentityId}`);
    const actor = this.identities.get(actorIdentityId);
    if (actor?.type !== "human" || actor.status !== "active" || member?.status !== "active" || !["owner", "admin"].includes(member.accessRole)) return undefined;
    const scopes = [...this.conversations.values()].filter(c => c.id === conversationId || c.thread?.parentConversationId === conversationId);
    for (const conversation of scopes) conversation.deletionPending = true;
    const conversationIds = scopes.map(c => c.id);
    const attachments = [...this.attachments.values()].filter(a => conversationIds.includes(a.conversationId));
    for (const attachment of attachments) attachment.status = "deleting";
    return { conversationIds, attachmentIds: attachments.map(a => a.id) };
  }

  async getConversationDeletionClaim(conversationId: string) {
    const parent = this.conversations.get(conversationId);
    if (!parent?.deletionPending || parent.thread) return undefined;
    const conversationIds = [...this.conversations.values()].filter(c => c.id === parent.id || c.thread?.parentConversationId === parent.id).map(c => c.id);
    return { conversationIds, attachmentIds: [...this.attachments.values()].filter(a => conversationIds.includes(a.conversationId)).map(a => a.id) };
  }

  async completeConversationDeletion(conversationId: string): Promise<void> {
    const parent = this.conversations.get(conversationId);
    if (!parent?.deletionPending || parent.thread) return;
    const ids = new Set([...this.conversations.values()].filter(c => c.id === conversationId || c.thread?.parentConversationId === conversationId).map(c => c.id));
    for (const id of ids) { this.deletedConversations.set(id, { workspaceId: parent.workspaceId }); this.conversations.delete(id); this.lifecycles.delete(id); }
    for (const [key, a] of this.attachments) if (ids.has(a.conversationId)) this.attachments.delete(key);
    for (const [key, r] of this.messageRequests) if (ids.has(r.message.conversationId)) this.messageRequests.delete(key);
    for (const [key, r] of this.responses) if (ids.has(r.conversationId)) this.responses.delete(key);
    for (const [key, r] of this.taskRequests) if (ids.has(r.threadId)) this.taskRequests.delete(key);
    for (const [key, r] of this.steeringIntents) if (ids.has(r.conversationId)) this.steeringIntents.delete(key);
    for (const map of [this.cursors, this.humanReadCursors]) for (const key of map.keys()) if ([...ids].some(id => key.startsWith(`${id}:`))) map.delete(key);
  }

  async createConversation(conversation: Conversation): Promise<Conversation> {
    if (this.deletedConversations.has(conversation.id)) throw new Error("Conversation id was retired");
    if (conversation.thread?.task) throw new ThreadTaskUnavailableError("Focused tasks require their atomic commit");
    this.assertFolderAssignment(conversation, conversation.folderId);
    if (this.conversations.has(conversation.id)) throw new Error(`Conversation id already exists: ${conversation.id}`);
    if (conversation.thread && [...this.conversations.values()].some((existing) =>
      existing.thread?.parentConversationId === conversation.thread!.parentConversationId
      && existing.thread.rootMessageId === conversation.thread!.rootMessageId && !existing.thread.task)) {
      throw new Error("Thread already exists for this root message");
    }
    if (conversation.thread) this.sealThreadContext(conversation.thread.parentConversationId, conversation.thread.context);
    this.conversations.set(conversation.id, copyConversation(conversation));
    return copyConversation(conversation);
  }

  async commitHumanThread(candidate: Conversation, options: HumanThreadCommitOptions): Promise<{ conversation: Conversation; created: boolean }> {
    const origin = candidate.thread;
    const parent = origin && this.conversations.get(origin.parentConversationId);
    const actor = this.identities.get(options.actorIdentityId);
    const member = parent && this.workspaceMembers.get(`${parent.workspaceId}:${options.actorIdentityId}`);
    const admission = options.administratorAdmission;
    if (!parent || parent.deletionPending || parent.thread || parent.workspaceId !== candidate.workspaceId
      || parent.rosterRevision !== options.expectedRosterRevision
      || this.workspaces.get(parent.workspaceId)?.status !== "active"
      || actor?.status !== "active" || member?.status !== "active"
      || !(actor.type === "agent" && member.manageChannels || actor.type === "human" && parent.participants.some(p => p.id === actor.id && p.status !== "disabled"))
      || this.lifecycles.get(parent.id)?.state === "settled"
      || !parent.messages.some(m => m.id === origin!.rootMessageId)
      || (admission && (admission.workspaceId !== parent.workspaceId || !Number.isFinite(Date.parse(admission.expiresAt))
        || Date.parse(admission.expiresAt) <= Date.now() || !["owner", "admin"].includes(member.accessRole)))) {
      throw new ConversationThreadUnavailableError("Thread target changed or is unavailable");
    }
    const existing = [...this.conversations.values()].find(c => c.thread?.parentConversationId === parent.id && c.thread.rootMessageId === origin!.rootMessageId && !c.thread.task);
    // No yield between the current authority check and publication in this adapter.
    if (existing) return { conversation: (await this.getConversation(existing.id))!, created: false };
    if (this.conversations.has(candidate.id)) throw new ConversationThreadUnavailableError("Thread id is unavailable");
    const attributed = { ...candidate, thread: { ...origin!, createdBy: { ...threadCreationAttribution(actor.id, admission), ...(actor.type === "agent" ? { source: "api" as const, transport: "native" as const, displayName: actor.displayName ?? member.mentionHandle } : {}) } } };
    this.sealThreadContext(origin!.parentConversationId, origin!.context);

    this.conversations.set(candidate.id, copyConversation(attributed));
    return { conversation: (await this.getConversation(attributed.id))!, created: true };
  }

  private assertTaskAuthority(parentId: string, actorId: string, agentId?: string, task?: FocusedThreadTask): Conversation {
    const parent = this.conversations.get(parentId);
    assertTaskActor(parent, this.identities.get(actorId), parent && this.workspaceMembers.get(`${parent.workspaceId}:${actorId}`),
      parent ? this.workspaces.get(parent.workspaceId)?.status === "active" : false,
      this.lifecycles.get(parentId)?.state ?? "active", agentId, task);
    if (agentId && (this.identities.get(agentId)?.status !== "active"
      || this.workspaceMembers.get(`${parent!.workspaceId}:${agentId}`)?.status !== "active")) throw new ThreadTaskUnavailableError();
    return parent!;
  }

  async setAgentTaskPolicy(conversationId: string, actorIdentityId: string, policy: "approval_required" | "allowed"): Promise<void> {
    const parent = this.assertTaskAuthority(conversationId, actorIdentityId);
    if (this.identities.get(actorIdentityId)?.type !== "human") throw new ThreadTaskUnavailableError();
    parent.agentTaskPolicy = policy;
  }

  async commitFocusedThread({ candidate, requestKey, fingerprint }: FocusedTaskCommit): Promise<FocusedTaskReceipt> {
    const task = candidate.thread?.task;
    if (!task || !candidate.thread || candidate.messages.length || candidate.folderId != null
      || task.inputMessageId !== candidate.thread.rootMessageId) throw new ThreadTaskUnavailableError();
    const parent = this.assertTaskAuthority(candidate.thread.parentConversationId, task.creatorIdentityId, task.agentIdentityId);
    const actor = this.identities.get(task.creatorIdentityId)!;
    if ((actor.type === "human" ? "human" : "agent") !== task.initiator || !parent.messages.some(m => m.id === task.inputMessageId)) throw new ThreadTaskUnavailableError();
    const prior = this.taskRequests.get(requestKey);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new ThreadTaskConflictError("Task retry content changed");
      return { conversation: copyConversation(this.conversations.get(prior.threadId)!), created: false };
    }
    if (task.initiator === "agent" && [...this.conversations.values()].filter(c => c.thread?.parentConversationId === parent.id
      && c.thread.task?.initiator === "agent" && !c.thread.task.closedAt).length >= 5) throw new ThreadTaskUnavailableError("Five agent-created tasks remain open");
    if (this.conversations.has(candidate.id)) throw new ThreadTaskConflictError();
    const stored = copyConversation({ ...candidate, participants: parent.participants, rosterRevision: parent.rosterRevision });
    this.sealThreadContext(candidate.thread.parentConversationId, candidate.thread.context);
    this.conversations.set(stored.id, stored); this.taskRequests.set(requestKey, { threadId: stored.id, fingerprint });
    return { conversation: copyConversation(stored), created: true };
  }

  async transitionFocusedThread(threadId: string, input: FocusedTaskTransition): Promise<{ task: FocusedThreadTask; report?: ConversationMessage; changed: boolean }> {
    const child = this.conversations.get(threadId), task = child?.thread?.task;
    if (!child?.thread || !task) throw new ThreadTaskUnavailableError();
    const completing = Boolean(input.resultMessage || input.resultMessageId);
    const retaining = input.retainResultOnly === true && completing && !input.report && !input.closeAdmission && input.actorIdentityId === task.creatorIdentityId;
    const parent = retaining ? this.conversations.get(child.thread.parentConversationId)! : this.assertTaskAuthority(child.thread.parentConversationId, input.actorIdentityId, task.agentIdentityId, task);
    const existingReport = task.reportMessageId ? parent.messages.find(m => m.id === task.reportMessageId) : undefined;
    const saved = task.resultMessageId ? child.messages.find(m => m.id === task.resultMessageId) : undefined;
    if (input.resultMessage && (input.resultMessage.conversationId !== threadId || input.resultMessage.participantId !== task.agentIdentityId || input.resultMessage.to.length)) throw new ThreadTaskUnavailableError();
    if (completing && saved) {
      if ((input.resultMessage && input.resultMessage.body !== saved.body) || (input.resultMessageId && !input.resultMessage && input.resultMessageId !== saved.id)
        || input.state !== task.state) throw new ThreadTaskConflictError("Result message changed");
      if (existingReport || !input.report) return { task: structuredClone(task), report: existingReport && copyMessage(existingReport), changed: false };
    }
    if (input.resultMessageId && !saved && !input.resultMessage) throw new ThreadTaskUnavailableError();
    if (task.resultMessageId && (!saved || (!completing && !input.closeAdmission))) throw new ThreadTaskUnavailableError();
    if (task.closedAt) { if (input.closeAdmission) return { task: structuredClone(task), changed: false }; throw new ThreadTaskUnavailableError(); }
    if (!input.expectedStates.includes(task.state)) throw new ThreadTaskConflictError("Task state changed");
    if (input.closeAdmission && (this.identities.get(input.actorIdentityId)?.type !== "human" || !taskTerminal(task)
      || !Number.isFinite(Date.parse(input.closeAdmission.expiresAt)) || Date.parse(input.closeAdmission.expiresAt) <= Date.now())) throw new ThreadTaskUnavailableError();
    if (input.report && (!completing || input.report.conversationId !== parent.id || input.report.participantId !== task.agentIdentityId || input.report.to.length)) throw new ThreadTaskUnavailableError();
    const next = { ...task, ...(input.state ? { state: input.state } : {}), ...(input.closeAdmission ? { closedAt: new Date().toISOString() } : {}) };
    if (input.resultMessage && !saved) {
      if (child.messages.some(message => message.id === input.resultMessage!.id)) throw new ThreadTaskConflictError();
      const result = { ...input.resultMessage, sequence: (child.messages.at(-1)?.sequence ?? 0) + 1 };
      child.messages.push(copyMessage(result)); next.resultMessageId = result.id;
    }
    let report: ConversationMessage | undefined;
    if (input.report) {
      report = { ...input.report, sequence: (parent.messages.at(-1)?.sequence ?? 0) + 1 }; parent.messages.push(copyMessage(report)); next.reportMessageId = report.id;
    }
    child.thread.task = next;
    return { task: structuredClone(next), report, changed: true };
  }

  async listThreadSummaries(parentConversationId: string): Promise<ConversationThread[]> {
    const parent = this.conversations.get(parentConversationId);
    if (!parent) return [];
    return [...this.conversations.values()]
      .filter(conversation => conversation.thread?.parentConversationId === parentConversationId)
      .map(({ messages, ...metadata }) => ({
        ...structuredClone(metadata),
        folderId: metadata.folderId ?? null,
        participants: parent.participants.map(participant => ({ ...participant })),
        rosterRevision: parent.rosterRevision,
        thread: structuredClone(metadata.thread!),
        replyCount: messages.length,
      }));
  }

  async listWorkspaceConversations(workspaceId: string): Promise<ConversationMetadata[]> {
    return Promise.all([...this.conversations.values()].filter(c => c.workspaceId === workspaceId)
      .map(async c => (await this.getConversationMetadata(c.id))!));
  }

  async getConversation(conversationId: string): Promise<Conversation | undefined> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return undefined;
    const copy = copyConversation(conversation);
    if (copy.thread) {
      const parent = await this.getConversationMetadata(copy.thread.parentConversationId);
      if (!parent) throw new Error("Thread parent is unavailable");
      copy.participants = parent.participants;
      copy.rosterRevision = parent.rosterRevision;
      delete copy.deletionPending;
      if (parent.deletionPending) copy.deletionPending = true;
    }
    return copy;
  }

  async listMessages(
    conversationId: string,
    options: MessageListOptions = {},
  ): Promise<ConversationMessage[] | undefined> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return undefined;
    let messages = conversation.messages.filter((message) =>
      (options.afterSequence === undefined || message.sequence > options.afterSequence)
      && (options.beforeSequence === undefined || message.sequence < options.beforeSequence));
    if (options.limit !== undefined) {
      messages = options.beforeSequence === undefined
        ? messages.slice(0, options.limit)
        : messages.slice(-options.limit);
    }
    return messages.map(copyMessage);
  }

  async getConversationMetadata(conversationId: string): Promise<ConversationMetadata | undefined> {
    const conversation = await this.getConversation(conversationId);
    if (!conversation) return undefined;
    return {
      id: conversation.id,
      workspaceId: conversation.workspaceId,
      name: conversation.name,
      folderId: conversation.folderId ?? null,
      createdAt: conversation.createdAt,
      rosterRevision: conversation.rosterRevision,
      ...(conversation.deletionPending ? { deletionPending: true } : {}),
      ...(conversation.agentTaskPolicy ? { agentTaskPolicy: conversation.agentTaskPolicy } : {}),
      ...(conversation.thread ? { thread: structuredClone(conversation.thread) } : {}),
      participants: conversation.participants.map((participant) => ({ ...participant })),
    };
  }

  async getConversationLifecycle(conversationId: string): Promise<ConversationLifecycle | undefined> {
    const parentId = this.conversations.get(conversationId)?.thread?.parentConversationId;
    if (parentId) return this.getConversationLifecycle(parentId);
    const lifecycle = this.lifecycles.get(conversationId);
    return lifecycle ? { ...lifecycle } : undefined;
  }

  async putConversationLifecycle(lifecycle: ConversationLifecycle): Promise<ConversationLifecycle> {
    assertConversationLifecycle(lifecycle);
    const conversation = this.conversations.get(lifecycle.conversationId);
    if (!conversation) throw new Error(`Conversation not found: ${lifecycle.conversationId}`);
    if (conversation.workspaceId !== lifecycle.workspaceId) {
      throw new Error(`Conversation Workspace does not match: ${lifecycle.conversationId}`);
    }
    this.lifecycles.set(lifecycle.conversationId, { ...lifecycle });
    return { ...lifecycle };
  }

  async updateConversationName(conversationId: string, name: string): Promise<ConversationMetadata | undefined> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return undefined;
    conversation.name = name;
    return await this.getConversationMetadata(conversationId);
  }

  async replaceConversationParticipants(
    conversationId: string,
    participants: Participant[],
    expectedRosterRevision: number,
    _updatedAt: string,
  ): Promise<ConversationRosterUpdateResult | undefined> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation || conversation.rosterRevision !== expectedRosterRevision) return undefined;
    const nextIds = new Set(participants.map(({ id }) => id));
    const removedParticipantIds = conversation.participants
      .filter(({ id }) => !nextIds.has(id))
      .map(({ id }) => id);
    conversation.participants = participants.map((participant) => ({ ...participant }));
    conversation.rosterRevision += 1;
    const scopes = [...this.conversations.values()].filter((candidate) =>
      candidate.id === conversationId || candidate.thread?.parentConversationId === conversationId);
    for (const scope of scopes) {
      const headSequence = scope.messages.at(-1)?.sequence ?? 0;
      for (const participantId of removedParticipantIds) {
        const key = `${scope.id}:${participantId}`;
        this.cursors.set(key, Math.max(this.cursors.get(key) ?? 0, headSequence));
      }
    }
    return {
      conversation: (await this.getConversationMetadata(conversationId))!,
      removedParticipantIds,
    };
  }

  async stageAttachment(attachment: ConversationAttachmentRecord): Promise<void> {
    if (attachment.status !== "staged" || attachment.messageId !== undefined || attachment.position !== undefined) {
      throw new Error("New attachments must be staged without a message association");
    }
    if (this.attachments.has(attachment.id)) throw new Error(`Attachment id already exists: ${attachment.id}`);
    if (!this.conversations.has(attachment.conversationId)) throw new Error(`Conversation not found: ${attachment.conversationId}`);
    this.attachments.set(attachment.id, { ...attachment });
  }

  async hasAttachment(attachmentId: string): Promise<boolean> {
    return this.attachments.has(attachmentId);
  }

  async getAttachment(conversationId: string, attachmentId: string): Promise<ConversationAttachmentRecord | undefined> {
    const attachment = this.attachments.get(attachmentId);
    return attachment?.conversationId === conversationId ? { ...attachment } : undefined;
  }

  async claimStagedAttachmentsForCleanup(cutoff: string, limit: number): Promise<ConversationAttachmentRecord[]> {
    const eligible = [...this.attachments.values()]
      .filter((attachment) => attachment.status === "deleting"
        || (attachment.status === "staged" && attachment.createdAt < cutoff))
      .slice(0, limit);
    for (const attachment of eligible) {
      attachment.status = "deleting";
    }
    return eligible.map((attachment) => ({ ...attachment }));
  }

  async completeAttachmentDeletion(attachmentIds: string[]): Promise<void> {
    for (const attachmentId of attachmentIds) {
      if (this.attachments.get(attachmentId)?.status === "deleting") this.attachments.delete(attachmentId);
    }
  }

  async appendMessage(message: NewConversationMessage, attachmentIds: string[] = []): Promise<ConversationMessage> {
    const conversation = this.conversations.get(message.conversationId);
    if (!conversation) throw new Error(`Conversation not found: ${message.conversationId}`);
    if (conversation.thread?.task?.closedAt) throw new ConversationThreadUnavailableError("Focused task thread is closed");
    if ([...this.conversations.values()].some(row => row.messages.some(existing => existing.id === message.id))) {
      throw new ConversationMessageIdConflictError("Message ID is already in use");
    }
    const records = attachmentIds.map((attachmentId) => this.attachments.get(attachmentId));
    if (records.some((attachment) => !attachment
      || attachment.conversationId !== message.conversationId
      || attachment.uploaderIdentityId !== message.participantId
      || attachment.status !== "staged")) {
      throw new ConversationAttachmentUnavailableError("One or more attachments are unavailable");
    }
    const sequence = conversation.messages.length + 1;
    const stored: ConversationMessage = {
      ...message,
      sequence,
      to: [...message.to],
      ...(records.length ? { attachments: records.map((attachment) => messageAttachment(attachment!)) } : { attachments: [] }),
    };
    records.forEach((attachment, position) => {
      attachment!.status = "attached";
      attachment!.messageId = message.id;
      attachment!.position = position;
    });
    conversation.messages.push(stored);
    return copyMessage(stored);
  }

  async commitAgentMessage(message: NewConversationMessage, idempotencyKey: string, requestFingerprint: string, workspaceId: string): Promise<MessageCommitResult> {
    return this.commitMessageScoped(message, idempotencyKey, requestFingerprint, [], undefined, workspaceId);
  }

  async commitMessage(message: NewConversationMessage, idempotencyKey: string, requestFingerprint: string,
    attachmentIds: string[] = []): Promise<MessageCommitResult> {
    return this.commitMessageScoped(message, idempotencyKey, requestFingerprint, attachmentIds);
  }

  async commitThreadReport(message: NewConversationMessage, idempotencyKey: string, requestFingerprint: string,
    context: ThreadReportCommitContext): Promise<MessageCommitResult> {
    return this.commitMessageScoped(message, idempotencyKey, requestFingerprint, [], context);
  }

  private async commitMessageScoped(
    message: NewConversationMessage,
    idempotencyKey: string,
    requestFingerprint: string,
    attachmentIds: string[],
    threadReport?: ThreadReportCommitContext,
    nativeWorkspaceId?: string,
  ): Promise<MessageCommitResult> {
    const requestKey = JSON.stringify([message.conversationId, message.participantId, idempotencyKey]);
    const pending = this.pendingMessages.get(requestKey);
    if (pending) {
      await pending;
      if (nativeWorkspaceId !== undefined) this.assertAgentMessage(message, nativeWorkspaceId);
      if (threadReport) this.assertThreadReport(message, threadReport);
      return this.resolveMessageRequest(requestKey, requestFingerprint);
    }
    const commit = this.commitMessageOnce(requestKey, message, requestFingerprint, attachmentIds, threadReport, nativeWorkspaceId);
    this.pendingMessages.set(requestKey, commit);
    try {
      return await commit;
    } finally {
      this.pendingMessages.delete(requestKey);
    }
  }

  private resolveMessageRequest(
    requestKey: string,
    requestFingerprint: string,
  ): MessageCommitResult {
    const existing = this.messageRequests.get(requestKey);
    if (!existing) throw new Error("Idempotency record is missing its message");
    return {
      message: copyMessage(this.conversations.get(existing.message.conversationId)?.messages.find(message => message.id === existing.message.id) ?? existing.message),
      outcome: existing.requestFingerprint === requestFingerprint ? "replayed" : "conflict",
    };
  }

  private assertAgentMessage(message: NewConversationMessage, workspaceId: string): void {
    const target = this.nativeConversation(workspaceId, message.participantId, message.conversationId);
    const parent = target?.thread ? this.conversations.get(target.thread.parentConversationId) : target;
    if (!target || !this.workspaceMembers.get(`${workspaceId}:${message.participantId}`)?.manageChannels
      || this.lifecycles.get(parent!.id)?.state === "settled" || target.thread?.task?.closedAt
      || (target.thread?.task && ["pending", "starting", "running"].includes(target.thread.task.state))
      || message.to.some(id => id !== "@conversation" && (!parent!.participants.some(p => p.id === id && p.status !== "disabled")
        || this.identities.get(id)?.status !== "active" || this.workspaceMembers.get(`${workspaceId}:${id}`)?.status !== "active")))
      throw new ConversationThreadUnavailableError("Agent write permission changed");
  }

  private assertThreadReport(message: NewConversationMessage, report: ThreadReportCommitContext): void {
    const child = this.conversations.get(report.threadId);
    const parent = this.conversations.get(message.conversationId);
    const actor = this.identities.get(message.participantId);
    const member = parent && this.workspaceMembers.get(`${parent.workspaceId}:${message.participantId}`);
    if (!child?.thread || child.deletionPending || !parent || parent.deletionPending || parent.thread || child.thread.parentConversationId !== parent.id
      || child.workspaceId !== parent.workspaceId || this.workspaces.get(parent.workspaceId)?.status !== "active"
      || actor?.status !== "active" || member?.status !== "active"
      || !(actor.type === "agent" && member.manageChannels || actor.type === "human" && parent.participants.some(p => p.id === actor.id && p.status !== "disabled"))
      || this.lifecycles.get(parent.id)?.state === "settled"
      || !Number.isFinite(Date.parse(report.expiresAt)) || Date.parse(report.expiresAt) <= Date.now()
      || (report.sourceMessageId !== undefined && !child.messages.some(m => m.id === report.sourceMessageId))
      || message.to.some(id => id !== "@conversation" && (!parent.participants.some(p => p.id === id && p.status !== "disabled")
        || this.identities.get(id)?.status !== "active" || this.workspaceMembers.get(`${parent.workspaceId}:${id}`)?.status !== "active"))) {
      throw new ConversationThreadUnavailableError("Thread report target changed or is unavailable");
    }
  }

  private async commitMessageOnce(
    requestKey: string,
    message: NewConversationMessage,
    requestFingerprint: string,
    attachmentIds: string[],
    threadReport?: ThreadReportCommitContext,
    nativeWorkspaceId?: string,
  ): Promise<MessageCommitResult> {
    if (nativeWorkspaceId !== undefined) this.assertAgentMessage(message, nativeWorkspaceId);
    if (threadReport) this.assertThreadReport(message, threadReport);
    if (this.messageRequests.has(requestKey)) {
      return this.resolveMessageRequest(requestKey, requestFingerprint);
    }
    const stored = await this.appendMessage(message, attachmentIds);
    this.messageRequests.set(requestKey, { requestFingerprint, message: stored });
    return { message: stored, outcome: "created" };
  }

  async commitResponse(
    message: NewResponseMessage,
    triggerSequence: number,
  ): Promise<ResponseResult> {
    const deliveryKey = `${message.conversationId}:${message.participantId}:${message.replyTo}`;
    const pending = this.pendingResponses.get(deliveryKey);
    if (pending) {
      const result = await pending;
      return { message: { ...result.message, to: [...result.message.to] }, created: false };
    }
    const commit = this.commitResponseOnce(deliveryKey, message, triggerSequence);
    this.pendingResponses.set(deliveryKey, commit);
    try {
      return await commit;
    } finally {
      this.pendingResponses.delete(deliveryKey);
    }
  }

  private async commitResponseOnce(
    deliveryKey: string,
    message: NewResponseMessage,
    triggerSequence: number,
  ): Promise<ResponseResult> {
    const existing = this.responses.get(deliveryKey);
    if (existing) return { message: { ...existing, to: [...existing.to] }, created: false };
    const cursorKey = `${message.conversationId}:${message.participantId}`;
    // The base in-memory append is synchronous up to publication: do not yield
    // between this authoritative floor check and appending the response.
    if (this.conversations.get(message.conversationId)?.thread
      && (this.cursors.get(cursorKey) ?? 0) >= triggerSequence) {
      throw new ConversationResponseRetiredError("Thread request was retired");
    }
    const stored = await this.appendMessage(message);
    this.responses.set(deliveryKey, stored);
    this.cursors.set(cursorKey, Math.max(this.cursors.get(cursorKey) ?? 0, triggerSequence));
    return { message: stored, created: true };
  }

  async getCursor(conversationId: string, participantId: string): Promise<number> {
    return this.cursors.get(`${conversationId}:${participantId}`) ?? 0;
  }

  async setCursor(conversationId: string, participantId: string, sequence: number): Promise<void> {
    this.cursors.set(`${conversationId}:${participantId}`, sequence);
  }
}
