import { agentCollaborationInput, type AgentCollaborationReceipt } from "./agent-collaboration.ts";
import { agentConversationLink, readAgentContext, AgentContextInputError, AgentContextUnavailableError, type AgentContextInput } from "./agent-context.ts";
import { createHash } from "node:crypto";
import { activityBoundary, type ActivityView } from "./inbox.ts";
import { MESSAGE_SEARCH_LIMITS, normalizeSearchFilters, normalizeSearchTerms, projectSearchHit, searchCursor, searchCursorBoundary, searchFingerprint, type MessageSearchPage, type MessageSearchBoundary } from "./search.ts";
import {
  InMemoryAttachmentContentStore,
  type AttachmentContentStore,
} from "./attachment-storage.ts";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  validateImageBytes,
} from "./image-validation.ts";
import { createResourceId, isResourceId } from "./ids.ts";
import { performDeliveryOperation } from "./delivery-service.ts";
import type { DeliveryResult } from "./steering-storage.ts";
import { isReservedMentionHandle, mentionHandles } from "./mentions.ts";
import {
  ConversationMessageIdConflictError,
  ConversationAttachmentUnavailableError,
  ConversationFolderConflictError,
  ConversationThreadUnavailableError,
  threadCreationAttribution,
  ConversationResponseRetiredError,
  InMemoryConversationStorage,
  type ConversationAttachmentRecord,
  type ConversationStorage,
  type MessageCommitResult,
  type MessageListOptions,
  type NewConversationMessage,
  type WorkspaceMemberUpdateResult,
} from "./storage.ts";
import { normalizeConversationFolderName } from "./types.ts";
import { taskTitle, threadResultBody, threadResultPreview, ThreadTaskUnavailableError, ThreadTaskConflictError,
  type CreateFocusedTaskInput, type FocusedTaskTransition, type FocusedThreadTask } from "./thread-tasks.ts";
import type {
  AssignConversationFolderInput,
  CreateConversationFolderInput,
  UpdateConversationFolderInput,
  ConversationFolder,
  Conversation,
  ConversationEvent,
  ConversationLifecycle,
  ConversationMessage,
  EffectiveConversationLifecycle,
  MessageAttachment,
  AddWorkspaceMemberInput,
  ConversationMetadata,
  ConversationThread,
  CreateThreadInput,
  ReportThreadInput,
  ThreadReportResult,
  CreateConversationInput,
  CreateIdentityInput,
  CreateMessageInput,
  CreateResponseInput,
  CreateWorkspaceInput,
  Identity,
  Participant,
  ResponseResult,
  Workspace,
  WorkspaceMember,
  UpdateConversationInput,
  UpdateConversationLifecycleInput,
  UpdateConversationParticipantsInput,
  UpdateIdentityInput,
  UpdateWorkspaceInput,
  UpdateWorkspaceMemberInput,
} from "./types.ts";

export class ConversationNotFoundError extends Error {}
export class ConversationGoneError extends Error {}
export class ConversationValidationError extends Error {}
export class ConversationConflictError extends Error {}
export class ConversationPayloadTooLargeError extends ConversationValidationError {}
export class ConversationAttachmentStorageError extends Error {}

type EventListener = (event: ConversationEvent) => void;

const LEGACY_WORKSPACE_ID = "legacy-default-workspace";

function threadContext(parent: Conversation, rootMessageId: string): ConversationMessage[] {
  const root = parent.messages.find(message => message.id === rootMessageId && message.delivery?.state !== "canceled" && message.delivery?.kind !== "steering");
  if (!root) throw new ConversationValidationError("Root message is not in this Conversation");
  // Capture the public parent at first creation, reserving the root even
  // when it is older than the recent window or larger than the background budget.
  const context: ConversationMessage[] = [structuredClone(root)];
  let characters = root.body.length;
  for (const message of [...parent.messages].reverse()) {
    if (message.id === root.id || message.delivery?.state === "canceled" || message.delivery?.kind === "steering") continue;
    if (context.length >= 20 || characters + message.body.length > 16_000) break;
    context.push(structuredClone(message));
    characters += message.body.length;
  }
  return context.sort((left, right) => left.sequence - right.sequence);
}

function folderMutationName(input: CreateConversationFolderInput): string {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
    throw new ConversationValidationError("actorIdentityId is required");
  }
  try {
    return normalizeConversationFolderName(input.name);
  } catch (error) {
    throw new ConversationValidationError(error instanceof Error ? error.message : "Invalid folder name");
  }
}

function assertUnreservedMentionHandle(handle: string): void {
  if (isReservedMentionHandle(handle)) {
    throw new ConversationValidationError(`@${handle.toLowerCase()} is reserved for broadcast mentions; choose a different mention handle`);
  }
}

function validateParticipant(participant: Participant): Participant {
  if (!participant || typeof participant !== "object") {
    throw new ConversationValidationError("participants must contain objects");
  }
  if (typeof participant.id !== "string" || !participant.id.trim() || participant.id.length > 200) {
    throw new ConversationValidationError("participant id must be a non-empty string up to 200 characters");
  }
  if (!["human", "agent", "service"].includes(participant.type)) {
    throw new ConversationValidationError("participant type must be human, agent, or service");
  }
  if (participant.displayName !== undefined && typeof participant.displayName !== "string") {
    throw new ConversationValidationError("participant displayName must be a string");
  }
  if (participant.role !== undefined && typeof participant.role !== "string") {
    throw new ConversationValidationError("participant role must be a string");
  }
  if (participant.profile !== undefined && typeof participant.profile !== "string") {
    throw new ConversationValidationError("participant profile must be a string");
  }
  const displayName = participant.displayName?.trim() || undefined;
  const role = participant.role?.trim() || undefined;
  const profile = participant.profile?.trim() || undefined;
  if (displayName && displayName.length > 200) {
    throw new ConversationValidationError("participant displayName must be at most 200 characters");
  }
  if (role && role.length > 100) {
    throw new ConversationValidationError("participant role must be at most 100 characters");
  }
  if (profile && profile.length > 1_000) {
    throw new ConversationValidationError("participant profile must be at most 1000 characters");
  }
  return {
    id: participant.id.trim(),
    type: participant.type,
    displayName,
    role,
    profile,
    status: participant.status ?? "active",
  };
}

function validateIdempotencyKey(idempotencyKey: string | undefined): string | undefined {
  if (idempotencyKey === undefined) return undefined;
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
    throw new ConversationValidationError("idempotency key must be a non-empty string");
  }
  if (Buffer.byteLength(idempotencyKey, "utf8") > 255) {
    throw new ConversationValidationError("idempotency key exceeds 255 UTF-8 bytes");
  }
  return idempotencyKey;
}

function requestFingerprint(input: {
  id?: string;
  authoredInvocationId?: string;
  authoredSkill?: ConversationMessage["authoredSkill"];
  participantId: string;
  body: string;
  to: string[];
  replyTo?: string;
  attachmentIds: string[];
}): string {
  // Preserve the pre-attachment fingerprint format for existing text-only retries.
  const canonicalPayload = JSON.stringify({
    ...(input.id !== undefined ? { id: input.id } : {}),
    ...(input.authoredInvocationId !== undefined ? { authoredInvocationId: input.authoredInvocationId } : {}),
    ...(input.authoredSkill !== undefined ? { authoredSkill: { name: input.authoredSkill.name, documentId: input.authoredSkill.documentId, source: input.authoredSkill.source, revision: input.authoredSkill.revision } } : {}),
    participantId: input.participantId,
    body: input.body,
    to: [...input.to].sort(),
    replyTo: input.replyTo ?? null,
    ...(input.attachmentIds.length ? { attachmentIds: input.attachmentIds } : {}),
  });
  return createHash("sha256").update(canonicalPayload).digest("hex");
}

function attachmentFilename(filename: string): string {
  const leaf = filename.trim().split(/[\\/]/).at(-1) ?? "";
  const normalized = leaf.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
  return normalized || "image";
}

function publicAttachment(attachment: ConversationAttachmentRecord): MessageAttachment {
  return {
    id: attachment.id,
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    size: attachment.size,
    altText: attachment.filename,
    contentUrl: `/conversations/${attachment.conversationId}/attachments/${attachment.id}/content`,
  };
}

function validateAttachmentIds(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new ConversationValidationError(`attachmentIds must contain at most ${MAX_ATTACHMENTS_PER_MESSAGE} ids`);
  }
  const ids: string[] = [];
  for (const id of value) {
    if (!isResourceId(id, "attachment")) throw new ConversationValidationError("attachmentIds contains an invalid id");
    if (ids.includes(id)) throw new ConversationValidationError("attachmentIds must be unique");
    ids.push(id);
  }
  return ids;
}

export function resolveMessageTargets(conversation: Pick<Conversation, "participants">, input: CreateMessageInput): string[] {
  if (input.to !== undefined && !Array.isArray(input.to)) {
    throw new ConversationValidationError("to must be an array of participant ids");
  }
  const resolveTarget = (target: string): string => {
    const normalized = target.toLowerCase();
    if (normalized === "@conversation" || normalized === "conversation") return "@conversation";
    const lookup = normalized === "@channel" ? "channel" : normalized;
    const participant = conversation.participants.find(
      (candidate) => candidate.id === target || candidate.handle?.toLowerCase() === lookup
        || (lookup === "channel" && candidate.id.toLowerCase() === lookup),
    );
    // Grandfather existing channel handles as direct mentions, including disabled
    // members. Only an unclaimed name becomes broadcast; never silently widen it.
    if (!participant && (normalized === "channel" || normalized === "@channel")) {
      return "@conversation";
    }
    if (!participant) throw new ConversationValidationError(`Target participant is not in conversation: ${target}`);
    if (participant.status === "disabled") {
      throw new ConversationValidationError(`Target participant is disabled: ${target}`);
    }
    return participant.id;
  };
  // Structured recipients are authoritative, including an empty list.
  // Otherwise intentional mentions route both human messages and agent handoffs;
  // neither changes a human's browser-local sticky recipient selection.
  const mentioned = input.to === undefined ? mentionHandles(input.body).map(resolveTarget) : [];
  const structured = (input.to ?? []).map((target) => {
    if (typeof target !== "string" || !target.trim()) {
      throw new ConversationValidationError("to must contain non-empty participant ids");
    }
    return resolveTarget(target.trim());
  });
  return [...new Set([...structured, ...mentioned])];
}

export class ConversationService {
  /** Only the authenticated agent host selects this identity; model input never does. */
  async readAgentContext(workspaceId: string, agentIdentityId: string, input: AgentContextInput, options: { signal?: AbortSignal } = {}) {
    try { return await readAgentContext(this.storage, workspaceId, agentIdentityId, input, options); }
    catch (error) {
      if (error instanceof AgentContextInputError) throw new ConversationValidationError(error.message);
      if (error instanceof AgentContextUnavailableError) throw new ConversationConflictError(error.message);
      throw error;
    }
  }

  /** Final cross-boundary content-release authority; IDs are derived by the trusted host. */
  async authorizeAgentContext(workspaceId: string, agentIdentityId: string, conversationIds: string[], options: { signal?: AbortSignal } = {}): Promise<void> {
    const id = /^[A-Za-z0-9_-]{1,200}$/;
    if (typeof workspaceId !== "string" || !id.test(workspaceId) || typeof agentIdentityId !== "string" || !id.test(agentIdentityId)
      || !Array.isArray(conversationIds) || conversationIds.length > 41 || conversationIds.some(value => typeof value !== "string" || !id.test(value))
      || new Set(conversationIds).size !== conversationIds.length) throw new ConversationValidationError("Invalid native context authorization");
    options.signal?.throwIfAborted();
    const admitted = await this.storage.admitAgentContext({ workspaceId, agentIdentityId, conversationIds, messages: [] });
    options.signal?.throwIfAborted();
    if (!admitted) throw new ConversationNotFoundError("Native context unavailable");
  }

  private readonly listeners = new Map<string, Set<EventListener>>();
  private readonly inboxListeners = new Map<string, Set<() => void>>();

  private async assertInboxHuman(identityId: string): Promise<void> {
    const identity = await this.storage.getIdentity(identityId);
    if (identity?.type !== "human" || identity.status !== "active") throw new ConversationValidationError("An active human identity is required");
  }

  async listInbox(identityId: string) {
    await this.assertInboxHuman(identityId);
    return this.storage.listInbox(identityId);
  }

  async listActivity(identityId: string, before?: string, workspaceId?: string, view?: string) {
    await this.assertInboxHuman(identityId);
    try {
      if (before !== undefined && before.length > 512) throw new Error("Cursor too long");
      activityBoundary(before);
    } catch { throw new ConversationValidationError("Invalid Activity cursor"); }
    if (view !== undefined && view !== "all" && view !== "mentions" && view !== "threads" && view !== "unread") {
      throw new ConversationValidationError("Invalid Activity view");
    }
    return this.storage.listActivity(identityId, before, workspaceId, view as ActivityView | undefined);
  }

  /** Read-only product search for an active human Workspace member. Never changes lifecycle, read state or delivery. */
  async searchMessages(identityId: string, workspaceId: string, input: {
    query?: unknown; conversationId?: string; participantId?: unknown; since?: unknown; until?: unknown; sort?: unknown; cursor?: string;
  }): Promise<MessageSearchPage> {
    await this.assertInboxHuman(identityId);
    let terms: string[];
    let filters: ReturnType<typeof normalizeSearchFilters>;
    try { terms = normalizeSearchTerms(input.query); filters = normalizeSearchFilters(input); }
    catch (error) { throw new ConversationValidationError(error instanceof Error ? error.message : "Invalid search query"); }
    if ((await this.storage.getWorkspaceMember(workspaceId, identityId))?.status !== "active") {
      throw new ConversationNotFoundError(`Workspace not found: ${workspaceId}`);
    }
    const { conversationId } = input;
    if (conversationId !== undefined) {
      const scope = await this.storage.getConversationMetadata(conversationId);
      if (!scope || scope.workspaceId !== workspaceId) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
      if (scope.thread) throw new ConversationValidationError("Search scope must be a top-level Conversation");
    }
    const scope = { ...(conversationId === undefined ? {} : { conversationId }), ...filters };
    const fingerprint = searchFingerprint(workspaceId, scope, terms);
    let before: MessageSearchBoundary | undefined;
    try { before = searchCursorBoundary(input.cursor, fingerprint, filters.sort); }
    catch { throw new ConversationValidationError("Invalid search cursor"); }
    const size = MESSAGE_SEARCH_LIMITS.pageSize;
    const hits = await this.storage.searchMessages({ workspaceId, ...scope, terms,
      ...(before ? { before } : {}), limit: size + 1 });
    const now = Date.now();
    const items = hits.slice(0, size).map(hit => projectSearchHit(hit, terms, now));
    return { items, ...(hits.length > size ? { nextCursor: searchCursor(fingerprint, items.at(-1)!, filters.sort) } : {}) };
  }

  /** Trusted admission is a repeatable guard: queue-entry checks are provisional; the final pre-write check admits the effect. */
  async acknowledgeRead(conversationId: string, identityId: string, sequence: number, admit?: () => Promise<void>): Promise<number> {
    await this.assertInboxHuman(identityId);
    const conversation = await this.getConversationMetadata(conversationId);
    const member = await this.storage.getWorkspaceMember(conversation.workspaceId, identityId);
    if (member?.status !== "active" || !conversation.participants.some(p => p.id === identityId && p.status !== "disabled")) {
      throw new ConversationNotFoundError("Conversation not found");
    }
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new ConversationValidationError("Invalid read sequence");
    if (sequence > 0 && (await this.storage.listMessages(conversationId, { afterSequence: sequence - 1, limit: 1 }))?.[0]?.sequence !== sequence) {
      throw new ConversationValidationError("Read sequence must identify a persisted message");
    }
    await admit?.();
    const readSequence = await this.storage.acknowledgeRead(conversationId, identityId, sequence);
    for (const listener of this.inboxListeners.get(identityId) ?? []) listener();
    return readSequence;
  }

  async subscribeInbox(identityId: string, listener: () => void): Promise<() => void> {
    await this.assertInboxHuman(identityId);
    const listeners = this.inboxListeners.get(identityId) ?? new Set();
    listeners.add(listener);
    this.inboxListeners.set(identityId, listeners);
    return () => { listeners.delete(listener); if (!listeners.size) this.inboxListeners.delete(identityId); };
  }

  private async invalidateInbox(conversationId: string): Promise<void> {
    if (!this.inboxListeners.size) return;
    const conversation = await this.getConversationMetadata(conversationId);
    for (const [identityId, listeners] of this.inboxListeners) {
      if (!conversation.participants.some(p => p.id === identityId && p.status !== "disabled")) continue;
      const [identity, member] = await Promise.all([this.storage.getIdentity(identityId), this.storage.getWorkspaceMember(conversation.workspaceId, identityId)]);
      if (identity?.status === "active" && member?.status === "active") for (const listener of listeners) listener();
    }
  }
  private readonly conversationOperations = new Map<string, Promise<unknown>>();
  private readonly messageAdmissions = new Map<string, Promise<unknown>>();

  /** Private in-process gate shared by message commits and a managed lifecycle Stop. */
  async withConversationMessageAdmission<T>(conversationId: string, operation: () => Promise<T>): Promise<T> {
    conversationId = (await this.storage.getConversationMetadata(conversationId))?.thread?.parentConversationId ?? conversationId;
    const prior = this.messageAdmissions.get(conversationId) ?? Promise.resolve();
    const current = prior.catch(() => undefined).then(operation);
    this.messageAdmissions.set(conversationId, current);
    try {
      return await current;
    } finally {
      if (this.messageAdmissions.get(conversationId) === current) this.messageAdmissions.delete(conversationId);
    }
  }

  private async serializeConversation<T>(conversationId: string, operation: () => Promise<T>): Promise<T> {
    conversationId = (await this.storage.getConversationMetadata(conversationId))?.thread?.parentConversationId ?? conversationId;
    const prior = this.conversationOperations.get(conversationId) ?? Promise.resolve();
    const current = prior.catch(() => undefined).then(operation);
    this.conversationOperations.set(conversationId, current);
    try {
      return await current;
    } finally {
      if (this.conversationOperations.get(conversationId) === current) {
        this.conversationOperations.delete(conversationId);
      }
    }
  }

  private readonly attachmentContentStore?: AttachmentContentStore;

  constructor(
    readonly storage: ConversationStorage = new InMemoryConversationStorage(),
    attachmentContentStore?: AttachmentContentStore,
    private readonly options: { beforeConversationDeletion?(conversationIds: string[]): Promise<void> } = {},
  ) {
    // Persistent metadata must never silently use ephemeral bytes.
    this.attachmentContentStore = attachmentContentStore
      ?? (storage instanceof InMemoryConversationStorage ? new InMemoryAttachmentContentStore() : undefined);
  }

  /** Trusted admission is a repeatable guard: queue-entry checks are provisional; the final pre-write check admits the effect. */
  async uploadAttachment(
    conversationId: string,
    participantId: string,
    filename: string,
    claimedMimeType: string,
    bytes: Uint8Array,
    admit?: () => Promise<void>,
  ): Promise<MessageAttachment> {
    return this.withConversationMessageAdmission(conversationId, () => this.serializeConversation(
      conversationId,
      async () => { await admit?.(); return this.uploadAttachmentOnce(conversationId, participantId, filename, claimedMimeType, bytes, admit); },
    ));
  }

  private async uploadAttachmentOnce(
    conversationId: string,
    participantId: string,
    filename: string,
    claimedMimeType: string,
    bytes: Uint8Array,
    admit?: () => Promise<void>,
  ): Promise<MessageAttachment> {
    if (!this.attachmentContentStore) throw new ConversationAttachmentStorageError("Image storage is not configured");
    const conversation = await this.storage.getConversation(conversationId);
    if (!conversation) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    await this.assertConversationMutable(conversationId);
    const participant = conversation.participants.find(({ id }) => id === participantId);
    if (!participant || participant.type !== "human" || participant.status === "disabled") {
      throw new ConversationValidationError("Only an active human Conversation participant can upload images");
    }
    await this.assertActiveWorkspaceIdentity(conversation, participantId);
    if (typeof filename !== "string" || !filename.trim() || filename.length > 512) {
      throw new ConversationValidationError("filename must be a non-empty string up to 512 characters");
    }
    const validation = validateImageBytes({ bytes, claimedMimeType });
    if (!validation.ok) {
      if (validation.reason === "too_large") throw new ConversationPayloadTooLargeError("Image is too large");
      if (validation.reason === "empty") throw new ConversationValidationError("Image is empty");
      if (validation.reason === "unsupported_type") throw new ConversationValidationError("Unsupported image type");
      throw new ConversationValidationError("Image content does not match its declared type");
    }

    const id = createResourceId("attachment");
    const attachment: ConversationAttachmentRecord = {
      id,
      conversationId,
      uploaderIdentityId: participantId,
      filename: attachmentFilename(filename),
      mimeType: validation.mimeType,
      size: validation.size,
      contentHash: createHash("sha256").update(bytes).digest("hex"),
      status: "staged",
      createdAt: new Date().toISOString(),
    };
    await admit?.();
    try {
      await this.attachmentContentStore.put(id, bytes);
    } catch {
      throw new ConversationAttachmentStorageError("Image content could not be stored");
    }
    try {
      await admit?.();
    } catch (error) {
      await this.attachmentContentStore.delete(id).catch(() => undefined);
      throw error;
    }
    try {
      await this.storage.stageAttachment(attachment);
    } catch {
      await this.attachmentContentStore.delete(id).catch(() => undefined);
      throw new ConversationAttachmentStorageError("Image metadata could not be stored");
    }
    return publicAttachment(attachment);
  }

  async readAttachmentContent(
    conversationId: string,
    attachmentId: string,
    actorIdentityId?: string,
  ): Promise<{ bytes: Uint8Array; mimeType: MessageAttachment["mimeType"] }> {
    if (!this.attachmentContentStore) throw new ConversationNotFoundError("Attachment content not found");
    const attachment = await this.storage.getAttachment(conversationId, attachmentId);
    if (!attachment || attachment.status === "deleting"
      || (attachment.status === "staged" && attachment.uploaderIdentityId !== actorIdentityId)) {
      throw new ConversationNotFoundError("Attachment not found");
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = await this.attachmentContentStore.get(attachmentId);
    } catch {
      throw new ConversationAttachmentStorageError("Image content is unavailable");
    }
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== attachment.contentHash) {
      throw new ConversationNotFoundError("Attachment content not found");
    }
    return { bytes, mimeType: attachment.mimeType };
  }

  async cleanupStagedAttachments(now = new Date(), limit = 100): Promise<{ scanned: number; deleted: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("cleanup limit must be a positive integer");
    if (!this.attachmentContentStore) return { scanned: 0, deleted: 0 };
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1_000).toISOString();
    const batchLimit = Math.min(limit, 500);
    let scanned = 0;
    let deletedCount = 0;
    for (let batch = 0; batch < 10; batch += 1) {
      const attachments = await this.storage.claimStagedAttachmentsForCleanup(cutoff, batchLimit);
      if (attachments.length === 0) break;
      const deleted: string[] = [];
      for (const attachment of attachments) {
        try {
          await this.attachmentContentStore.delete(attachment.id);
          deleted.push(attachment.id);
        } catch {
          // Retain the deleting row so the next cleanup pass can retry the file removal.
        }
      }
      await this.storage.completeAttachmentDeletion(deleted);
      scanned += attachments.length;
      deletedCount += deleted.length;
      if (deleted.length !== attachments.length || attachments.length < batchLimit) break;
    }
    await this.attachmentContentStore.cleanupOrphans?.(cutoff, (id) => this.storage.hasAttachment(id));
    return { scanned, deleted: deletedCount };
  }

  async createIdentity(input: CreateIdentityInput): Promise<Identity> {
    if (!input || !["human", "agent", "service"].includes(input.type)) {
      throw new ConversationValidationError("identity type must be human, agent, or service");
    }
    if (input.id !== undefined && !isResourceId(input.id, "identity")) {
      throw new ConversationValidationError("identity id must be a typed identity resource id");
    }
    if (input.id !== undefined && await this.storage.getIdentity(input.id)) {
      throw new ConversationConflictError(`Identity id already exists: ${input.id}`);
    }
    const displayName = input.displayName?.trim() || undefined;
    const publicProfile = input.publicProfile?.trim() || undefined;
    if (displayName && displayName.length > 200) {
      throw new ConversationValidationError("identity displayName must be at most 200 characters");
    }
    if (publicProfile && publicProfile.length > 1_000) {
      throw new ConversationValidationError("identity publicProfile must be at most 1000 characters");
    }
    const timestamp = new Date().toISOString();
    return await this.storage.createIdentity({
      id: input.id ?? createResourceId("identity"),
      type: input.type,
      displayName,
      publicProfile,
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  async updateIdentity(identityId: string, input: UpdateIdentityInput): Promise<Identity> {
    const identity = await this.getIdentity(identityId);
    if (!input || typeof input.workspaceId !== "string" || !input.workspaceId.trim()) {
      throw new ConversationValidationError("workspaceId is required");
    }
    if (typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
      throw new ConversationValidationError("actorIdentityId is required");
    }
    if (typeof input.displayName !== "string" || !input.displayName.trim() || input.displayName.trim().length > 200) {
      throw new ConversationValidationError("identity displayName must be a non-empty string up to 200 characters");
    }
    if (identity.type !== "agent" && identity.type !== "service") {
      throw new ConversationValidationError("Only agent and service names may be updated");
    }
    const target = await this.storage.getWorkspaceMember(input.workspaceId, identityId);
    if (!target) throw new ConversationNotFoundError(`Workspace member not found: ${identityId}`);
    await this.assertWorkspaceAdministrator(input.workspaceId, input.actorIdentityId);
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(identity.updatedAt) + 1)).toISOString();
    const result = await this.storage.updateIdentity({
      ...identity,
      displayName: input.displayName.trim(),
      updatedAt,
    });
    if (!result) throw new ConversationNotFoundError(`Identity not found: ${identityId}`);
    for (const roster of result.rosters) {
      const event: ConversationEvent = {
        id: createResourceId("event"),
        type: "roster.updated",
        conversationId: roster.conversationId,
        rosterRevision: roster.rosterRevision,
        createdAt: updatedAt,
      };
      for (const listener of this.listeners.get(roster.conversationId) ?? []) listener(event);
    }
    return result.identity;
  }

  /** Trusted account projection only; never exposed through the identity mutation HTTP endpoint. */
  async projectHumanDisplayName(identityId: string, displayName: string): Promise<void> {
    const identity = await this.storage.getIdentity(identityId);
    if (!identity || identity.type !== "human" || identity.status !== "active") throw new ConversationValidationError("Human account is unavailable");
    if (identity.displayName === displayName) return;
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(identity.updatedAt) + 1)).toISOString();
    const result = await this.storage.updateHumanDisplayName(identityId, displayName, updatedAt);
    if (!result) throw new ConversationValidationError("Human account is unavailable");
    for (const roster of result.rosters) for (const listener of this.listeners.get(roster.conversationId) ?? []) listener({
      id: createResourceId("event"), type: "roster.updated", conversationId: roster.conversationId,
      rosterRevision: roster.rosterRevision, createdAt: updatedAt,
    });
  }

  async getIdentity(identityId: string): Promise<Identity> {
    const identity = await this.storage.getIdentity(identityId);
    if (!identity) throw new ConversationNotFoundError(`Identity not found: ${identityId}`);
    return identity;
  }

  /** Trusted Team composition only; no generic Core HTTP role endpoint. */
  async changeTeamWorkspaceRole(input: import("./storage.ts").TeamWorkspaceRoleChange, beforeCommit?: () => Promise<void>): Promise<void> {
    if (!["member", "admin", "transfer"].includes(input.action) || !["member", "admin"].includes(input.expectedRole)
      || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) throw new ConversationValidationError("Invalid Team role change");
    if (!await this.storage.changeTeamWorkspaceRole(input, beforeCommit)) throw new ConversationConflictError("Workspace role or access changed; refresh before continuing");
  }

  async listIdentities(): Promise<Identity[]> {
    return await this.storage.listIdentities();
  }

  async createWorkspace(input: CreateWorkspaceInput): Promise<Workspace> {
    if (!input || typeof input.slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(input.slug)) {
      throw new ConversationValidationError("workspace slug must use lowercase letters, digits, and hyphens");
    }
    if (input.id !== undefined && !isResourceId(input.id, "workspace")) {
      throw new ConversationValidationError("workspace id must be a typed Workspace resource id");
    }
    if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 200) {
      throw new ConversationValidationError("workspace name must be a non-empty string up to 200 characters");
    }
    const existingWorkspaces = await this.storage.listWorkspaces();
    if (existingWorkspaces.some((workspace) => workspace.slug === input.slug)) {
      throw new ConversationConflictError(`Workspace slug already exists: ${input.slug}`);
    }
    if (input.id !== undefined && existingWorkspaces.some((workspace) => workspace.id === input.id)) {
      throw new ConversationConflictError(`Workspace id already exists: ${input.id}`);
    }
    const description = input.description?.trim() || undefined;
    if (description && description.length > 1_000) {
      throw new ConversationValidationError("workspace description must be at most 1000 characters");
    }
    const timestamp = new Date().toISOString();
    return await this.storage.createWorkspace({
      id: input.id ?? createResourceId("workspace"),
      slug: input.slug,
      name: input.name.trim(),
      description,
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  async updateWorkspace(workspaceId: string, input: UpdateWorkspaceInput): Promise<Workspace> {
    const workspace = await this.getWorkspace(workspaceId);
    if (!input || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
      throw new ConversationValidationError("actorIdentityId is required");
    }
    if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 200) {
      throw new ConversationValidationError("workspace name must be a non-empty string up to 200 characters");
    }
    await this.assertWorkspaceAdministrator(workspaceId, input.actorIdentityId);
    const updated = await this.storage.updateWorkspace({
      ...workspace,
      name: input.name.trim(),
      updatedAt: new Date(Math.max(Date.now(), Date.parse(workspace.updatedAt) + 1)).toISOString(),
    });
    if (!updated) throw new ConversationNotFoundError(`Workspace not found: ${workspaceId}`);
    return updated;
  }

  async getWorkspace(workspaceId: string): Promise<Workspace> {
    const workspace = await this.storage.getWorkspace(workspaceId);
    if (!workspace) throw new ConversationNotFoundError(`Workspace not found: ${workspaceId}`);
    return workspace;
  }

  async listWorkspaces(): Promise<Workspace[]> {
    return await this.storage.listWorkspaces();
  }

  async addWorkspaceMember(
    workspaceId: string,
    input: AddWorkspaceMemberInput,
  ): Promise<WorkspaceMember> {
    const workspace = await this.getWorkspace(workspaceId);
    if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
    const identity = await this.getIdentity(input.identityId);
    if (identity.status !== "active") throw new ConversationValidationError("Identity is disabled");
    if (typeof input.mentionHandle !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(input.mentionHandle)) {
      throw new ConversationValidationError("mentionHandle must be mention-safe and at most 63 characters");
    }
    assertUnreservedMentionHandle(input.mentionHandle);
    if ((await this.storage.getWorkspaceMember(workspaceId, identity.id))) {
      throw new ConversationConflictError("Identity is already a Workspace member");
    }
    if ((await this.storage.listWorkspaceMembers(workspaceId)).some(
      (member) => member.mentionHandle.toLowerCase() === input.mentionHandle.toLowerCase(),
    )) {
      throw new ConversationConflictError(`Workspace mention handle already exists: ${input.mentionHandle}`);
    }
    const accessRole = input.accessRole ?? "member";
    if (!["owner", "admin", "member"].includes(accessRole)) {
      throw new ConversationValidationError("accessRole must be owner, admin, or member");
    }
    if (identity.type !== "human" && accessRole !== "member") {
      throw new ConversationValidationError("Agents and services must use member access");
    }
    const roleLabel = input.roleLabel?.trim() || undefined;
    const profileOverride = input.profileOverride?.trim() || undefined;
    if (roleLabel && roleLabel.length > 100) throw new ConversationValidationError("roleLabel is too long");
    if (profileOverride && profileOverride.length > 1_000) {
      throw new ConversationValidationError("profileOverride is too long");
    }
    const timestamp = new Date().toISOString();
    return await this.storage.addWorkspaceMember({
      workspaceId,
      identityId: identity.id,
      mentionHandle: input.mentionHandle.toLowerCase(),
      accessRole,
      roleLabel,
      profileOverride,
      status: "active",
      joinedAt: timestamp,
      updatedAt: timestamp,
    });
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    await this.getWorkspace(workspaceId);
    return await this.storage.listWorkspaceMembers(workspaceId);
  }

  /** Trusted admission guards are repeatable; the final check precedes the membership storage mutation. */
  async updateWorkspaceMember(
    workspaceId: string,
    identityId: string,
    input: UpdateWorkspaceMemberInput,
    teamPolicy = false,
    admit?: () => Promise<void>,
  ): Promise<WorkspaceMember> {
    await admit?.();
    const workspace = await this.getWorkspace(workspaceId);
    if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
    if (!input || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
      throw new ConversationValidationError("actorIdentityId is required");
    }
    if (input.mentionHandle === undefined && input.accessRole === undefined
      && input.roleLabel === undefined && input.profileOverride === undefined
      && input.status === undefined && input.manageChannels === undefined) {
      throw new ConversationValidationError("At least one membership field must be updated");
    }
    const [identity, target, actor, members] = await Promise.all([
      this.getIdentity(identityId),
      this.storage.getWorkspaceMember(workspaceId, identityId),
      this.storage.getWorkspaceMember(workspaceId, input.actorIdentityId),
      this.storage.listWorkspaceMembers(workspaceId),
    ]);
    if (!target) throw new ConversationNotFoundError(`Workspace member not found: ${identityId}`);
    if (input.manageChannels !== undefined && (typeof input.manageChannels !== "boolean" || identity.type !== "agent")) {
      throw new ConversationValidationError("Channels approval must be a boolean for an agent");
    }
    if (input.manageChannels !== undefined && (await this.getIdentity(input.actorIdentityId)).type !== "human") {
      throw new ConversationValidationError("Only a human administrator can approve an agent");
    }
    if (!actor || actor.status !== "active" || !["owner", "admin"].includes(actor.accessRole)) {
      throw new ConversationValidationError("An active Workspace owner or admin is required");
    }
    if (target.accessRole === "owner" && actor.accessRole !== "owner") {
      throw new ConversationValidationError("Only an owner may update another owner");
    }
    if (input.mentionHandle !== undefined && typeof input.mentionHandle !== "string") {
      throw new ConversationValidationError("mentionHandle must be a string");
    }
    if (input.roleLabel !== undefined && input.roleLabel !== null
      && typeof input.roleLabel !== "string") {
      throw new ConversationValidationError("roleLabel must be a string or null");
    }
    if (input.profileOverride !== undefined && input.profileOverride !== null
      && typeof input.profileOverride !== "string") {
      throw new ConversationValidationError("profileOverride must be a string or null");
    }
    const mentionHandle = input.mentionHandle === undefined
      ? target.mentionHandle
      : input.mentionHandle.toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(mentionHandle)) {
      throw new ConversationValidationError("mentionHandle must be mention-safe and at most 63 characters");
    }
    // Existing reserved handles may keep unrelated membership edits and can be
    // renamed away from the collision; newly assigning either spelling is blocked.
    if (input.mentionHandle !== undefined && mentionHandle !== target.mentionHandle.toLowerCase()) {
      assertUnreservedMentionHandle(mentionHandle);
    }
    if (members.some((member) => member.identityId !== identityId
      && member.mentionHandle.toLowerCase() === mentionHandle)) {
      throw new ConversationConflictError(`Workspace mention handle already exists: ${mentionHandle}`);
    }
    const accessRole = input.accessRole ?? target.accessRole;
    if (!["owner", "admin", "member"].includes(accessRole)) {
      throw new ConversationValidationError("accessRole must be owner, admin, or member");
    }
    if (accessRole !== target.accessRole && actor.accessRole !== "owner") {
      throw new ConversationValidationError("Only an owner may change access roles");
    }
    if (identity.type !== "human" && accessRole !== "member") {
      throw new ConversationValidationError("Agents and services must use member access");
    }
    const status = input.status ?? target.status;
    if (!["active", "disabled"].includes(status)) {
      throw new ConversationValidationError("status must be active or disabled");
    }
    if (target.accessRole === "owner" && (status === "disabled" || accessRole !== "owner")
      && members.filter((member) => member.status === "active" && member.accessRole === "owner").length <= 1) {
      throw new ConversationValidationError("A Workspace must retain an active owner");
    }
    const roleLabel = input.roleLabel === undefined
      ? target.roleLabel
      : input.roleLabel?.trim() || undefined;
    const profileOverride = input.profileOverride === undefined
      ? target.profileOverride
      : input.profileOverride?.trim() || undefined;
    if (roleLabel && roleLabel.length > 100) throw new ConversationValidationError("roleLabel is too long");
    if (profileOverride && profileOverride.length > 1_000) {
      throw new ConversationValidationError("profileOverride is too long");
    }
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(target.updatedAt) + 1)).toISOString();
    const member: WorkspaceMember = {
      ...target,
      ...(input.manageChannels === undefined ? {} : { manageChannels: input.manageChannels }),
      mentionHandle,
      accessRole,
      roleLabel,
      profileOverride,
      status,
      updatedAt,
    };
    let result: WorkspaceMemberUpdateResult | undefined;
    try {
      await admit?.();
      result = await this.storage.updateWorkspaceMember(member, {
        id: identity.id,
        handle: member.mentionHandle,
        type: identity.type,
        displayName: identity.displayName,
        role: member.roleLabel,
        profile: member.profileOverride ?? identity.publicProfile,
        status: member.status,
      }, target.updatedAt, input.manageChannels === undefined ? undefined : input.actorIdentityId, teamPolicy ? input.actorIdentityId : undefined);
    } catch (error) {
      if (error instanceof Error && error.message.includes("retain an active owner")) {
        throw new ConversationValidationError("A Workspace must retain an active owner");
      }
      throw error;
    }
    if (!result) throw new ConversationConflictError("Workspace membership changed; reload and retry");
    for (const roster of result.rosters) {
      const event: ConversationEvent = {
        id: createResourceId("event"),
        type: "roster.updated",
        conversationId: roster.conversationId,
        rosterRevision: roster.rosterRevision,
        createdAt: updatedAt,
      };
      for (const listener of this.listeners.get(roster.conversationId) ?? []) listener(event);
    }
    return result.member;
  }

  async listWorkspaceConversations(workspaceId: string): Promise<ConversationMetadata[]> {
    await this.getWorkspace(workspaceId);
    return (await this.storage.listWorkspaceConversations(workspaceId)).filter((conversation) => !conversation.thread);
  }

  async listThreads(conversationId: string): Promise<ConversationThread[]> {
    const parent = await this.getConversationMetadata(conversationId);
    if (parent.thread) throw new ConversationValidationError("Nested threads are not supported");
    return (await this.storage.listThreadSummaries(conversationId)).map(child => ({
      ...child,
      participants: parent.participants,
      rosterRevision: parent.rosterRevision,
    }));
  }

  private async approvedAgent(workspaceId: string, identityId: string): Promise<boolean> {
    const [identity, member, workspace] = await Promise.all([this.storage.getIdentity(identityId),
      this.storage.getWorkspaceMember(workspaceId, identityId), this.storage.getWorkspace(workspaceId)]);
    return identity?.type === "agent" && identity.status === "active" && member?.status === "active"
      && member.manageChannels === true && workspace?.status === "active";
  }

  async mutateAgentConversation(workspaceId: string, agentIdentityId: string, value: unknown, admit?: () => Promise<void>): Promise<AgentCollaborationReceipt> {
    let input: ReturnType<typeof agentCollaborationInput>;
    try { input = agentCollaborationInput(value); } catch { throw new ConversationValidationError("Invalid collaboration input"); }
    const target = await this.getConversationMetadata(input.conversationId);
    if (target.workspaceId !== workspaceId || !await this.approvedAgent(workspaceId, agentIdentityId))
      throw new ConversationValidationError("Approved Workspace agent required");
    const link = (conversation: ConversationMetadata, sequence?: number) => agentConversationLink(workspaceId, { id: conversation.id,
      ...(conversation.thread ? { parentConversationId: conversation.thread.parentConversationId,
        rootSequence: conversation.thread.context.find(m => m.id === conversation.thread!.rootMessageId)?.sequence } : {}) }, sequence);
    if (input.operation === "thread") {
      const thread = await this.createThread(target.id, { actorIdentityId: agentIdentityId, rootMessageId: input.rootMessageId }, admit);
      return { conversationId: thread.id, link: link(thread) };
    }
    if (input.operation === "report") {
      const result = await this.reportThread(target.id, { actorIdentityId: agentIdentityId, requestId: input.requestId,
        body: input.body, ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}) }, admit);
      return { conversationId: result.parentConversationId, messageId: result.message.id, sequence: result.message.sequence,
        link: link(await this.getConversationMetadata(result.parentConversationId), result.message.sequence) };
    }
    const message = await this.withConversationMessageAdmission(target.id, () => this.serializeConversation(target.id,
      () => this.createMessageOnce(target.id, { participantId: agentIdentityId, body: input.body, to: input.to ?? [],
        ...(input.replyTo ? { replyTo: input.replyTo } : {}) }, `native-post:${input.requestId}`, admit, workspaceId)));
    return { conversationId: target.id, messageId: message.id, sequence: message.sequence, link: link(target, message.sequence) };
  }

  async createThread(conversationId: string, input: CreateThreadInput, admit?: () => Promise<void>): Promise<ConversationThread> {
    return this.withConversationMessageAdmission(conversationId, () => this.serializeConversation(conversationId, async () => {
      await admit?.();
      const parent = await this.getConversation(conversationId);
      if (parent.thread) throw new ConversationValidationError("Nested threads are not supported");
      await this.assertConversationMutable(conversationId);
      if (!input || typeof input.actorIdentityId !== "string" || typeof input.rootMessageId !== "string") {
        throw new ConversationValidationError("actorIdentityId and rootMessageId are required");
      }
      const actor = await this.getIdentity(input.actorIdentityId);
      const approved = await this.approvedAgent(parent.workspaceId, actor.id);
      if (!approved && (actor.type !== "human" || !parent.participants.some(p => p.id === actor.id && p.status !== "disabled"))) {
        throw new ConversationValidationError("An active human Conversation participant is required");
      }
      await this.assertActiveWorkspaceIdentity(parent, actor.id);
      const root = parent.messages.find((message) => message.id === input.rootMessageId);
      if (!root) throw new ConversationValidationError("Root message is not in this Conversation");
      const context = threadContext(parent, root.id);
      if (input.administratorAdmission && (typeof input.administratorAdmission.workspaceId !== "string"
        || typeof input.administratorAdmission.expiresAt !== "string")) throw new ConversationValidationError("Invalid thread admission");
      await admit?.();
      const committed = await this.storage.commitHumanThread({
        id: createResourceId("conversation"),
        workspaceId: parent.workspaceId,
        name: `Thread #${root.sequence}`,
        participants: parent.participants,
        rosterRevision: parent.rosterRevision,
        createdAt: new Date().toISOString(),
        messages: [],
        thread: { parentConversationId: conversationId, rootMessageId: root.id, context,
          createdBy: threadCreationAttribution(actor.id, input.administratorAdmission) },
      }, { actorIdentityId: actor.id, expectedRosterRevision: parent.rosterRevision,
        administratorAdmission: input.administratorAdmission }).catch(error => {
        if (error instanceof ConversationThreadUnavailableError) throw new ConversationConflictError("Thread target changed or is unavailable");
        throw error;
      });
      if (committed.created) this.notifyConversationUpdated(conversationId);
      return { ...committed.conversation, participants: parent.participants, rosterRevision: parent.rosterRevision,
        thread: committed.conversation.thread!, replyCount: committed.conversation.messages.length };
    }));
  }

  async reportThread(threadId: string, input: ReportThreadInput, admit?: () => Promise<void>): Promise<ThreadReportResult> {
    const expiresAt = new Date(Date.now() + 15_000).toISOString();
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !["actorIdentityId", "requestId", "body", "sourceMessageId"].includes(key))
      || typeof input.actorIdentityId !== "string" || !input.actorIdentityId
      || typeof input.requestId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(input.requestId)
      || typeof input.body !== "string" || !input.body.trim() || Buffer.byteLength(input.body, "utf8") > 16_000
      || (input.sourceMessageId !== undefined && (typeof input.sourceMessageId !== "string" || !input.sourceMessageId || input.sourceMessageId.length > 200))) {
      throw new ConversationValidationError("Invalid thread report");
    }
    return this.withConversationMessageAdmission(threadId, () => this.serializeConversation(threadId, async () => {
      const child = await this.getConversation(threadId);
      if (!child.thread) throw new ConversationValidationError("A thread is required");
      const parent = await this.getConversationMetadata(child.thread.parentConversationId);
      const actor = await this.getIdentity(input.actorIdentityId);
      const approved = await this.approvedAgent(parent.workspaceId, actor.id);
      if ((!approved && (actor.type !== "human" || !parent.participants.some(p => p.id === actor.id && p.status !== "disabled"))) || parent.thread || child.workspaceId !== parent.workspaceId) throw new ConversationValidationError("An active parent participant is required");
      await this.assertActiveWorkspaceIdentity(child, actor.id);
      await this.assertConversationMutable(parent.id);
      const source = input.sourceMessageId === undefined ? undefined : child.messages.find(m => m.id === input.sourceMessageId);
      if (input.sourceMessageId !== undefined && !source) throw new ConversationValidationError("Report source is not in this thread");
      const to = resolveMessageTargets(parent, { participantId: actor.id, body: input.body });
      const link = `/app/workspaces/${encodeURIComponent(parent.workspaceId)}/conversations/${encodeURIComponent(parent.id)}?threadId=${encodeURIComponent(threadId)}${source ? `&threadMessage=${source.sequence}` : ""}`;
      const body = `[View thread](${link})\n\n${input.body}`;
      const fingerprint = createHash("sha256").update(JSON.stringify({ threadId, actor: actor.id, body, to, sourceMessageId: input.sourceMessageId })).digest("hex");
      let result: MessageCommitResult;
      try {
        await admit?.();
        result = await this.storage.commitThreadReport({ id: createResourceId("message"), conversationId: parent.id, participantId: actor.id,
          body, to, replyTo: undefined, createdAt: new Date().toISOString(), attachments: [] }, `thread-report:${createHash("sha256").update(JSON.stringify([threadId, input.requestId])).digest("hex")}`, fingerprint,
          { threadId, sourceMessageId: input.sourceMessageId, expiresAt });
      } catch (error) {
        if (error instanceof ConversationThreadUnavailableError) throw new ConversationValidationError("Thread report target changed or is unavailable");
        throw error;
      }
      if (result.outcome === "conflict") throw new ConversationConflictError("Report request was already used with a different payload");
      if (result.outcome === "created") {
        try {
          const event: ConversationEvent = { id: createResourceId("event"), type: "message.created", conversationId: parent.id,
            message: result.message, createdAt: new Date().toISOString() };
          for (const listener of this.listeners.get(parent.id) ?? []) listener(event);
          await this.invalidateInbox(parent.id).catch(() => undefined);
        } catch { throw new Error("Report was committed but its delivery could not be confirmed"); }
      }
      return { parentConversationId: parent.id, message: result.message };
    }));
  }

  async setAgentTaskPolicy(conversationId: string, actorIdentityId: string, policy: "approval_required" | "allowed"): Promise<void> {
    if (!["approval_required", "allowed"].includes(policy)) throw new ConversationValidationError("Invalid task policy");
    await this.taskMutation(() => this.storage.setAgentTaskPolicy(conversationId, actorIdentityId, policy));
    this.notifyConversationUpdated(conversationId);
  }

  async createFocusedTask(conversationId: string, input: CreateFocusedTaskInput): Promise<ConversationThread> {
    if (!input || Object.keys(input).some(key => !["actorIdentityId", "agentIdentityId", "rootMessageId", "requestId", "title"].includes(key))
      || [input.actorIdentityId,input.agentIdentityId,input.rootMessageId,input.requestId].some(value => typeof value !== "string" || !value || value.length > 200)) throw new ConversationValidationError("Invalid thread execution");
    return this.taskMutation(async () => {
      const title = taskTitle(input.title), parent = await this.getConversation(conversationId), actor = await this.getIdentity(input.actorIdentityId);
      if (parent.thread) throw new ConversationValidationError("Nested threads are not supported");
      const context = threadContext(parent, input.rootMessageId);
      const root = context.find(message => message.id === input.rootMessageId)!;
      const task: FocusedThreadTask = { creatorIdentityId: actor.id, initiator: actor.type === "human" ? "human" : "agent",
        agentIdentityId: input.agentIdentityId, inputMessageId: root.id, state: "pending" };
      const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
      const committed = await this.storage.commitFocusedThread({
        candidate: { id: createResourceId("conversation"), workspaceId: parent.workspaceId, name: title ?? `Thread #${root.sequence}`,
          createdAt: new Date().toISOString(), participants: parent.participants, rosterRevision: parent.rosterRevision, messages: [],
          thread: { parentConversationId: parent.id, rootMessageId: root.id, context, task } },
        requestKey: hash([parent.id,actor.id,input.requestId]), fingerprint: hash([parent.id,actor.id,input.agentIdentityId,root.id,title ?? null]),
      });
      if (committed.created) { this.notifyConversationUpdated(parent.id); await this.invalidateInbox(committed.conversation.id).catch(() => undefined); }
      return { ...committed.conversation, thread: committed.conversation.thread!, replyCount: committed.conversation.messages.length };
    });
  }

  /** Control-private state/return boundary. Browser callers cannot supply transition authority. */
  async transitionFocusedTask(threadId: string, input: FocusedTaskTransition): Promise<{ task: FocusedThreadTask; report?: ConversationMessage; changed: boolean }> {
    return this.taskMutation(async () => {
      const child = await this.getConversationMetadata(threadId), task = child.thread?.task;
      if (!task || !child.thread) throw new ThreadTaskUnavailableError();
      const states = ["pending", "starting", "running", "completed", "failed", "blocked", "cancelled"];
      if (!input || Object.keys(input).some(key => !["actorIdentityId", "expectedStates", "state", "resultBody", "resultMessageId", "closeAdmission", "retainResultOnly"].includes(key))
        || typeof input.actorIdentityId !== "string" || !Array.isArray(input.expectedStates) || input.expectedStates.length > 7
        || input.expectedStates.some(state => !states.includes(state)) || (input.state && (!states.includes(input.state) || input.state === "pending"))) throw new ConversationValidationError("Invalid thread execution transition");
      const completing = input.resultBody !== undefined || input.resultMessageId !== undefined;
      if (input.closeAdmission && (completing || input.state !== undefined)) throw new ConversationValidationError("Close cannot change the result or execution state");
      if (input.resultBody !== undefined && input.resultMessageId !== undefined) throw new ConversationValidationError("Supply a result body or its saved reference");
      if (!input.closeAdmission && (!input.state || (!completing && !["starting", "running"].includes(input.state)))) throw new ConversationValidationError("A terminal execution requires a result message");
      if (input.retainResultOnly !== undefined && (input.retainResultOnly !== true || !completing || input.closeAdmission)) throw new ConversationValidationError("Invalid retained result");
      if (input.resultMessageId !== undefined && (typeof input.resultMessageId !== "string" || !input.resultMessageId || input.resultMessageId !== task.resultMessageId)) throw new ConversationValidationError("Invalid saved result reference");
      const messages = task.resultMessageId ? await this.storage.listMessages(threadId) : [];
      const saved = messages?.find(message => message.id === task.resultMessageId);
      const body = input.resultBody === undefined ? saved?.body : threadResultBody(input.resultBody);
      if (task.resultMessageId && completing && (!saved || saved.participantId !== task.agentIdentityId || body !== saved.body)) throw new ThreadTaskConflictError("Result message changed");
      const resultMessage = completing && !saved ? { id: createResourceId("message"), conversationId: threadId,
        participantId: task.agentIdentityId, to: [], createdAt: new Date().toISOString(), body: body! } : undefined;
      const resultMessageId = completing ? saved?.id ?? resultMessage?.id : undefined;
      const preview = body === undefined ? undefined : threadResultPreview(body);
      const report = completing && !input.retainResultOnly ? { id: createResourceId("message"), conversationId: child.thread.parentConversationId,
        participantId: task.agentIdentityId, to: [], createdAt: new Date().toISOString(),
        body: `[View thread](/app/workspaces/${encodeURIComponent(child.workspaceId)}/conversations/${encodeURIComponent(child.thread.parentConversationId)}?threadId=${encodeURIComponent(child.id)})\n\n${preview!.body}${preview!.bodyTruncated ? "\n\nFull result continues in the linked thread." : ""}` } : undefined;
      const committed = await this.storage.transitionFocusedThread(threadId, { ...input, resultMessage, resultMessageId, report });
      if (committed.changed) {
        this.notifyConversationUpdated(threadId); this.notifyConversationUpdated(child.thread.parentConversationId);
        await this.invalidateInbox(threadId).catch(() => undefined);
        if (committed.report) {
          const event: ConversationEvent = { id: createResourceId("event"), type: "message.created", conversationId: child.thread.parentConversationId,
            message: committed.report, createdAt: new Date().toISOString() };
          for (const listener of this.listeners.get(child.thread.parentConversationId) ?? []) listener(event);
        }
      }
      return committed;
    });
  }

  private async taskMutation<T>(run: () => Promise<T>): Promise<T> {
    try { return await run(); }
    catch (error) {
      if (error instanceof ThreadTaskConflictError) throw new ConversationConflictError(error.message || "Task state changed");
      if (error instanceof ThreadTaskUnavailableError) throw new ConversationValidationError(error.message || "Focused task unavailable");
      throw error;
    }
  }

  private notifyConversationUpdated(conversationId: string): void {
    const event: ConversationEvent = {
      id: createResourceId("event"), type: "conversation.updated", conversationId, createdAt: new Date().toISOString(),
    };
    for (const listener of this.listeners.get(conversationId) ?? []) listener(event);
  }

  private async notifyThreadParent(conversationId: string): Promise<void> {
    const thread = (await this.storage.getConversationMetadata(conversationId))?.thread;
    if (thread) this.notifyConversationUpdated(thread.parentConversationId);
  }

  async getConversationLifecycle(conversationId: string): Promise<EffectiveConversationLifecycle> {
    await this.getConversationMetadata(conversationId);
    return this.effectiveLifecycle(await this.storage.getConversationLifecycle(conversationId));
  }

  async updateConversationLifecycle(
    conversationId: string,
    input: UpdateConversationLifecycleInput,
    admit?: () => Promise<void>,
  ): Promise<EffectiveConversationLifecycle> {
    return await this.serializeConversation(
      conversationId,
      () => this.updateConversationLifecycleOnce(conversationId, input, admit),
    );
  }

  private async updateConversationLifecycleOnce(
    conversationId: string,
    input: UpdateConversationLifecycleInput,
    admit?: () => Promise<void>,
  ): Promise<EffectiveConversationLifecycle> {
    const conversation = await this.getConversationMetadata(conversationId);
    if (conversation.thread) throw new ConversationValidationError("Threads inherit the parent Conversation lifecycle");
    if (!input || !["active", "snoozed", "settled"].includes(input.state)) {
      throw new ConversationValidationError("Conversation lifecycle state must be active, snoozed, or settled");
    }
    if (input.state !== "snoozed" && input.snoozedUntil !== undefined) {
      throw new ConversationValidationError("snoozedUntil is valid only for a snoozed Conversation");
    }
    if (typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
      throw new ConversationValidationError("actorIdentityId is required");
    }
    await this.assertWorkspaceAdministrator(conversation.workspaceId, input.actorIdentityId);
    if (conversation.deletionPending) throw new ConversationConflictError("Conversation deletion is in progress");
    const prior = await this.storage.getConversationLifecycle(conversationId);
    if (prior?.state === "settled" && input.state !== "active") {
      throw new ConversationValidationError("A settled Conversation must be reopened before changing lifecycle");
    }
    const now = new Date(Math.max(Date.now(), prior ? Date.parse(prior.updatedAt) + 1 : 0)).toISOString();
    let lifecycle: ConversationLifecycle;
    if (input.state === "snoozed") {
      if (typeof input.snoozedUntil !== "string" || Number.isNaN(Date.parse(input.snoozedUntil))
        || Date.parse(input.snoozedUntil) <= Date.now()) {
        throw new ConversationValidationError("snoozedUntil must be a future ISO-8601 date");
      }
      lifecycle = {
        workspaceId: conversation.workspaceId,
        conversationId,
        state: "snoozed",
        snoozedUntil: new Date(input.snoozedUntil).toISOString(),
        createdAt: prior?.createdAt ?? now,
        updatedAt: now,
      };
    } else if (input.state === "settled") {
      lifecycle = {
        workspaceId: conversation.workspaceId,
        conversationId,
        state: "settled",
        settledAt: now,
        createdAt: prior?.createdAt ?? now,
        updatedAt: now,
      };
    } else {
      lifecycle = {
        workspaceId: conversation.workspaceId,
        conversationId,
        state: "active",
        createdAt: prior?.createdAt ?? now,
        updatedAt: now,
      };
    }
    await admit?.();
    const saved = await this.storage.putConversationLifecycle(lifecycle);
    const event: ConversationEvent = {
      id: createResourceId("event"),
      type: "conversation.updated",
      conversationId,
      createdAt: saved.updatedAt,
    };
    for (const listener of this.listeners.get(conversationId) ?? []) listener(event);
    return this.effectiveLifecycle(saved);
  }

  private effectiveLifecycle(lifecycle: ConversationLifecycle | undefined): EffectiveConversationLifecycle {
    if (!lifecycle || lifecycle.state === "active") return { state: "active" };
    if (lifecycle.state === "snoozed" && Date.parse(lifecycle.snoozedUntil!) <= Date.now()) {
      return { state: "active" };
    }
    return lifecycle.state === "snoozed"
      ? { state: "snoozed", snoozedUntil: lifecycle.snoozedUntil }
      : { state: "settled", settledAt: lifecycle.settledAt };
  }

  private async assertWorkspaceAdministrator(
    workspaceId: string,
    actorIdentityId: string,
  ): Promise<void> {
    const [actor, identity] = await Promise.all([
      this.storage.getWorkspaceMember(workspaceId, actorIdentityId),
      this.storage.getIdentity(actorIdentityId),
    ]);
    if (!actor || actor.status !== "active" || !["owner", "admin"].includes(actor.accessRole)
      || identity?.status !== "active" || identity.type !== "human") {
      throw new ConversationValidationError("An active Workspace owner or admin is required");
    }
  }

  private async resolveActiveParticipants(
    workspaceId: string,
    participantIds: string[],
  ): Promise<Participant[]> {
    if (participantIds.length === 0) {
      throw new ConversationValidationError("A Conversation must have at least one participant");
    }
    if (new Set(participantIds).size !== participantIds.length) {
      throw new ConversationValidationError("participantIds must be unique within a Conversation");
    }
    if (participantIds.some((identityId) => typeof identityId !== "string" || !identityId.trim())) {
      throw new ConversationValidationError("participantIds must contain non-empty identity ids");
    }
    return await Promise.all(participantIds.map(async (identityId) => {
      const [identity, member] = await Promise.all([
        this.getIdentity(identityId),
        this.storage.getWorkspaceMember(workspaceId, identityId),
      ]);
      if (identity.status !== "active" || !member || member.status !== "active") {
        throw new ConversationValidationError(`Identity is not an active Workspace member: ${identityId}`);
      }
      return {
        id: identity.id,
        handle: member.mentionHandle,
        type: identity.type,
        displayName: identity.displayName,
        role: member.roleLabel,
        profile: member.profileOverride ?? identity.publicProfile,
        status: "active",
      };
    }));
  }

  private async resolveWorkspaceFolder(workspaceId: string, folderId: string): Promise<ConversationFolder> {
    if (!isResourceId(folderId, "folder")) throw new ConversationValidationError("folderId must be a typed folder id");
    const folder = await this.storage.getConversationFolder(folderId);
    if (!folder) throw new ConversationNotFoundError(`Folder not found: ${folderId}`);
    if (folder.workspaceId !== workspaceId) throw new ConversationValidationError("Folder must belong to this Workspace");
    return folder;
  }

  async listWorkspaceFolders(workspaceId: string): Promise<ConversationFolder[]> {
    await this.getWorkspace(workspaceId);
    return await this.storage.listWorkspaceConversationFolders(workspaceId);
  }

  async createWorkspaceFolder(workspaceId: string, input: CreateConversationFolderInput, admit?: () => Promise<void>): Promise<ConversationFolder> {
    const name = folderMutationName(input);
    const workspace = await this.getWorkspace(workspaceId);
    if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
    await this.assertWorkspaceAdministrator(workspaceId, input.actorIdentityId);
    const timestamp = new Date().toISOString();
    try {
      await admit?.();
      return await this.storage.createConversationFolder({
        id: createResourceId("folder"), workspaceId, name, createdAt: timestamp, updatedAt: timestamp,
      });
    } catch (error) {
      if (error instanceof ConversationFolderConflictError) throw new ConversationConflictError(error.message);
      throw error;
    }
  }

  async updateWorkspaceFolder(workspaceId: string, folderId: string, input: UpdateConversationFolderInput, admit?: () => Promise<void>): Promise<ConversationFolder> {
    const name = folderMutationName(input);
    const workspace = await this.getWorkspace(workspaceId);
    if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
    await this.assertWorkspaceAdministrator(workspaceId, input.actorIdentityId);
    await this.resolveWorkspaceFolder(workspaceId, folderId);
    try {
      await admit?.();
      const updated = await this.storage.updateConversationFolderName(folderId, name, new Date().toISOString());
      if (!updated) throw new ConversationNotFoundError(`Folder not found: ${folderId}`);
      return updated;
    } catch (error) {
      if (error instanceof ConversationFolderConflictError) throw new ConversationConflictError(error.message);
      throw error;
    }
  }

  async assignConversationFolder(conversationId: string, input: AssignConversationFolderInput, admit?: () => Promise<void>): Promise<ConversationMetadata> {
    return await this.serializeConversation(conversationId, async () => {
      if (!input || typeof input !== "object" || Array.isArray(input)
        || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
        throw new ConversationValidationError("actorIdentityId is required");
      }
      const folderId = input.folderId;
      if (folderId !== null && !isResourceId(folderId, "folder")) {
        throw new ConversationValidationError("folderId must be a typed folder id or null");
      }
      const conversation = await this.getConversationMetadata(conversationId);
      const workspace = await this.getWorkspace(conversation.workspaceId);
      if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
      await this.assertConversationMutable(conversationId);
      await this.assertWorkspaceAdministrator(conversation.workspaceId, input.actorIdentityId);
      if (conversation.thread) throw new ConversationValidationError("Threads inherit parent Conversation organization");
      if (folderId !== null) await this.resolveWorkspaceFolder(conversation.workspaceId, folderId);
      if ((conversation.folderId ?? null) === folderId) return conversation;
      await admit?.();
      const updated = await this.storage.assignConversationFolder(conversationId, folderId);
      if (!updated) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
      this.notifyConversationUpdated(conversationId);
      return updated;
    });
  }

  /** Trusted admission is a repeatable guard: queue-entry checks are provisional; the final pre-write check admits the effect. */
  async createConversation(input: CreateConversationInput, admit?: () => Promise<void>): Promise<Conversation> {
    if (!input || typeof input !== "object" || Array.isArray(input)
      || (input.participantIds === undefined && input.participants === undefined)) {
      throw new ConversationValidationError("participantIds must be an array");
    }
    if (input.id !== undefined && !isResourceId(input.id, "conversation")) {
      throw new ConversationValidationError("conversation id must be a typed Conversation resource id");
    }
    if (input.participantIds !== undefined && input.participants !== undefined) {
      throw new ConversationValidationError("participantIds and legacy participants are mutually exclusive");
    }
    const folderId = input.folderId ?? null;
    if (folderId !== null && !isResourceId(folderId, "folder")) {
      throw new ConversationValidationError("folderId must be a typed folder id or null");
    }
    if (folderId !== null && (typeof input.workspaceId !== "string" || !input.workspaceId
      || !Array.isArray(input.participantIds)
      || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim())) {
      throw new ConversationValidationError("Filed Conversations require workspaceId, participantIds and actorIdentityId");
    }
    if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim())) {
      throw new ConversationValidationError("Conversation name must be a non-empty string");
    }
    const requestedName = input.name?.trim();
    if (requestedName && requestedName.length > 100) {
      throw new ConversationValidationError("Conversation name must be at most 100 characters");
    }
    let workspaceId = input.workspaceId;
    let participants: Participant[];
    if (input.participantIds !== undefined) {
      if (!Array.isArray(input.participantIds) || !workspaceId) {
        throw new ConversationValidationError("workspaceId and participantIds are required");
      }
      const workspace = await this.getWorkspace(workspaceId);
      if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
      if (input.actorIdentityId !== undefined) {
        if (typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
          throw new ConversationValidationError("actorIdentityId must be a non-empty string");
        }
        await this.assertWorkspaceAdministrator(workspaceId, input.actorIdentityId);
        if (!input.participantIds.includes(input.actorIdentityId)) {
          throw new ConversationValidationError("Conversation participants must include the acting human");
        }
      }
      if (folderId !== null) await this.resolveWorkspaceFolder(workspaceId, folderId);
      participants = await this.resolveActiveParticipants(workspaceId, input.participantIds);
    } else {
      if (input.workspaceId && input.workspaceId !== LEGACY_WORKSPACE_ID) {
        throw new ConversationValidationError("legacy participants cannot be used with an explicit Workspace");
      }
      await admit?.();
      const legacy = input.participants!.map(validateParticipant);
      // Legacy participant ids become mention handles, bypassing addWorkspaceMember.
      for (const participant of legacy) assertUnreservedMentionHandle(participant.id);
      if (new Set(legacy.map((participant) => participant.id)).size !== legacy.length) {
        throw new ConversationValidationError("participant ids must be unique within a conversation");
      }
      workspaceId = workspaceId ?? LEGACY_WORKSPACE_ID;
      if (!(await this.storage.getWorkspace(workspaceId))) {
        const timestamp = new Date().toISOString();
        await this.storage.createWorkspace({
          id: workspaceId,
          slug: "legacy-default",
          name: "Legacy Default Workspace",
          status: "active",
          createdAt: timestamp,
          updatedAt: timestamp,
        });
      }
      participants = [];
      for (const participant of legacy) {
        let identity = await this.storage.getIdentity(participant.id);
        if (!identity) {
          const timestamp = new Date().toISOString();
          identity = await this.storage.createIdentity({
            id: participant.id,
            type: participant.type,
            displayName: participant.displayName,
            publicProfile: participant.profile,
            status: "active",
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        } else if (identity.type !== participant.type) {
          throw new ConversationConflictError(`Legacy participant id has another identity type: ${participant.id}`);
        }
        const mentionHandle = (participant.handle ?? participant.id).toLowerCase();
        if (!(await this.storage.getWorkspaceMember(workspaceId, identity.id))) {
          const timestamp = new Date().toISOString();
          await this.storage.addWorkspaceMember({
            workspaceId,
            identityId: identity.id,
            mentionHandle,
            accessRole: "member",
            roleLabel: participant.role,
            profileOverride: participant.profile,
            status: "active",
            joinedAt: timestamp,
            updatedAt: timestamp,
          });
        }
        participants.push({ ...participant, handle: mentionHandle });
      }
    }
    const conversationId = input.id ?? createResourceId("conversation");
    if (input.id !== undefined && (await this.storage.getConversationDeletionReceipt(input.id) || await this.storage.getConversationMetadata(input.id))) {
      throw new ConversationConflictError(`Conversation id already exists: ${input.id}`);
    }
    await admit?.();
    return await this.storage.createConversation({
      id: conversationId,
      workspaceId: workspaceId!,
      name: requestedName ?? `Conversation ${conversationId.slice(-8)}`,
      folderId,
      participants,
      messages: [],
      rosterRevision: 1,
      createdAt: new Date().toISOString(),
    });
  }

  /** Human preflight used by control before any Runtime mutation. */
  async authorizeConversationDeletion(conversationId: string, actorIdentityId: string, confirmedName: string): Promise<ConversationMetadata | undefined> {
    if (typeof actorIdentityId !== "string" || !actorIdentityId.trim() || typeof confirmedName !== "string") throw new ConversationValidationError("Deletion confirmation is required");
    const conversation = await this.storage.getConversationMetadata(conversationId);
    const receipt = conversation ? undefined : await this.storage.getConversationDeletionReceipt(conversationId);
    if (!conversation && !receipt) throw new ConversationNotFoundError("Conversation not found");
    await this.assertWorkspaceAdministrator(conversation?.workspaceId ?? receipt!.workspaceId, actorIdentityId);
    if (!conversation) return undefined;
    if (conversation.thread) throw new ConversationValidationError("Delete the parent Conversation instead");
    if (conversation.name !== confirmedName) throw new ConversationConflictError("Conversation name changed; review the deletion confirmation again");
    return conversation;
  }

  /** Private control transport only. Managed work must be fenced/stopped before archiving. */
  async deleteConversation(conversationId: string, actorIdentityId: string, confirmedName: string): Promise<void> {
    return this.serializeConversation(conversationId, async () => {
      const conversation = await this.authorizeConversationDeletion(conversationId, actorIdentityId, confirmedName);
      if (!conversation) return;
      if ((await this.storage.getConversationLifecycle(conversationId))?.state !== "settled") throw new ConversationConflictError("Conversation must be safely archived before deletion");
      const claim = await this.storage.claimConversationDeletion(conversationId, actorIdentityId, confirmedName);
      if (!claim) throw new ConversationConflictError("Conversation or deletion authority changed; retry");
      this.notifyConversationUpdated(conversationId);
      await this.finishConversationDeletion(conversationId);
    });
  }

  async listPendingConversationDeletions(): Promise<string[]> { return this.storage.listPendingConversationDeletions(); }

  /** Retry only an already accepted durable intent; never initiates a new deletion. */
  async retryConversationDeletion(conversationId: string): Promise<void> {
    return this.serializeConversation(conversationId, () => this.finishConversationDeletion(conversationId));
  }

  private async finishConversationDeletion(conversationId: string): Promise<void> {
    const parent = await this.storage.getConversationMetadata(conversationId);
    if (!parent) return;
    if (!parent.deletionPending || parent.thread) throw new ConversationConflictError("No accepted deletion request");
    const claim = await this.storage.getConversationDeletionClaim(conversationId);
    if (!claim) throw new ConversationConflictError("Deletion claim unavailable");
    await this.options.beforeConversationDeletion?.(claim.conversationIds);
    if (claim.attachmentIds.length && !this.attachmentContentStore) throw new ConversationAttachmentStorageError("Image storage is unavailable");
    for (const id of claim.attachmentIds) await this.attachmentContentStore!.delete(id);
    await this.storage.completeConversationDeletion(conversationId);
    for (const id of claim.conversationIds) this.notifyConversationUpdated(id);
    for (const listeners of this.inboxListeners.values()) for (const listener of listeners) listener();
  }

  async updateConversation(conversationId: string, input: UpdateConversationInput, admit?: () => Promise<void>): Promise<ConversationMetadata> {
    return await this.serializeConversation(
      conversationId,
      () => this.updateConversationOnce(conversationId, input, admit),
    );
  }

  private async updateConversationOnce(conversationId: string, input: UpdateConversationInput, admit?: () => Promise<void>): Promise<ConversationMetadata> {
    if (!input || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
      throw new ConversationValidationError("actorIdentityId is required");
    }
    if (typeof input.name !== "string" || !input.name.trim()) {
      throw new ConversationValidationError("Conversation name must be a non-empty string");
    }
    const name = input.name.trim();
    if (name.length > 100) {
      throw new ConversationValidationError("Conversation name must be at most 100 characters");
    }
    const conversation = await this.getConversationMetadata(conversationId);
    const workspace = await this.getWorkspace(conversation.workspaceId);
    if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
    await this.assertConversationMutable(conversationId);
    await this.assertWorkspaceAdministrator(conversation.workspaceId, input.actorIdentityId);
    if (conversation.thread) throw new ConversationValidationError("Threads inherit parent Conversation administration");
    await admit?.();
    const updated = await this.storage.updateConversationName(conversationId, name);
    if (!updated) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    const event: ConversationEvent = {
      id: createResourceId("event"),
      type: "conversation.updated",
      conversationId,
      createdAt: new Date().toISOString(),
    };
    for (const listener of this.listeners.get(conversationId) ?? []) listener(event);
    return updated;
  }

  async updateConversationParticipants(
    conversationId: string,
    input: UpdateConversationParticipantsInput,
    admit?: () => Promise<void>,
  ): Promise<ConversationMetadata> {
    return await this.serializeConversation(
      conversationId,
      () => this.updateConversationParticipantsOnce(conversationId, input, admit),
    );
  }

  private async updateConversationParticipantsOnce(
    conversationId: string,
    input: UpdateConversationParticipantsInput,
    admit?: () => Promise<void>,
  ): Promise<ConversationMetadata> {
    if (!input || typeof input.actorIdentityId !== "string" || !input.actorIdentityId.trim()) {
      throw new ConversationValidationError("actorIdentityId is required");
    }
    if (!Array.isArray(input.participantIds)) {
      throw new ConversationValidationError("participantIds must be an array");
    }
    if (!Number.isSafeInteger(input.expectedRosterRevision) || input.expectedRosterRevision < 1) {
      throw new ConversationValidationError("expectedRosterRevision must be a positive integer");
    }
    const conversation = await this.getConversationMetadata(conversationId);
    const workspace = await this.getWorkspace(conversation.workspaceId);
    if (workspace.status !== "active") throw new ConversationValidationError("Workspace is archived");
    await this.assertConversationMutable(conversationId);
    await this.assertWorkspaceAdministrator(conversation.workspaceId, input.actorIdentityId);
    if (!input.participantIds.includes(input.actorIdentityId)) {
      throw new ConversationValidationError("Conversation participants must include the acting human");
    }
    if (conversation.thread) throw new ConversationValidationError("Threads inherit the parent Conversation roster");
    const participants = await this.resolveActiveParticipants(
      conversation.workspaceId,
      input.participantIds,
    );
    const updatedAt = new Date().toISOString();
    await admit?.();
    const result = await this.storage.replaceConversationParticipants(
      conversationId,
      participants,
      input.expectedRosterRevision,
      updatedAt,
    );
    if (!result) throw new ConversationConflictError("Conversation roster changed; reload and retry");
    const event: ConversationEvent = {
      id: createResourceId("event"),
      type: "roster.updated",
      conversationId,
      rosterRevision: result.conversation.rosterRevision,
      createdAt: updatedAt,
    };
    for (const listener of this.listeners.get(conversationId) ?? []) listener(event);
    return result.conversation;
  }

  async getConversation(conversationId: string): Promise<Conversation> {
    const conversation = await this.storage.getConversation(conversationId);
    if (!conversation && await this.storage.getConversationDeletionReceipt(conversationId)) throw new ConversationGoneError("This Conversation has been permanently deleted");
    if (!conversation) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    return conversation;
  }

  async getConversationMetadata(conversationId: string): Promise<ConversationMetadata> {
    const conversation = await this.storage.getConversationMetadata(conversationId);
    if (!conversation && await this.storage.getConversationDeletionReceipt(conversationId)) throw new ConversationGoneError("This Conversation has been permanently deleted");
    if (!conversation) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    return conversation;
  }

  /** Public collaboration progress, including the retirement floor after roster removal. */
  async getCursor(conversationId: string, participantId: string): Promise<number> {
    const conversation = await this.getConversationMetadata(conversationId);
    if (!conversation.participants.some((participant) => participant.id === participantId)) {
      throw new ConversationValidationError("Participant is not in this Conversation");
    }
    return this.storage.getCursor(conversationId, participantId);
  }

  /** Authenticated control invokes this through its service-token-only transport. */
  async deliveryOperation(conversationId: string, input: Record<string, unknown>): Promise<DeliveryResult> {
    return this.withConversationMessageAdmission(conversationId, () => this.serializeConversation(conversationId, async () => {
      if (typeof input.actorId !== "string" || !["authorize", "list", "mutate", "create", "read", "claim", "settle", "recoverMessage"].includes(String(input.operation))
        || Object.keys(input).some(key => !["actorId", "operation", "messageId", "expectedRevision", "mutation", "body", "requestId", "participantId", "targetToken", "pendingMessage", "phase", "reason", "recover"].includes(key)))
        throw new ConversationValidationError("Invalid delivery operation");
      const conversation = await this.getConversation(conversationId);
      if (!conversation.participants.some(p => p.id === input.actorId && p.type === "human" && p.status !== "disabled"))
        return { error: { code: "forbidden" } };
      try { await this.assertActiveWorkspaceIdentity(conversation, input.actorId); }
      catch { return { error: { code: "forbidden" } }; }
      if (["mutate", "create", "claim"].includes(String(input.operation))) {
        try { await this.assertConversationMutable(conversationId); }
        catch { return { error: { code: "sealed" } }; }
      }
      let changed = false;
      let result: DeliveryResult;
      try { result = await performDeliveryOperation(this.storage, conversation, input.actorId, input, () => { changed = true; }); }
      catch (error) {
        if (error instanceof Error && /^Invalid /.test(error.message)) throw new ConversationValidationError(error.message);
        throw error;
      }
      if (changed) { this.notifyConversationUpdated(conversationId); await this.invalidateInbox(conversationId).catch(() => undefined); }
      // Withhold viewer data if access changed while persistence was in flight.
      try {
        const current = await this.getConversationMetadata(conversationId);
        if (!current.participants.some(p => p.id === input.actorId && p.type === "human" && p.status !== "disabled")) return { error: { code: "forbidden" } };
        await this.assertActiveWorkspaceIdentity(conversation, input.actorId);
      } catch { return { error: { code: "forbidden" } }; }
      return result;
    }));
  }

  /** Internal agent-host read-set admission; browser authorship must not call this. */
  async admitMessageContext(conversationId: string, input: unknown): Promise<boolean> {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => key !== "messages"))
      throw new ConversationValidationError("Invalid message admission");
    const messages = (input as { messages?: unknown }).messages;
    if (!Array.isArray(messages) || messages.length > 1000 || messages.some(message => !message || typeof message !== "object"
      || Array.isArray(message) || Object.keys(message).some(key => !["messageId", "revision"].includes(key))
      || typeof message.messageId !== "string" || !message.messageId || message.messageId.length > 200
      || !Number.isSafeInteger(message.revision) || message.revision < 1))
      throw new ConversationValidationError("Invalid message admission");
    await this.getConversationMetadata(conversationId);
    return this.storage.admitMessages(messages.map(message => ({ conversationId, messageId: message.messageId as string, revision: message.revision as number })));
  }

  async listMessages(conversationId: string, options: MessageListOptions = {}): Promise<ConversationMessage[]> {
    if (options.afterSequence !== undefined && options.beforeSequence !== undefined) {
      throw new ConversationValidationError("afterSequence and beforeSequence cannot be combined");
    }
    for (const [name, value] of Object.entries(options)) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < (name === "limit" ? 1 : 0))) {
        throw new ConversationValidationError(`${name} must be a ${name === "limit" ? "positive" : "non-negative"} integer`);
      }
    }
    if (options.limit !== undefined && options.limit > 1_000) {
      throw new ConversationValidationError("limit must not exceed 1000");
    }
    const messages = await this.storage.listMessages(conversationId, options);
    if (!messages) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    return messages;
  }

  private async assertConversationMutable(conversationId: string): Promise<void> {
    if ((await this.storage.getConversationMetadata(conversationId))?.thread?.task?.closedAt) throw new ConversationValidationError("Focused task thread is closed");
    if ((await this.storage.getConversationLifecycle(conversationId))?.state === "settled") {
      throw new ConversationValidationError("Settled Conversations are frozen; reopen before making changes");
    }
  }

  private async assertActiveWorkspaceIdentity(conversation: Conversation, identityId: string): Promise<void> {
    const [identity, member] = await Promise.all([
      this.storage.getIdentity(identityId),
      this.storage.getWorkspaceMember(conversation.workspaceId, identityId),
    ]);
    if (!identity || identity.status !== "active" || !member || member.status !== "active") {
      throw new ConversationValidationError(`Identity is not active in the Conversation Workspace: ${identityId}`);
    }
  }

  /** Trusted admission is a repeatable guard: queue-entry checks are provisional; the final pre-write check admits the effect. */
  async createMessage(
    conversationId: string,
    input: CreateMessageInput,
    idempotencyKey?: string,
    admit?: () => Promise<void>,
  ): Promise<ConversationMessage> {
    return this.withConversationMessageAdmission(conversationId, () => this.serializeConversation(
      conversationId,
      () => this.createMessageOnce(conversationId, input, idempotencyKey, admit),
    ));
  }

  private async createMessageOnce(
    conversationId: string,
    input: CreateMessageInput,
    idempotencyKey?: string,
    admit?: () => Promise<void>,
    nativeWorkspaceId?: string,
  ): Promise<ConversationMessage> {
    await admit?.();
    const validatedKey = validateIdempotencyKey(idempotencyKey);
    if (input?.id !== undefined && (!isResourceId(input.id, "message") || validatedKey === undefined)) {
      throw new ConversationValidationError("A caller-stable message ID requires a valid message ID and idempotency key");
    }
    if (input?.authoredInvocationId !== undefined && (typeof input.authoredInvocationId !== "string"
      || !input.authoredInvocationId.trim() || input.authoredInvocationId.length > 128)) {
      throw new ConversationValidationError("Invalid authored invocation reference");
    }
    if (input?.authoredSkill !== undefined) {
      const s = input.authoredSkill;
      if (!input.authoredInvocationId || !s || typeof s.name !== "string" || !s.name.trim() || s.name.length > 1000
        || typeof s.documentId !== "string" || !s.documentId.trim() || s.documentId.length > 200
        || (s.source !== "workspace" && s.source !== "channel") || !Number.isSafeInteger(s.revision) || s.revision < 1
        || Object.keys(s).some(key => !["name", "documentId", "source", "revision"].includes(key))) {
        throw new ConversationValidationError("Invalid authored skill metadata");
      }
    }
    const conversation = await this.storage.getConversation(conversationId);
    if (!conversation) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    await this.assertConversationMutable(conversationId);
    if (!input || typeof input.participantId !== "string" || !input.participantId.trim()) {
      throw new ConversationValidationError("participantId must be a non-empty string");
    }
    const participantId = input.participantId.trim();
    if (nativeWorkspaceId !== undefined && (conversation.workspaceId !== nativeWorkspaceId || !await this.approvedAgent(nativeWorkspaceId, participantId)))
      throw new ConversationValidationError("Approved Workspace agent required");
    if (nativeWorkspaceId === undefined && !conversation.participants.some((participant) => participant.id === participantId)) {
      throw new ConversationValidationError(`Participant is not in conversation: ${participantId}`);
    }
    await this.assertActiveWorkspaceIdentity(conversation, participantId);
    const attachmentIds = validateAttachmentIds(input.attachmentIds);
    if (typeof input.body !== "string" || (!input.body.trim() && attachmentIds.length === 0)) {
      throw new ConversationValidationError("body or at least one attachment is required");
    }
    if (Buffer.byteLength(input.body, "utf8") > 64 * 1024) {
      throw new ConversationValidationError("body exceeds 64 KiB");
    }
    if (input.replyTo !== undefined && !conversation.messages.some((message) => message.id === input.replyTo)) {
      throw new ConversationValidationError(`Reply message is not in conversation: ${input.replyTo}`);
    }

    const to = resolveMessageTargets(conversation, input);
    await Promise.all(to.filter((target) => target !== "@conversation").map(
      (target) => this.assertActiveWorkspaceIdentity(conversation, target),
    ));
    const attachmentRecords = await Promise.all(attachmentIds.map((id) => this.storage.getAttachment(conversationId, id)));
    if (attachmentRecords.some((attachment) => !attachment
      || (attachment.status !== "staged" && !(validatedKey !== undefined && attachment.status === "attached"))
      || attachment.uploaderIdentityId !== participantId)) {
      throw new ConversationValidationError("One or more attachments are unavailable");
    }
    if (attachmentRecords.reduce((size, attachment) => size + (attachment?.size ?? 0), 0) > MAX_MESSAGE_ATTACHMENT_BYTES) {
      throw new ConversationPayloadTooLargeError("Combined image attachments are too large");
    }
    const pendingMessage: NewConversationMessage = {
      id: input.id ?? createResourceId("message"),
      ...(input.authoredInvocationId !== undefined ? { authoredInvocationId: input.authoredInvocationId } : {}),
      ...(input.authoredSkill !== undefined ? { authoredSkill: { ...input.authoredSkill } } : {}),
      ...(!input.authoredInvocationId && !input.authoredSkill
        && conversation.participants.some(participant => participant.id === participantId && participant.type === "human")
        ? { delivery: { revision: 1, kind: "queued" as const, state: "pending" as const, editable: false } } : {}),
      conversationId,
      participantId,
      to,
      body: input.body,
      replyTo: input.replyTo,
      createdAt: new Date().toISOString(),
      attachments: attachmentRecords.map((attachment) => publicAttachment(attachment!)),
    };
    let result: MessageCommitResult;
    try {
      await admit?.();
      result = validatedKey === undefined
        ? { message: await this.storage.appendMessage(pendingMessage, attachmentIds), outcome: "created" as const }
        : nativeWorkspaceId !== undefined ? await this.storage.commitAgentMessage(pendingMessage, validatedKey,
            requestFingerprint({ participantId, body: input.body, to, replyTo: input.replyTo, attachmentIds: [] }), nativeWorkspaceId)
        : await this.storage.commitMessage(
            pendingMessage,
            validatedKey,
            requestFingerprint({ id: input.id, authoredInvocationId: input.authoredInvocationId, authoredSkill: input.authoredSkill, participantId, body: input.body, to, replyTo: input.replyTo, attachmentIds }),
            attachmentIds,
          );
    } catch (error) {
      if (error instanceof ConversationMessageIdConflictError) {
        throw new ConversationConflictError("Message ID is already in use");
      }
      if (error instanceof ConversationAttachmentUnavailableError) {
        throw new ConversationValidationError("One or more attachments are unavailable");
      }
      throw error;
    }
    if (result.outcome === "conflict") {
      throw new ConversationConflictError("idempotency key was already used with a different payload");
    }
    const message = result.message;
    if (result.outcome === "created") {
      const event: ConversationEvent = {
        id: createResourceId("event"),
        type: "message.created",
        conversationId,
        message: { ...message, to: [...message.to] },
        createdAt: new Date().toISOString(),
      };
      for (const listener of this.listeners.get(conversationId) ?? []) listener(event);
    }
    if (result.outcome === "created") {
      await this.notifyThreadParent(conversationId);
      await this.invalidateInbox(conversationId).catch(() => undefined);
    }
    return { ...message, to: [...message.to] };
  }

  async createResponse(
    conversationId: string,
    input: CreateResponseInput,
  ): Promise<ResponseResult> {
    return this.withConversationMessageAdmission(conversationId, () => this.serializeConversation(
      conversationId,
      () => this.createResponseOnce(conversationId, input),
    ));
  }

  private async createResponseOnce(
    conversationId: string,
    input: CreateResponseInput,
  ): Promise<ResponseResult> {
    const conversation = await this.storage.getConversation(conversationId);
    if (!conversation) throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
    await this.assertConversationMutable(conversationId);
    if (!input || typeof input.participantId !== "string" || !input.participantId.trim()) {
      throw new ConversationValidationError("participantId must be a non-empty string");
    }
    const participant = conversation.participants.find((candidate) => candidate.id === input.participantId);
    if (!participant) {
      throw new ConversationValidationError(`Participant is not in conversation: ${input.participantId}`);
    }
    await this.assertActiveWorkspaceIdentity(conversation, participant.id);
    if (participant.type !== "agent" && participant.type !== "service") {
      throw new ConversationValidationError("responses must be authored by an agent or service");
    }
    if (typeof input.body !== "string" || !input.body.trim()) {
      throw new ConversationValidationError("body must be a non-empty string");
    }
    if (Buffer.byteLength(input.body, "utf8") > 64 * 1024) {
      throw new ConversationValidationError("body exceeds 64 KiB");
    }
    if (typeof input.triggerMessageId !== "string" || !input.triggerMessageId.trim()) {
      throw new ConversationValidationError("triggerMessageId must be a non-empty string");
    }
    if (!Number.isInteger(input.triggerSequence) || input.triggerSequence < 1) {
      throw new ConversationValidationError("triggerSequence must be a positive integer");
    }
    const trigger = conversation.messages.find((message) => message.id === input.triggerMessageId);
    if (!trigger || trigger.sequence !== input.triggerSequence) {
      throw new ConversationValidationError("trigger message and sequence do not match this conversation");
    }

    const to = resolveMessageTargets(conversation, { participantId: input.participantId, body: input.body });
    await Promise.all(to.filter((target) => target !== "@conversation").map(
      (target) => this.assertActiveWorkspaceIdentity(conversation, target),
    ));
    const result = await this.storage.commitResponse(
      {
        id: createResourceId("message"),
        conversationId,
        participantId: input.participantId,
        to,
        body: input.body,
        replyTo: trigger.id,
        createdAt: new Date().toISOString(),
      },
      trigger.sequence,
    ).catch((error) => {
      if (error instanceof ConversationResponseRetiredError) {
        throw new ConversationConflictError("Thread request was retired; a new response cannot be committed");
      }
      throw error;
    });
    if (result.created) {
      const event: ConversationEvent = {
        id: createResourceId("event"),
        type: "message.created",
        conversationId,
        message: { ...result.message, to: [...result.message.to] },
        createdAt: new Date().toISOString(),
      };
      for (const listener of this.listeners.get(conversationId) ?? []) listener(event);
    }
    if (result.created) {
      await this.notifyThreadParent(conversationId);
      await this.invalidateInbox(conversationId).catch(() => undefined);
    }
    return { message: { ...result.message, to: [...result.message.to] }, created: result.created };
  }

  async subscribe(conversationId: string, listener: EventListener): Promise<() => void> {
    return this.subscribeMany([conversationId], listener);
  }

  async subscribeMany(conversationIds: readonly string[], listener: EventListener): Promise<() => void> {
    const subscriptions: Array<{ conversationId: string; conversationListeners: Set<EventListener>; listener: EventListener }> = [];
    let subscribed = true;
    const unsubscribe = () => {
      if (!subscribed) return;
      subscribed = false;
      for (const { conversationId, conversationListeners, listener: subscribedListener } of subscriptions) {
        conversationListeners.delete(subscribedListener);
        if (conversationListeners.size === 0) this.listeners.delete(conversationId);
      }
    };
    try {
      for (const conversationId of [...new Set(conversationIds)]) {
        if (!(await this.storage.getConversation(conversationId))) {
          throw new ConversationNotFoundError(`Conversation not found: ${conversationId}`);
        }
        const conversationListeners = this.listeners.get(conversationId) ?? new Set<EventListener>();
        conversationListeners.add(listener);
        this.listeners.set(conversationId, conversationListeners);
        subscriptions.push({ conversationId, conversationListeners, listener });
        const origin = (await this.storage.getConversationMetadata(conversationId))?.thread;
        if (origin) {
          const parentListener: EventListener = (event) => {
            if (event.type !== "message.created") listener({ ...event, conversationId });
          };
          const parentListeners = this.listeners.get(origin.parentConversationId) ?? new Set<EventListener>();
          parentListeners.add(parentListener);
          this.listeners.set(origin.parentConversationId, parentListeners);
          subscriptions.push({ conversationId: origin.parentConversationId, conversationListeners: parentListeners, listener: parentListener });
        }
      }
      return unsubscribe;
    } catch (error) {
      unsubscribe();
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.storage.close?.();
  }
}
