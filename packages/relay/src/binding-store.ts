import { localExecutionHost, runtimeForBinding, sameExecutionTarget, type ExecutionHostPort, type ExecutionTarget } from "./execution-host.ts";
import { MemorySessionMarkers, type SessionMarkerActivation, type SessionMarkerStore } from "./session-markers.ts";
import type { PendingMessageBatch } from "./message-batches.ts";
import { createResourceId, type ConversationClient } from "@minu/channels-core";
import { randomUUID } from "node:crypto";
import { getManagedRuntimeSession, resumeManagedRuntimeSession } from "./managed-sessions.ts";
import { runtimeOperationTimeoutMs } from "./relay.ts";
import type { ConversationPreset, ConversationCreationSetup, ConversationSettings } from "./conversation-presets.ts";
import type { AuthoredContextSnapshot } from "./authored-context.ts";
import { prepareLinkedAuthoredInvocationTurn } from "./authored-invocation-delivery.ts";
import { invocationDocumentMatches, invocationTargetMatches, type AuthoredInvocationMessageLink, type AuthoredSkillInvocation } from "./authored-invocations.ts";
import type { WorkspaceComposition } from "./workspace-presets.ts";
import { reviseAccountLibraryItem, type AccountLibraryItem, type AccountLibraryMutation } from "./account-library.ts";
import { reviseAuthoredDocument, prepareAuthoredDocumentCreation, type AuthoredDocument, type AuthoredDocumentMutation, type AuthoredDocumentRevision } from "./authored-documents.ts";
import type {
  AgentConversationBinding,
  AgentRuntimePort,
  DeliveryDeadLetterInput,
  DeliveryDeadLetterReason,
  RelayCursorStore,
  TurnFailureCauseCategory,
  TurnFailureDeliveryInput,
  TurnFailureDeliveryOutcome,
  TurnFailureDiagnosticInput,
  TurnFailureRemediationCode,
  RuntimeSessionContextMode,
  WakePolicy,
} from "./relay.ts";

export interface RuntimeModelRef {
  provider: string;
  id: string;
}

export const DEFAULT_HANDOFF_SUMMARY_TOKENS = 4_000;
export const DEFAULT_RECENT_CONTEXT_TOKENS = 8_000;
export const DEFAULT_RECENT_CONTEXT_MESSAGES = 50;

async function withRuntimeTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface LocalWorkspaceConfig {
  workspaceId: string;
  rootUri: string;
  notesFolderId?: string;
  /** Undefined means no automatic sleep for this Workspace. */
  idleSleepTimeoutMs?: number;
  /** Zero means indefinite; omission uses the standard turn timeout. */
  turnTimeoutMs?: number;
  runtimeModelPolicies?: Record<string, RuntimeModelRef[]>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceAgentConfig {
  id: string;
  workspaceId: string;
  agentIdentityId: string;
  personaRef?: string;
  personaPrompt?: string;
  runtimeAdapter?: string;
  modelProvider?: string;
  modelId?: string;
  reasoningLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  skillIds?: string[];
  /** Account references retained from a template; session resolution is a separate capability. */
  accountSkills?: { ownerIdentityId: string; skillIds: string[] };
  workspaceSkillIds?: string[];
  /** Maximum ephemeral Conversation-derived handoff brief for a newly created Runtime session. */
  handoffSummaryTokens?: number;
  /** Maximum recent Conversation context sent on each Runtime turn. */
  recentContextTokens?: number;
  /** Maximum number of recent Conversation messages considered for each Runtime turn. */
  recentContextMessages?: number;
  status: "active" | "disabled";
  createdAt: string;
  updatedAt: string;
}

export type ConversationAgentBindingState = "connected" | "sleeping" | "waking" | "offline" | "replacing" | "stopping" | "paused" | "disabled";

export interface ConversationAgentBindingRecord extends ExecutionTarget {
  id: string;
  workspaceAgentConfigId: string;
  workspaceId: string;
  conversationId: string;
  agentIdentityId: string;
  /** Runtime-managed stable id when runtimeOwnerId is present; otherwise a legacy adapter id. */
  runtimeSessionId: string;
  /** Stable opaque owner scope for Runtime-managed sessions. */
  runtimeOwnerId?: string;
  generation: number;
  state: ConversationAgentBindingState;
  wakePolicy: WakePolicy;
  leaseOwner?: string;
  leaseExpiresAt?: string;
  lastVerifiedAt?: string;
  lastActiveAt?: string;
  sleptAt?: string;
  wakeRequestedAt?: string;
  managedSessionMissingAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type RuntimeSessionHistoryMapping = "managed" | "legacy_unmapped";
export type RuntimeSessionHistoryState = "active" | "retired";
export type RuntimeSessionHistoryOrigin = "started" | "resumed" | "forked" | "restored" | "attached" | "migrated";
export type RuntimeSessionRetirementReason = "replaced" | "stopped" | "disabled" | "conversation_retired" | "recovered";
export type RuntimeSessionCleanupAction = "none" | "suspend" | "destroy";
export type RuntimeSessionCleanupStatus = "not_required" | "pending" | "succeeded" | "failed" | "unknown";
export type RuntimeSessionRetentionStatus = "retained" | "destroy_pending" | "destroyed";
export type RuntimeSessionCleanupErrorCategory =
  | "runtime_unavailable"
  | "session_unavailable"
  | "operation_unsupported"
  | "operation_failed";

export interface RuntimeSessionActivation {
  sessionMarker?: SessionMarkerActivation;
  /** Native delegation declarations are fixed at Runtime session creation. */
  nativeTaskToolVersion?: number;
  origin?: RuntimeSessionHistoryOrigin;
  conversationSequence?: number;
  contextMode?: RuntimeSessionContextMode;
  authoredContext?: AuthoredContextSnapshot;
}

/** Private activation metadata. Legacy native ids are intentionally not copied into this history. */
export interface RuntimeSessionHistoryRecord {
  nativeTaskToolVersion?: number;
  id: string;
  workspaceId: string;
  conversationId: string;
  agentIdentityId: string;
  workspaceAgentConfigId: string;
  bindingId: string;
  bindingGeneration: number;
  runtimeAdapter: string;
  managedSessionId?: string;
  runtimeOwnerId?: string;
  /** Exact legacy binding reference; never passed to owner-scoped Runtime-managed operations. */
  legacyRuntimeSessionRef?: string;
  mapping: RuntimeSessionHistoryMapping;
  state: RuntimeSessionHistoryState;
  origin: RuntimeSessionHistoryOrigin;
  contextMode: RuntimeSessionContextMode;
  authoredContext?: AuthoredContextSnapshot;
  conversationSequenceAtActivation?: number;
  conversationSequenceAtRetirement?: number;
  activatedAt: string;
  retiredAt?: string;
  retirementReason?: RuntimeSessionRetirementReason;
  cleanupAction: RuntimeSessionCleanupAction;
  cleanupStatus: RuntimeSessionCleanupStatus;
  retentionStatus: RuntimeSessionRetentionStatus;
  cleanupAttemptCount: number;
  lastCleanupAttemptAt?: string;
  lastObservedRuntimeStatus?: "idle" | "working" | "offline" | "unknown";
  lastVerifiedAt?: string;
  lastCleanupErrorCategory?: RuntimeSessionCleanupErrorCategory;
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeSessionCleanupAttempt {
  bindingId: string;
  bindingGeneration: number;
  outcome: "succeeded" | "failed";
  attemptedAt: string;
  observedRuntimeStatus: "idle" | "working" | "offline" | "unknown";
  errorCategory?: RuntimeSessionCleanupErrorCategory;
  retentionOutcome?: "retained" | "destroyed";
  /** Normalize legacy automatic-destroy intents to non-destructive retirement. */
  cleanupAction?: "suspend";
}

export interface DeliveryDeadLetterRecord {
  conversationId: string;
  participantId: string;
  triggerMessageId: string;
  triggerSequence: number;
  reason: DeliveryDeadLetterReason;
  createdAt: string;
  updatedAt: string;
}

export interface TurnFailureDiagnosticRecord {
  conversationId: string;
  participantId: string;
  triggerMessageId: string;
  triggerSequence: number;
  bindingId?: string;
  bindingGeneration?: number;
  startedAt: string;
  failedAt: string;
  elapsedMs: number;
  attemptCount: number;
  causeCategory: TurnFailureCauseCategory;
  deliveryOutcome: TurnFailureDeliveryOutcome;
  remediationCode: TurnFailureRemediationCode;
  createdAt: string;
  updatedAt: string;
}

/** Private, Workspace-relative Conversation working-folder configuration. */
export interface ConversationWorkingFolder {
  workspaceId: string;
  conversationId: string;
  relativePath: string;
  position: number;
  primary: boolean;
}

export interface RelayBindingStore extends RelayCursorStore, SessionMarkerStore {
  reserveWorkspaceComposition(record: WorkspaceComposition): Promise<WorkspaceComposition>;
  getWorkspaceComposition(owner: string, requestId: string): Promise<WorkspaceComposition | undefined>;
  listWorkspaceCompositions(owner: string): Promise<WorkspaceComposition[]>;
  completeWorkspaceComposition(owner: string, requestId: string): Promise<void>;
  createAccountLibraryItem(item: AccountLibraryItem): Promise<AccountLibraryItem | undefined>;
  getAccountLibraryItem(ownerIdentityId: string, itemId: string): Promise<AccountLibraryItem | undefined>;
  listAccountLibraryItems(ownerIdentityId: string): Promise<AccountLibraryItem[]>;
  mutateAccountLibraryItem(ownerIdentityId: string, itemId: string, mutation: AccountLibraryMutation): Promise<AccountLibraryItem | undefined>;
  listAccountLibraryVersions(ownerIdentityId: string, itemId: string): Promise<AccountLibraryItem[]>;
  getConversationSettings(workspaceId: string, conversationId: string): Promise<ConversationSettings | undefined>;
  putConversationSettings(settings: ConversationSettings, expectedRevision: number): Promise<boolean>;
  listConversationPresets(workspaceId: string): Promise<ConversationPreset[]>;
  putConversationPreset(preset: ConversationPreset, expectedRevision: number | null): Promise<boolean>;
  deleteConversationPreset(workspaceId: string, presetId: string, expectedRevision: number): Promise<boolean>;
  getConversationCreationSetup(workspaceId: string, conversationId: string): Promise<ConversationCreationSetup | undefined>;
  /** Insert once; retries return the original immutable snapshot. */
  putConversationCreationSetup(setup: ConversationCreationSetup): Promise<ConversationCreationSetup>;
  getAuthoredInvocationMessageLink(invocationId: string): Promise<AuthoredInvocationMessageLink | undefined>;
  reserveAuthoredInvocationMessageLink(link: AuthoredInvocationMessageLink): Promise<AuthoredInvocationMessageLink | undefined>;
  getAuthoredSkillInvocationForMessage(conversationId: string, messageId: string): Promise<AuthoredSkillInvocation | undefined>;
  getAuthoredSkillInvocation(conversationId: string, actorIdentityId: string, requestId: string): Promise<AuthoredSkillInvocation | undefined>;
  reserveAuthoredSkillInvocation(invocation: AuthoredSkillInvocation): Promise<AuthoredSkillInvocation | undefined>;
  createAuthoredDocument(document: AuthoredDocument, commit?: boolean): Promise<AuthoredDocument | undefined>;
  getAuthoredDocument(workspaceId: string, documentId: string): Promise<AuthoredDocument | undefined>;
  listAuthoredDocuments(workspaceId: string): Promise<AuthoredDocument[]>;
  mutateAuthoredDocument(workspaceId: string, documentId: string, mutation: AuthoredDocumentMutation): Promise<AuthoredDocument | undefined>;
  listAuthoredDocumentRevisions(workspaceId: string, documentId: string): Promise<AuthoredDocumentRevision[]>;
  createWorkspaceConfig(config: LocalWorkspaceConfig): Promise<boolean>;
  createAgentConfig(config: WorkspaceAgentConfig): Promise<boolean>;
  putWorkspaceConfig(config: LocalWorkspaceConfig): Promise<LocalWorkspaceConfig>;
  getWorkspaceConfig(workspaceId: string): Promise<LocalWorkspaceConfig | undefined>;
  getConversationWorkingFolders(workspaceId: string, conversationId: string): Promise<ConversationWorkingFolder[]>;
  /** Prepare a creation snapshot's folders once, preserving subsequent edits across retries. */
  initializeConversationWorkingFolders(workspaceId: string, conversationId: string, folders: readonly ConversationWorkingFolder[]): Promise<void>;
  replaceConversationWorkingFolders(
    workspaceId: string,
    conversationId: string,
    folders: readonly ConversationWorkingFolder[],
  ): Promise<ConversationWorkingFolder[]>;
  putAgentConfig(config: WorkspaceAgentConfig): Promise<WorkspaceAgentConfig>;
  getAgentConfig(configId: string): Promise<WorkspaceAgentConfig | undefined>;
  getWorkspaceAgentConfig(
    workspaceId: string,
    agentIdentityId: string,
  ): Promise<WorkspaceAgentConfig | undefined>;
  listWorkspaceAgentConfigs(workspaceId: string): Promise<WorkspaceAgentConfig[]>;
  getOrCreateRuntimeOwnerId(): Promise<string>;
  putBinding(
    binding: ConversationAgentBindingRecord,
    activation?: RuntimeSessionActivation,
  ): Promise<ConversationAgentBindingRecord>;
  getBinding(bindingId: string): Promise<ConversationAgentBindingRecord | undefined>;
  deleteBinding(bindingId: string): Promise<void>;
  /** Bounded current-resource lookup for read-only inspection; no lifecycle mutations. */
  getSessionInspectionRecords(workspaceId: string, conversationId: string, agentIdentityId: string): Promise<{ bindings: ConversationAgentBindingRecord[]; activation?: RuntimeSessionHistoryRecord }>;
  listSessionHistory(conversationId: string, agentIdentityId?: string): Promise<RuntimeSessionHistoryRecord[]>;
  listPendingSessionCleanups(limit: number): Promise<RuntimeSessionHistoryRecord[]>;
  recordSessionCleanupAttempt(input: RuntimeSessionCleanupAttempt): Promise<void>;
  listConversationBindings(conversationId: string): Promise<ConversationAgentBindingRecord[]>;
  listWorkspaceBindings(workspaceId: string): Promise<ConversationAgentBindingRecord[]>;
  acquireBindingLease(
    bindingId: string,
    leaseOwner: string,
    now: string,
    leaseExpiresAt: string,
    expected?: Pick<ConversationAgentBindingRecord, "generation" | "state">,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  renewBindingLease(
    bindingId: string,
    generation: number,
    leaseOwner: string,
    now: string,
    leaseExpiresAt: string,
  ): Promise<boolean>;
  releaseBindingLease(bindingId: string, generation: number, leaseOwner: string): Promise<void>;
  updateBindingState(
    bindingId: string,
    generation: number,
    leaseOwner: string,
    state: ConversationAgentBindingState,
    lastVerifiedAt: string | undefined,
    updatedAt: string,
    expectedState?: ConversationAgentBindingState,
    lifecycle?: {
      lastActiveAt?: string | null;
      sleptAt?: string | null;
      wakeRequestedAt?: string | null;
      managedSessionMissingAt?: string | null;
    },
  ): Promise<ConversationAgentBindingRecord | undefined>;
  replaceBindingSession(
    bindingId: string,
    expectedGeneration: number,
    runtimeAdapter: string,
    runtimeSessionId: string,
    updatedAt: string,
    runtimeOwnerId?: string,
    activation?: RuntimeSessionActivation,
    recoveryLeaseOwner?: string,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  /** Reserve the existing stopping fence for one recovery owner, without admitting delivery. */
  beginBindingRecovery(
    bindingId: string, expectedGeneration: number,
    expectedState: Exclude<ConversationAgentBindingState, "disabled">,
    leaseOwner: string, now: string, leaseExpiresAt: string,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  /** Commit the stop boundary and release recovery ownership with the completed state transition. */
  completeBindingRecovery(
    bindingId: string, expectedGeneration: number, leaseOwner: string,
    conversationSequence: number, state: "paused" | "replacing", now: string,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  beginStopBinding(
    bindingId: string,
    expectedGeneration: number,
    expectedState: Extract<ConversationAgentBindingState, "connected" | "sleeping" | "waking" | "offline" | "replacing" | "paused">,
    updatedAt: string,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  /** Optional owner constraint is atomic with pause and cursor commit. Null requires
   * an unleased binding; a named owner requires its connected, unexpired lease. */
  pauseBinding(
    bindingId: string,
    expectedGeneration: number,
    conversationSequence: number,
    updatedAt: string,
    expectedLeaseOwner?: string | null,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  disableBinding(
    bindingId: string,
    expectedGeneration: number,
    updatedAt: string,
  ): Promise<ConversationAgentBindingRecord | undefined>;
  recordTurnFailure(input: TurnFailureDiagnosticInput): Promise<void>;
  commitTurnFailureDelivery(input: TurnFailureDeliveryInput): Promise<void>;
  listTurnFailures(conversationId: string, limit: number): Promise<TurnFailureDiagnosticRecord[]>;
  commitDeliveryDeadLetter(input: DeliveryDeadLetterInput): Promise<void>;
  listDeliveryDeadLetters(conversationId: string, participantId: string): Promise<DeliveryDeadLetterRecord[]>;
  close?(): Promise<void> | void;
}

function validateRuntimeOwnerScope(runtimeOwnerId: string | undefined): void {
  if (runtimeOwnerId !== undefined && !runtimeOwnerId.trim()) {
    throw new Error("Runtime owner scope must not be empty");
  }
}

function copyWorkspaceConfig(config: LocalWorkspaceConfig): LocalWorkspaceConfig {
  return {
    ...config,
    runtimeModelPolicies: config.runtimeModelPolicies
      ? Object.fromEntries(Object.entries(config.runtimeModelPolicies).map(([adapter, models]) => [
        adapter,
        models.map((model) => ({ ...model })),
      ]))
      : undefined,
  };
}

function copyBinding(binding: ConversationAgentBindingRecord): ConversationAgentBindingRecord {
  return { ...binding };
}

function copyConversationWorkingFolder(folder: ConversationWorkingFolder): ConversationWorkingFolder {
  return { ...folder };
}

export function validateConversationWorkingFolders(
  workspaceId: string,
  conversationId: string,
  folders: readonly ConversationWorkingFolder[],
): void {
  if (folders.length > 16) throw new Error("A Conversation can have at most 16 working folders");
  const relativePaths = new Set<string>();
  const positions = new Set<number>();
  let primaryCount = 0;
  for (const folder of folders) {
    if (folder.workspaceId !== workspaceId || folder.conversationId !== conversationId) {
      throw new Error("Working folder does not belong to the requested Workspace and Conversation");
    }
    if (!folder.relativePath || folder.relativePath === ".") {
      throw new Error("Working folder must be a non-root relative path");
    }
    if (!Number.isSafeInteger(folder.position) || folder.position < 0) {
      throw new Error("Working folder position must be a non-negative integer");
    }
    if (relativePaths.has(folder.relativePath) || positions.has(folder.position)) {
      throw new Error("Working folders must have unique paths and positions");
    }
    relativePaths.add(folder.relativePath);
    positions.add(folder.position);
    if (folder.primary) primaryCount += 1;
  }
  if (folders.length > 0 && primaryCount !== 1) {
    throw new Error("Working folder configuration must have exactly one primary folder");
  }
}

export class InMemoryRelayBindingStore implements RelayBindingStore {
  private readonly currentConversationSettings = new Map<string, ConversationSettings>();
  async getConversationSettings(workspaceId: string, conversationId: string): Promise<ConversationSettings | undefined> {
    return structuredClone(this.currentConversationSettings.get(`${workspaceId}:${conversationId}`));
  }
  async putConversationSettings(settings: ConversationSettings, expectedRevision: number): Promise<boolean> {
    const key = `${settings.workspaceId}:${settings.conversationId}`;
    if ((this.currentConversationSettings.get(key)?.revision ?? 0) !== expectedRevision) return false;
    this.currentConversationSettings.set(key, structuredClone(settings));
    return true;
  }
  private readonly conversationPresets = new Map<string, ConversationPreset>();
  private readonly conversationSetups = new Map<string, ConversationCreationSetup>();

  async listConversationPresets(workspaceId: string): Promise<ConversationPreset[]> {
    return [...this.conversationPresets.values()].filter((preset) => preset.workspaceId === workspaceId)
      .map((preset) => structuredClone(preset));
  }

  async putConversationPreset(preset: ConversationPreset, expectedRevision: number | null): Promise<boolean> {
    const key = JSON.stringify([preset.workspaceId, preset.id]);
    if ((this.conversationPresets.get(key)?.revision ?? null) !== expectedRevision) return false;
    this.conversationPresets.set(key, structuredClone(preset));
    return true;
  }

  async deleteConversationPreset(workspaceId: string, presetId: string, expectedRevision: number): Promise<boolean> {
    const key = JSON.stringify([workspaceId, presetId]);
    if (this.conversationPresets.get(key)?.revision !== expectedRevision) return false;
    return this.conversationPresets.delete(key);
  }

  async getConversationCreationSetup(workspaceId: string, conversationId: string): Promise<ConversationCreationSetup | undefined> {
    const setup = this.conversationSetups.get(JSON.stringify([workspaceId, conversationId]));
    return setup ? structuredClone(setup) : undefined;
  }

  async putConversationCreationSetup(setup: ConversationCreationSetup): Promise<ConversationCreationSetup> {
    const key = JSON.stringify([setup.workspaceId, setup.conversationId]);
    if (!this.conversationSetups.has(key)) this.conversationSetups.set(key, structuredClone(setup));
    return structuredClone(this.conversationSetups.get(key)!);
  }

  private readonly authoredInvocations = new Map<string, AuthoredSkillInvocation>();
  private readonly authoredMessageLinks = new Map<string, AuthoredInvocationMessageLink>();

  async getAuthoredInvocationMessageLink(invocationId: string): Promise<AuthoredInvocationMessageLink | undefined> {
    const link = this.authoredMessageLinks.get(invocationId);
    return link ? { ...link } : undefined;
  }

  async reserveAuthoredInvocationMessageLink(link: AuthoredInvocationMessageLink): Promise<AuthoredInvocationMessageLink | undefined> {
    const existing = this.authoredMessageLinks.get(link.invocationId);
    if (existing) return { ...existing };
    if (![...this.authoredInvocations.values()].some(row => row.id === link.invocationId)
      || [...this.authoredMessageLinks.values()].some(row => row.messageId === link.messageId)) return undefined;
    this.authoredMessageLinks.set(link.invocationId, { ...link });
    return { ...link };
  }

  async getAuthoredSkillInvocationForMessage(conversationId: string, messageId: string): Promise<AuthoredSkillInvocation | undefined> {
    const link = [...this.authoredMessageLinks.values()].find(row => row.messageId === messageId);
    const invocation = link && [...this.authoredInvocations.values()].find(row => row.id === link.invocationId && row.conversationId === conversationId);
    return invocation ? structuredClone(invocation) : undefined;
  }
  private readonly workspaceCompositions = new Map<string, WorkspaceComposition>();
  async reserveWorkspaceComposition(record: WorkspaceComposition): Promise<WorkspaceComposition> {
    const key = JSON.stringify([record.ownerIdentityId, record.requestId]);
    if (!this.workspaceCompositions.has(key)) this.workspaceCompositions.set(key, structuredClone(record));
    return structuredClone(this.workspaceCompositions.get(key)!);
  }
  async getWorkspaceComposition(owner: string, requestId: string): Promise<WorkspaceComposition | undefined> {
    return structuredClone(this.workspaceCompositions.get(JSON.stringify([owner, requestId])));
  }
  async listWorkspaceCompositions(owner: string): Promise<WorkspaceComposition[]> {
    return structuredClone([...this.workspaceCompositions.values()].filter(record => record.ownerIdentityId === owner));
  }
  async completeWorkspaceComposition(owner: string, requestId: string): Promise<void> {
    const record = this.workspaceCompositions.get(JSON.stringify([owner, requestId]));
    if (record) record.state = "complete";
  }
  private readonly accountLibrary = new Map<string, AccountLibraryItem>();
  private readonly accountLibraryVersions = new Map<string, AccountLibraryItem[]>();

  async createAccountLibraryItem(item: AccountLibraryItem): Promise<AccountLibraryItem | undefined> {
    if (this.accountLibrary.has(item.id)) return undefined;
    this.accountLibrary.set(item.id, structuredClone(item));
    this.accountLibraryVersions.set(item.id, [structuredClone(item)]);
    return structuredClone(item);
  }

  async getAccountLibraryItem(ownerIdentityId: string, itemId: string): Promise<AccountLibraryItem | undefined> {
    const item = this.accountLibrary.get(itemId);
    return item?.ownerIdentityId === ownerIdentityId ? structuredClone(item) : undefined;
  }

  async listAccountLibraryItems(ownerIdentityId: string): Promise<AccountLibraryItem[]> {
    return structuredClone([...this.accountLibrary.values()].filter(item => item.ownerIdentityId === ownerIdentityId)
      .sort((a, b) => a.id.localeCompare(b.id)));
  }

  async mutateAccountLibraryItem(ownerIdentityId: string, itemId: string, mutation: AccountLibraryMutation): Promise<AccountLibraryItem | undefined> {
    const current = this.accountLibrary.get(itemId);
    if (current?.ownerIdentityId !== ownerIdentityId) return undefined;
    const next = reviseAccountLibraryItem(current, mutation);
    if (!next) return undefined;
    this.accountLibrary.set(itemId, structuredClone(next));
    this.accountLibraryVersions.get(itemId)!.push(structuredClone(next));
    return structuredClone(next);
  }

  async listAccountLibraryVersions(ownerIdentityId: string, itemId: string): Promise<AccountLibraryItem[]> {
    if (this.accountLibrary.get(itemId)?.ownerIdentityId !== ownerIdentityId) return [];
    return structuredClone(this.accountLibraryVersions.get(itemId) ?? []);
  }

  private readonly authoredDocuments = new Map<string, AuthoredDocument>();
  private readonly authoredRevisions = new Map<string, AuthoredDocumentRevision[]>();
  private readonly workspaceConfigs = new Map<string, LocalWorkspaceConfig>();
  private readonly conversationWorkingFolders = new Map<string, ConversationWorkingFolder[]>();
  private readonly agentConfigs = new Map<string, WorkspaceAgentConfig>();
  private readonly bindings = new Map<string, ConversationAgentBindingRecord>();
  private readonly sessionMarkers = new MemorySessionMarkers();
  putSessionMarker: SessionMarkerStore["putSessionMarker"] = record => this.sessionMarkers.putSessionMarker(record);
  finishSessionMarker: SessionMarkerStore["finishSessionMarker"] = (id, epoch, finish) => this.sessionMarkers.finishSessionMarker(id, epoch, finish);
  listSessionMarkers: SessionMarkerStore["listSessionMarkers"] = (id, query) => this.sessionMarkers.listSessionMarkers(id, query);
  deleteSessionMarkers: SessionMarkerStore["deleteSessionMarkers"] = id => this.sessionMarkers.deleteSessionMarkers(id);
  private readonly sessionHistory = new Map<string, RuntimeSessionHistoryRecord>();
  private runtimeOwnerId: string | undefined;
  private readonly cursors = new Map<string, number>();
  private readonly turnFailures = new Map<string, TurnFailureDiagnosticRecord>();
  /** Private recovery marker for a pending record evicted from the safe 100-row projection. */
  private readonly turnFailureFinalizationTombstones = new Set<string>();
  private readonly deliveryDeadLetters = new Map<string, DeliveryDeadLetterRecord>();

  async getAuthoredSkillInvocation(conversationId: string, actorIdentityId: string, requestId: string): Promise<AuthoredSkillInvocation | undefined> {
    const record = this.authoredInvocations.get(JSON.stringify([conversationId, actorIdentityId, requestId]));
    return record ? structuredClone(record) : undefined;
  }

  async reserveAuthoredSkillInvocation(invocation: AuthoredSkillInvocation): Promise<AuthoredSkillInvocation | undefined> {
    const key = JSON.stringify([invocation.conversationId, invocation.actorIdentityId, invocation.requestId]);
    const existing = this.authoredInvocations.get(key);
    if (existing) return structuredClone(existing);
    if (invocation.to != null && (!Array.isArray(invocation.to) || new Set(invocation.to).size !== invocation.to.length
      || invocation.to.some(id => typeof id !== "string" || !id.trim()))) return undefined;
    if ((!invocation.to && !invocation.targets.length) || new Set(invocation.targets.map(target => target.identityId)).size !== invocation.targets.length
      || !invocationDocumentMatches(invocation, this.authoredDocuments.get(invocation.documentId))) return undefined;
    const publication = this.authoredRevisions.get(invocation.documentId)?.find(row => row.revision === invocation.revision);
    if (!publication || publication.workspaceId !== invocation.workspaceId || publication.contentHash !== invocation.contentHash) return undefined;
    for (const target of invocation.to ? [] : invocation.targets) {
      if (!invocationTargetMatches(invocation, target, this.bindings.get(target.bindingId),
        this.sessionHistory.get(`${target.bindingId}\0${target.generation}`))) return undefined;
    }
    if ([...this.authoredInvocations.values()].some(row => row.id === invocation.id)) return undefined;
    this.authoredInvocations.set(key, structuredClone(invocation));
    return structuredClone(invocation);
  }

  async createAuthoredDocument(document: AuthoredDocument, commit = false): Promise<AuthoredDocument | undefined> {
    if (this.authoredDocuments.has(document.id) || (document.kind === "instructions"
      && [...this.authoredDocuments.values()].some((existing) => existing.kind === "instructions"
        && existing.workspaceId === document.workspaceId && existing.conversationId === document.conversationId))) {
      return undefined;
    }
    const next = prepareAuthoredDocumentCreation(document, commit);
    this.authoredDocuments.set(document.id, { ...next.document });
    if (next.publication) this.authoredRevisions.set(document.id, [next.publication]);
    return { ...next.document };
  }

  async getAuthoredDocument(workspaceId: string, documentId: string): Promise<AuthoredDocument | undefined> {
    const document = this.authoredDocuments.get(documentId);
    return document?.workspaceId === workspaceId ? { ...document } : undefined;
  }

  async listAuthoredDocuments(workspaceId: string): Promise<AuthoredDocument[]> {
    return [...this.authoredDocuments.values()].filter((document) => document.workspaceId === workspaceId)
      .sort((left, right) => left.id.localeCompare(right.id)).map((document) => ({ ...document }));
  }

  async mutateAuthoredDocument(
    workspaceId: string,
    documentId: string,
    mutation: AuthoredDocumentMutation,
  ): Promise<AuthoredDocument | undefined> {
    const current = this.authoredDocuments.get(documentId);
    if (current?.workspaceId !== workspaceId) return undefined;
    const next = reviseAuthoredDocument(current, mutation);
    if (!next) return undefined;
    this.authoredDocuments.set(documentId, next.document);
    if (next.publication) {
      const history = this.authoredRevisions.get(documentId) ?? [];
      this.authoredRevisions.set(documentId, [...history, next.publication]);
    }
    return { ...next.document };
  }

  async listAuthoredDocumentRevisions(workspaceId: string, documentId: string): Promise<AuthoredDocumentRevision[]> {
    if (this.authoredDocuments.get(documentId)?.workspaceId !== workspaceId) return [];
    return (this.authoredRevisions.get(documentId) ?? []).map((revision) => ({ ...revision }));
  }

  async putWorkspaceConfig(config: LocalWorkspaceConfig): Promise<LocalWorkspaceConfig> {
    this.workspaceConfigs.set(config.workspaceId, copyWorkspaceConfig(config));
    return copyWorkspaceConfig(config);
  }

  async getWorkspaceConfig(workspaceId: string): Promise<LocalWorkspaceConfig | undefined> {
    const config = this.workspaceConfigs.get(workspaceId);
    return config ? copyWorkspaceConfig(config) : undefined;
  }

  async getConversationWorkingFolders(
    workspaceId: string,
    conversationId: string,
  ): Promise<ConversationWorkingFolder[]> {
    return (this.conversationWorkingFolders.get(`${workspaceId}\0${conversationId}`) ?? [])
      .map(copyConversationWorkingFolder);
  }

  private readonly folderInitializations = new Map<string, Promise<void>>();
  async initializeConversationWorkingFolders(workspaceId: string, conversationId: string, folders: readonly ConversationWorkingFolder[]): Promise<void> {
    const key = `${workspaceId}\0${conversationId}`;
    const current = this.folderInitializations.get(key);
    if (current) return current;
    const initialization = (async () => {
      if (!await this.getConversationCreationSetup(workspaceId, conversationId)) throw new Error("Creation snapshot is required before preparing folders");
      await this.replaceConversationWorkingFolders(workspaceId, conversationId, folders);
    })();
    this.folderInitializations.set(key, initialization);
    try { await initialization; }
    catch (error) {
      if (this.folderInitializations.get(key) === initialization) this.folderInitializations.delete(key);
      throw error;
    }
  }

  async replaceConversationWorkingFolders(
    workspaceId: string,
    conversationId: string,
    folders: readonly ConversationWorkingFolder[],
  ): Promise<ConversationWorkingFolder[]> {
    validateConversationWorkingFolders(workspaceId, conversationId, folders);
    const replacement = folders.map(copyConversationWorkingFolder)
      .sort((left, right) => left.position - right.position);
    this.conversationWorkingFolders.set(`${workspaceId}\0${conversationId}`, replacement);
    return replacement.map(copyConversationWorkingFolder);
  }

  async createWorkspaceConfig(config: LocalWorkspaceConfig): Promise<boolean> {
    if (this.workspaceConfigs.has(config.workspaceId)) return false;
    this.workspaceConfigs.set(config.workspaceId, structuredClone(config)); return true;
  }
  async createAgentConfig(config: WorkspaceAgentConfig): Promise<boolean> {
    if (this.agentConfigs.has(config.id) || [...this.agentConfigs.values()].some(item => item.workspaceId === config.workspaceId && item.agentIdentityId === config.agentIdentityId)) return false;
    this.agentConfigs.set(config.id, structuredClone(config)); return true;
  }
  async putAgentConfig(config: WorkspaceAgentConfig): Promise<WorkspaceAgentConfig> {
    const duplicate = [...this.agentConfigs.values()].find(
      (candidate) => candidate.id !== config.id
        && candidate.workspaceId === config.workspaceId
        && candidate.agentIdentityId === config.agentIdentityId,
    );
    if (duplicate) throw new Error("Workspace agent configuration already exists");
    const stored = structuredClone(config);
    this.agentConfigs.set(config.id, stored);
    return structuredClone(stored);
  }

  async getAgentConfig(configId: string): Promise<WorkspaceAgentConfig | undefined> {
    const config = this.agentConfigs.get(configId);
    return config ? structuredClone(config) : undefined;
  }

  async getWorkspaceAgentConfig(
    workspaceId: string,
    agentIdentityId: string,
  ): Promise<WorkspaceAgentConfig | undefined> {
    const config = [...this.agentConfigs.values()].find(
      (candidate) => candidate.workspaceId === workspaceId
        && candidate.agentIdentityId === agentIdentityId,
    );
    return config ? structuredClone(config) : undefined;
  }

  async listWorkspaceAgentConfigs(workspaceId: string): Promise<WorkspaceAgentConfig[]> {
    return [...this.agentConfigs.values()]
      .filter((config) => config.workspaceId === workspaceId)
      .map((config) => structuredClone(config));
  }

  async getOrCreateRuntimeOwnerId(): Promise<string> {
    this.runtimeOwnerId ??= randomUUID();
    return this.runtimeOwnerId;
  }

  async putBinding(
    binding: ConversationAgentBindingRecord,
    activation?: RuntimeSessionActivation,
  ): Promise<ConversationAgentBindingRecord> {
    validateRuntimeOwnerScope(binding.runtimeOwnerId);
    if (this.bindings.has(binding.id)) throw new Error("Conversation agent binding id already exists");
    const duplicate = [...this.bindings.values()].find(
      (candidate) => candidate.id !== binding.id
        && candidate.workspaceId === binding.workspaceId
        && candidate.conversationId === binding.conversationId
        && candidate.agentIdentityId === binding.agentIdentityId,
    );
    if (duplicate) throw new Error("Conversation agent binding already exists");
    const sessionOwner = [...this.bindings.values()].find(
      (candidate) => candidate.id !== binding.id
        && candidate.runtimeAdapter === binding.runtimeAdapter
        && candidate.runtimeSessionId === binding.runtimeSessionId
        && candidate.state !== "disabled",
    );
    if (sessionOwner) throw new Error("Runtime session is already bound");
    this.assertManagedSessionReusable(binding);
    if (activation?.sessionMarker) this.sessionMarkers.activate(activation.sessionMarker, binding, activation.conversationSequence ?? 0);
    this.bindings.set(binding.id, copyBinding(binding));
    this.createSessionActivation(binding, activation);
    return copyBinding(binding);
  }

  private assertManagedSessionReusable(binding: ConversationAgentBindingRecord): void {
    const retired = [...this.sessionHistory.values()].find((record) =>
      record.mapping === "managed"
      && record.state === "retired"
      && record.runtimeAdapter === binding.runtimeAdapter
      && (binding.runtimeOwnerId === undefined || record.runtimeOwnerId === binding.runtimeOwnerId)
      && record.managedSessionId === binding.runtimeSessionId
      && (record.retentionStatus !== "retained"
        || record.cleanupStatus === "pending"
        || record.cleanupStatus === "failed"));
    if (retired) throw new Error("Managed session cleanup is still pending");
  }

  private createSessionActivation(
    binding: ConversationAgentBindingRecord,
    activation?: RuntimeSessionActivation,
  ): void {
    const managed = binding.runtimeOwnerId !== undefined;
    const record: RuntimeSessionHistoryRecord = {
      id: randomUUID(),
      workspaceId: binding.workspaceId,
      conversationId: binding.conversationId,
      agentIdentityId: binding.agentIdentityId,
      workspaceAgentConfigId: binding.workspaceAgentConfigId,
      bindingId: binding.id,
      bindingGeneration: binding.generation,
      runtimeAdapter: binding.runtimeAdapter,
      managedSessionId: managed ? binding.runtimeSessionId : undefined,
      runtimeOwnerId: managed ? binding.runtimeOwnerId : undefined,
      legacyRuntimeSessionRef: managed ? undefined : binding.runtimeSessionId,
      mapping: managed ? "managed" : "legacy_unmapped",
      state: "active",
      origin: activation?.origin ?? (managed ? "started" : "migrated"),
      contextMode: activation?.contextMode ?? "with_context",
      nativeTaskToolVersion: activation?.nativeTaskToolVersion,
      ...(activation?.authoredContext !== undefined ? { authoredContext: structuredClone(activation.authoredContext) } : {}),
      conversationSequenceAtActivation: activation?.conversationSequence,
      activatedAt: binding.updatedAt,
      cleanupAction: "none",
      cleanupStatus: managed ? "not_required" : "unknown",
      retentionStatus: "retained",
      cleanupAttemptCount: 0,
      createdAt: binding.updatedAt,
      updatedAt: binding.updatedAt,
    };
    this.sessionHistory.set(`${binding.id}\0${binding.generation}`, record);
  }

  private retireSessionActivation(
    binding: ConversationAgentBindingRecord,
    timestamp: string,
    reason: RuntimeSessionRetirementReason,
  ): void {
    const record = this.sessionHistory.get(`${binding.id}\0${binding.generation}`);
    if (!record || record.state !== "active") return;
    record.state = "retired";
    record.retiredAt = timestamp;
    record.retirementReason = reason;
    record.cleanupAction = record.mapping === "managed" ? "suspend" : "none";
    record.cleanupStatus = record.mapping === "managed" ? "pending" : "unknown";
    record.updatedAt = timestamp;
  }

  async getBinding(bindingId: string): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    return binding ? copyBinding(binding) : undefined;
  }

  async deleteBinding(bindingId: string): Promise<void> {
    const binding = this.bindings.get(bindingId);
    if (binding) this.retireSessionActivation(binding, new Date().toISOString(), "recovered");
    this.bindings.delete(bindingId);
  }

  async getSessionInspectionRecords(workspaceId: string, conversationId: string, agentIdentityId: string) {
    const bindings = [...this.bindings.values()].filter(row => row.workspaceId === workspaceId && row.conversationId === conversationId && row.agentIdentityId === agentIdentityId).slice(0, 2).map(copyBinding);
    const binding = bindings.length === 1 ? bindings[0] : undefined;
    const activation = binding ? this.sessionHistory.get(`${binding.id}\0${binding.generation}`) : undefined;
    return { bindings, ...(activation ? { activation: structuredClone(activation) } : {}) };
  }

  async listSessionHistory(
    conversationId: string,
    agentIdentityId?: string,
  ): Promise<RuntimeSessionHistoryRecord[]> {
    return [...this.sessionHistory.values()]
      .filter((record) => record.conversationId === conversationId
        && (!agentIdentityId || record.agentIdentityId === agentIdentityId))
      .sort((left, right) => left.activatedAt.localeCompare(right.activatedAt))
      .map((record) => structuredClone(record));
  }

  async listPendingSessionCleanups(limit: number): Promise<RuntimeSessionHistoryRecord[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new RangeError("Session cleanup limit must be between 1 and 100");
    }
    return [...this.sessionHistory.values()]
      .filter((record) => record.state === "retired" && record.cleanupAction !== "none"
        && (record.cleanupStatus === "pending"
          || (record.cleanupStatus === "failed" && record.cleanupAttemptCount < 5)))
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
      .slice(0, limit)
      .map((record) => structuredClone(record));
  }

  async recordSessionCleanupAttempt(input: RuntimeSessionCleanupAttempt): Promise<void> {
    const record = this.sessionHistory.get(`${input.bindingId}\0${input.bindingGeneration}`);
    if (!record || record.state !== "retired" || record.cleanupAction === "none") return;
    record.cleanupAttemptCount += 1;
    record.lastCleanupAttemptAt = input.attemptedAt;
    record.lastObservedRuntimeStatus = input.observedRuntimeStatus;
    record.cleanupStatus = input.outcome;
    if (input.cleanupAction) record.cleanupAction = input.cleanupAction;
    if (input.retentionOutcome) record.retentionStatus = input.retentionOutcome;
    record.lastCleanupErrorCategory = input.outcome === "failed" ? input.errorCategory : undefined;
    record.lastVerifiedAt = input.attemptedAt;
    record.updatedAt = input.attemptedAt;
  }

  async listConversationBindings(conversationId: string): Promise<ConversationAgentBindingRecord[]> {
    return [...this.bindings.values()]
      .filter((binding) => binding.conversationId === conversationId)
      .map(copyBinding);
  }

  async listWorkspaceBindings(workspaceId: string): Promise<ConversationAgentBindingRecord[]> {
    return [...this.bindings.values()]
      .filter((binding) => binding.workspaceId === workspaceId)
      .map(copyBinding);
  }

  async acquireBindingLease(
    bindingId: string,
    leaseOwner: string,
    now: string,
    leaseExpiresAt: string,
    expected?: Pick<ConversationAgentBindingRecord, "generation" | "state">,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.state === "disabled" || binding.state === "stopping"
      || (expected && (binding.generation !== expected.generation || binding.state !== expected.state))) return undefined;
    if (binding.leaseOwner && binding.leaseOwner !== leaseOwner
      && binding.leaseExpiresAt && binding.leaseExpiresAt > now) return undefined;
    binding.leaseOwner = leaseOwner;
    binding.leaseExpiresAt = leaseExpiresAt;
    binding.updatedAt = now;
    return copyBinding(binding);
  }

  async renewBindingLease(
    bindingId: string,
    generation: number,
    leaseOwner: string,
    now: string,
    leaseExpiresAt: string,
  ): Promise<boolean> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== generation || binding.leaseOwner !== leaseOwner
      || !binding.leaseExpiresAt || binding.leaseExpiresAt <= now) return false;
    binding.leaseExpiresAt = leaseExpiresAt;
    binding.updatedAt = now;
    return true;
  }

  async releaseBindingLease(
    bindingId: string,
    generation: number,
    leaseOwner: string,
  ): Promise<void> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== generation || binding.leaseOwner !== leaseOwner) return;
    delete binding.leaseOwner;
    delete binding.leaseExpiresAt;
  }

  async updateBindingState(
    bindingId: string,
    generation: number,
    leaseOwner: string,
    state: ConversationAgentBindingState,
    lastVerifiedAt: string | undefined,
    updatedAt: string,
    expectedState?: ConversationAgentBindingState,
    lifecycle?: {
      lastActiveAt?: string | null;
      sleptAt?: string | null;
      wakeRequestedAt?: string | null;
      managedSessionMissingAt?: string | null;
    },
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== generation || binding.leaseOwner !== leaseOwner
      || (expectedState !== undefined && binding.state !== expectedState)
      || !binding.leaseExpiresAt || binding.leaseExpiresAt <= updatedAt) {
      return undefined;
    }
    binding.state = state;
    if (lastVerifiedAt) binding.lastVerifiedAt = lastVerifiedAt;
    if (lifecycle?.lastActiveAt !== undefined) {
      if (lifecycle.lastActiveAt === null) delete binding.lastActiveAt;
      else binding.lastActiveAt = lifecycle.lastActiveAt;
    }
    if (lifecycle?.sleptAt !== undefined) {
      if (lifecycle.sleptAt === null) delete binding.sleptAt;
      else binding.sleptAt = lifecycle.sleptAt;
    }
    if (lifecycle?.wakeRequestedAt !== undefined) {
      if (lifecycle.wakeRequestedAt === null) delete binding.wakeRequestedAt;
      else binding.wakeRequestedAt = lifecycle.wakeRequestedAt;
    }
    if (lifecycle?.managedSessionMissingAt !== undefined) {
      if (lifecycle.managedSessionMissingAt === null) delete binding.managedSessionMissingAt;
      else binding.managedSessionMissingAt = lifecycle.managedSessionMissingAt;
    }
    if (state === "connected") delete binding.managedSessionMissingAt;
    binding.updatedAt = updatedAt;
    return copyBinding(binding);
  }

  async replaceBindingSession(
    bindingId: string,
    expectedGeneration: number,
    runtimeAdapter: string,
    runtimeSessionId: string,
    updatedAt: string,
    runtimeOwnerId?: string,
    activation?: RuntimeSessionActivation,
    recoveryLeaseOwner?: string,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== expectedGeneration) return undefined;
    if (recoveryLeaseOwner !== undefined) {
      if (binding.state !== "stopping" || binding.leaseOwner !== recoveryLeaseOwner
        || !binding.leaseExpiresAt || binding.leaseExpiresAt <= updatedAt) return undefined;
      if (!Number.isSafeInteger(activation?.conversationSequence) || activation!.conversationSequence! < 0) {
        throw new Error("Recovery requires a valid no-replay boundary");
      }
    } else if (binding.state === "stopping" && binding.leaseOwner) return undefined;
    validateRuntimeOwnerScope(runtimeOwnerId);
    const sessionOwner = [...this.bindings.values()].find(
      (candidate) => candidate.id !== bindingId
        && candidate.runtimeAdapter === runtimeAdapter
        && candidate.runtimeSessionId === runtimeSessionId
        && candidate.state !== "disabled",
    );
    if (sessionOwner) throw new Error("Runtime session is already bound");
    if (runtimeOwnerId && binding.runtimeOwnerId === runtimeOwnerId
      && binding.runtimeAdapter === runtimeAdapter
      && binding.runtimeSessionId === runtimeSessionId) {
      throw new Error("A managed session cannot be replaced by its current identity");
    }
    this.assertManagedSessionReusable({
      ...binding,
      runtimeAdapter,
      runtimeSessionId,
      runtimeOwnerId,
    });
    if (activation?.sessionMarker) this.sessionMarkers.activate(activation.sessionMarker,
      { ...binding, generation: expectedGeneration + 1 }, activation.conversationSequence ?? 0);
    this.retireSessionActivation(binding, updatedAt, "replaced");
    binding.runtimeAdapter = runtimeAdapter;
    binding.runtimeSessionId = runtimeSessionId;
    binding.runtimeOwnerId = runtimeOwnerId;
    binding.generation += 1;
    binding.lastActiveAt = updatedAt;
    delete binding.sleptAt;
    delete binding.wakeRequestedAt;
    delete binding.managedSessionMissingAt;
    binding.updatedAt = updatedAt;
    this.createSessionActivation(binding, activation);
    // The replacement identity and recovery boundary become visible together.
    if (recoveryLeaseOwner !== undefined) {
      const key = `${binding.conversationId}:${binding.agentIdentityId}`;
      this.cursors.set(key, Math.max(this.cursors.get(key) ?? 0, activation!.conversationSequence!));
    }
    // Remain visibly uncertain until the new session is leased, verified, and attached.
    binding.state = "replacing";
    delete binding.leaseOwner;
    delete binding.leaseExpiresAt;
    delete binding.lastVerifiedAt;
    return copyBinding(binding);
  }

  private readonly pendingMessageBatches = new Map<string, PendingMessageBatch>();
  async getPendingMessageBatch(conversationId: string, participantId: string, scope: string) {
    const value = this.pendingMessageBatches.get(JSON.stringify([conversationId, participantId, scope]));
    return value && structuredClone(value);
  }
  async reservePendingMessageBatch(batch: PendingMessageBatch) {
    const key = JSON.stringify([batch.conversationId, batch.participantId, batch.scope]);
    if (!this.pendingMessageBatches.has(key)) this.pendingMessageBatches.set(key, structuredClone(batch));
    return structuredClone(this.pendingMessageBatches.get(key)!);
  }
  async clearPendingMessageBatch(batch: PendingMessageBatch) {
    const key = JSON.stringify([batch.conversationId, batch.participantId, batch.scope]);
    if (this.pendingMessageBatches.get(key)?.triggerMessageId === batch.triggerMessageId) this.pendingMessageBatches.delete(key);
  }

  async getCursor(conversationId: string, participantId: string): Promise<number> {
    return this.cursors.get(`${conversationId}:${participantId}`) ?? 0;
  }

  async setCursor(conversationId: string, participantId: string, sequence: number): Promise<void> {
    const key = `${conversationId}:${participantId}`;
    this.cursors.set(key, Math.max(this.cursors.get(key) ?? 0, sequence));
    for (const [batchKey, batch] of this.pendingMessageBatches) {
      if (batch.conversationId === conversationId && batch.participantId === participantId
        && batch.triggerSequence <= this.cursors.get(key)!) this.pendingMessageBatches.delete(batchKey);
    }
  }

  async recordTurnFailure(input: TurnFailureDiagnosticInput): Promise<void> {
    const key = JSON.stringify([input.conversationId, input.participantId, input.triggerMessageId]);
    if (!this.turnFailures.has(key)) {
      this.turnFailures.set(key, {
        ...input,
        deliveryOutcome: "pending",
        createdAt: input.failedAt,
        updatedAt: input.failedAt,
      });
    }
    const retained = [...this.turnFailures.entries()]
      .filter(([, record]) => record.conversationId === input.conversationId)
      .sort(([, left], [, right]) => right.failedAt.localeCompare(left.failedAt)
        || right.triggerSequence - left.triggerSequence
        || left.participantId.localeCompare(right.participantId));
    for (const [expiredKey, expired] of retained.slice(100)) {
      this.turnFailures.delete(expiredKey);
      if (expired.deliveryOutcome === "pending") this.turnFailureFinalizationTombstones.add(expiredKey);
    }
  }

  async commitTurnFailureDelivery(input: TurnFailureDeliveryInput): Promise<void> {
    const key = JSON.stringify([input.conversationId, input.participantId, input.triggerMessageId]);
    const diagnostic = this.turnFailures.get(key);
    const cursorKey = `${input.conversationId}:${input.participantId}`;
    if (!diagnostic && !this.turnFailureFinalizationTombstones.has(key)
      && (this.cursors.get(cursorKey) ?? 0) < input.triggerSequence) {
      throw new Error("Matching turn-failure diagnostic is unavailable");
    }
    if (diagnostic?.deliveryOutcome === "pending") {
      diagnostic.deliveryOutcome = input.outcome;
      diagnostic.updatedAt = input.recordedAt;
    }
    this.cursors.set(cursorKey, Math.max(this.cursors.get(cursorKey) ?? 0, input.triggerSequence));
    this.turnFailureFinalizationTombstones.delete(key);
  }

  async listTurnFailures(conversationId: string, limit: number): Promise<TurnFailureDiagnosticRecord[]> {
    return [...this.turnFailures.values()]
      .filter((record) => record.conversationId === conversationId)
      .sort((left, right) => right.failedAt.localeCompare(left.failedAt)
        || right.triggerSequence - left.triggerSequence
        || left.participantId.localeCompare(right.participantId))
      .slice(0, limit)
      .map((record) => ({ ...record }));
  }

  async commitDeliveryDeadLetter(input: DeliveryDeadLetterInput): Promise<void> {
    const key = JSON.stringify([input.conversationId, input.participantId, input.triggerMessageId]);
    const existing = this.deliveryDeadLetters.get(key);
    this.deliveryDeadLetters.set(key, existing ?? {
      conversationId: input.conversationId,
      participantId: input.participantId,
      triggerMessageId: input.triggerMessageId,
      triggerSequence: input.triggerSequence,
      reason: input.reason,
      createdAt: input.recordedAt,
      updatedAt: input.recordedAt,
    });
    const diagnostic = this.turnFailures.get(key);
    const cursorKey = `${input.conversationId}:${input.participantId}`;
    if (input.requiresTurnFailure && !diagnostic && !this.turnFailureFinalizationTombstones.has(key)
      && (this.cursors.get(cursorKey) ?? 0) < input.triggerSequence) {
      throw new Error("Matching turn-failure diagnostic is unavailable");
    }
    if (diagnostic?.deliveryOutcome === "pending") {
      diagnostic.deliveryOutcome = input.reason;
      diagnostic.updatedAt = input.recordedAt;
    }
    this.cursors.set(
      cursorKey,
      Math.max(this.cursors.get(cursorKey) ?? 0, input.triggerSequence),
    );
    this.turnFailureFinalizationTombstones.delete(key);
  }

  async listDeliveryDeadLetters(
    conversationId: string,
    participantId: string,
  ): Promise<DeliveryDeadLetterRecord[]> {
    return [...this.deliveryDeadLetters.values()]
      .filter((record) => record.conversationId === conversationId && record.participantId === participantId)
      .sort((left, right) => left.triggerSequence - right.triggerSequence)
      .map((record) => ({ ...record }));
  }

  async beginBindingRecovery(
    bindingId: string, expectedGeneration: number,
    expectedState: Exclude<ConversationAgentBindingState, "disabled">,
    leaseOwner: string, now: string, leaseExpiresAt: string,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== expectedGeneration || binding.state !== expectedState
      || (binding.state === "stopping" && binding.leaseOwner
        && (!binding.leaseExpiresAt || binding.leaseExpiresAt > now))) return undefined;
    binding.state = "stopping";
    binding.leaseOwner = leaseOwner;
    binding.leaseExpiresAt = leaseExpiresAt;
    delete binding.lastVerifiedAt;
    delete binding.wakeRequestedAt;
    binding.updatedAt = now;
    return copyBinding(binding);
  }

  async completeBindingRecovery(
    bindingId: string, expectedGeneration: number, leaseOwner: string,
    conversationSequence: number, state: "paused" | "replacing", now: string,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== expectedGeneration || binding.state !== "stopping"
      || binding.leaseOwner !== leaseOwner || !binding.leaseExpiresAt || binding.leaseExpiresAt <= now) return undefined;
    const key = `${binding.conversationId}:${binding.agentIdentityId}`;
    this.cursors.set(key, Math.max(this.cursors.get(key) ?? 0, conversationSequence));
    binding.state = state;
    delete binding.leaseOwner;
    delete binding.leaseExpiresAt;
    binding.updatedAt = now;
    return copyBinding(binding);
  }

  async beginStopBinding(
    bindingId: string,
    expectedGeneration: number,
    expectedState: Extract<ConversationAgentBindingState, "connected" | "sleeping" | "waking" | "offline" | "replacing" | "paused">,
    updatedAt: string,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== expectedGeneration || binding.state !== expectedState) return undefined;
    binding.state = "stopping";
    delete binding.leaseOwner;
    delete binding.leaseExpiresAt;
    delete binding.lastVerifiedAt;
    delete binding.wakeRequestedAt;
    binding.updatedAt = updatedAt;
    return copyBinding(binding);
  }

  async pauseBinding(
    bindingId: string,
    expectedGeneration: number,
    conversationSequence: number,
    updatedAt: string,
    expectedLeaseOwner?: string | null,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== expectedGeneration || binding.state === "disabled"
      || (binding.state === "stopping" && binding.leaseOwner)) return undefined;
    if (expectedLeaseOwner !== undefined && (binding.state !== "connected"
      || (binding.leaseOwner ?? null) !== expectedLeaseOwner
      || (expectedLeaseOwner !== null && (!binding.leaseExpiresAt || binding.leaseExpiresAt <= updatedAt)))) return undefined;
    const cursorKey = `${binding.conversationId}:${binding.agentIdentityId}`;
    this.cursors.set(cursorKey, Math.max(this.cursors.get(cursorKey) ?? 0, conversationSequence));
    binding.state = "paused";
    delete binding.leaseOwner;
    delete binding.leaseExpiresAt;
    delete binding.lastVerifiedAt;
    delete binding.wakeRequestedAt;
    binding.updatedAt = updatedAt;
    return copyBinding(binding);
  }

  async disableBinding(
    bindingId: string,
    expectedGeneration: number,
    updatedAt: string,
  ): Promise<ConversationAgentBindingRecord | undefined> {
    const binding = this.bindings.get(bindingId);
    if (!binding || binding.generation !== expectedGeneration) return undefined;
    this.retireSessionActivation(binding, updatedAt, "stopped");
    binding.generation += 1;
    binding.state = "disabled";
    delete binding.wakeRequestedAt;
    delete binding.managedSessionMissingAt;
    delete binding.leaseOwner;
    delete binding.leaseExpiresAt;
    delete binding.lastVerifiedAt;
    binding.updatedAt = updatedAt;
    return copyBinding(binding);
  }

  async close(): Promise<void> {}
}

export class LocalRelayDirectory {
  constructor(
    private readonly client: ConversationClient,
    private readonly store: RelayBindingStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async configureWorkspace(input: {
    workspaceId: string;
    rootUri: string;
    notesFolderId?: string | null;
    idleSleepTimeoutMs?: number | null;
    turnTimeoutMs?: number | null;
  }): Promise<LocalWorkspaceConfig> {
    await this.client.getWorkspace(input.workspaceId);
    if (!input.rootUri.trim()) throw new Error("rootUri is required");
    const existing = await this.store.getWorkspaceConfig(input.workspaceId);
    const timestamp = this.now().toISOString();
    return this.store.putWorkspaceConfig({
      workspaceId: input.workspaceId,
      rootUri: input.rootUri,
      notesFolderId: input.notesFolderId === undefined
        ? existing?.notesFolderId
        : input.notesFolderId ?? undefined,
      runtimeModelPolicies: existing?.runtimeModelPolicies,
      turnTimeoutMs: input.turnTimeoutMs === undefined ? existing?.turnTimeoutMs : input.turnTimeoutMs ?? undefined,
      idleSleepTimeoutMs: input.idleSleepTimeoutMs === undefined
        ? existing?.idleSleepTimeoutMs
        : input.idleSleepTimeoutMs ?? undefined,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    });
  }

  async configureRuntimeModelPolicy(input: {
    workspaceId: string;
    runtimeAdapter: string;
    models: RuntimeModelRef[];
  }): Promise<LocalWorkspaceConfig> {
    const existing = await this.store.getWorkspaceConfig(input.workspaceId);
    if (!existing) throw new Error("Private Workspace configuration is required");
    if (!input.runtimeAdapter.trim()) throw new Error("Runtime adapter is required");
    const timestamp = this.now().toISOString();
    return this.store.putWorkspaceConfig({
      ...existing,
      runtimeModelPolicies: {
        ...(existing.runtimeModelPolicies ?? {}),
        [input.runtimeAdapter]: input.models.map((model) => ({ ...model })),
      },
      updatedAt: timestamp,
    });
  }

  async configureAgent(input: {
    workspaceId: string;
    agentIdentityId: string;
    personaRef?: string | null;
    personaPrompt?: string | null;
    runtimeAdapter?: string | null;
    modelProvider?: string | null;
    modelId?: string | null;
    reasoningLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | null;
    /** null removes the saved list, so the harness uses its own current skills. */
    skillIds?: string[] | null;
    accountSkills?: WorkspaceAgentConfig["accountSkills"] | null;
    workspaceSkillIds?: string[];
    handoffSummaryTokens?: number | null;
    recentContextTokens?: number | null;
    recentContextMessages?: number | null;
    status?: "active" | "disabled";
  }): Promise<WorkspaceAgentConfig> {
    const [identity, members, workspaceConfig] = await Promise.all([
      this.client.getIdentity(input.agentIdentityId),
      this.client.listWorkspaceMembers(input.workspaceId),
      this.store.getWorkspaceConfig(input.workspaceId),
    ]);
    const member = members.find(({ identityId }) => identityId === input.agentIdentityId);
    if (!workspaceConfig) throw new Error("Private Workspace configuration is required");
    if ((identity.type !== "agent" && identity.type !== "service") || identity.status !== "active"
      || !member || member.status !== "active") {
      throw new Error("Agent must be an active member of the Workspace");
    }
    const existing = await this.store.getWorkspaceAgentConfig(
      input.workspaceId,
      input.agentIdentityId,
    );
    const personaPrompt = input.personaPrompt === undefined
      ? existing?.personaPrompt
      : input.personaPrompt ?? undefined;
    const runtimeAdapter = input.runtimeAdapter === undefined
      ? existing?.runtimeAdapter
      : input.runtimeAdapter ?? undefined;
    // Launch choices belong to their adapter; existing session bindings do not change.
    const launchDefaults = runtimeAdapter === existing?.runtimeAdapter ? existing : undefined;
    const modelProvider = input.modelProvider === undefined
      ? launchDefaults?.modelProvider
      : input.modelProvider ?? undefined;
    const modelId = input.modelId === undefined ? launchDefaults?.modelId : input.modelId ?? undefined;
    const reasoningLevel = input.reasoningLevel === undefined
      ? launchDefaults?.reasoningLevel
      : input.reasoningLevel ?? undefined;
    const skillIds = input.skillIds === undefined ? launchDefaults?.skillIds : input.skillIds === null ? undefined : [...input.skillIds];
    const handoffSummaryTokens = input.handoffSummaryTokens === undefined
      ? existing?.handoffSummaryTokens
      : input.handoffSummaryTokens ?? undefined;
    const recentContextTokens = input.recentContextTokens === undefined
      ? existing?.recentContextTokens
      : input.recentContextTokens ?? undefined;
    const recentContextMessages = input.recentContextMessages === undefined
      ? existing?.recentContextMessages
      : input.recentContextMessages ?? undefined;
    if (personaPrompt !== undefined && !personaPrompt.trim()) {
      throw new Error("Persona prompt must not be empty");
    }
    if (runtimeAdapter !== undefined && !runtimeAdapter.trim()) {
      throw new Error("Runtime adapter must not be empty");
    }
    if (Boolean(modelProvider) !== Boolean(modelId)) {
      throw new Error("Model provider and id must be configured together");
    }
    const timestamp = this.now().toISOString();
    return this.store.putAgentConfig({
      id: existing?.id ?? createResourceId("config"),
      workspaceId: input.workspaceId,
      agentIdentityId: input.agentIdentityId,
      personaRef: input.personaRef === undefined
        ? existing?.personaRef
        : input.personaRef ?? undefined,
      personaPrompt,
      runtimeAdapter,
      modelProvider,
      modelId,
      reasoningLevel,
      skillIds,
      accountSkills: structuredClone(input.accountSkills === undefined ? existing?.accountSkills : input.accountSkills ?? undefined),
      workspaceSkillIds: structuredClone(input.workspaceSkillIds ?? existing?.workspaceSkillIds),
      handoffSummaryTokens,
      recentContextTokens,
      recentContextMessages,
      status: input.status ?? existing?.status ?? "active",
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    });
  }

  async bindAgent(input: {
    sessionMarker?: SessionMarkerActivation;
    nativeTaskToolVersion?: number;
    conversationId: string;
    agentIdentityId: string;
    runtimeAdapter: string;
    runtimeSessionId: string;
    runtimeOwnerId?: string;
    conversationSequenceAtActivation?: number;
    contextMode?: RuntimeSessionContextMode;
    origin?: RuntimeSessionHistoryOrigin;
    authoredContext?: AuthoredContextSnapshot;
    wakePolicy?: WakePolicy;
  }): Promise<ConversationAgentBindingRecord> {
    if (!input.runtimeAdapter.trim() || !input.runtimeSessionId.trim()) {
      throw new Error("Runtime adapter and session id are required");
    }
    validateRuntimeOwnerScope(input.runtimeOwnerId);
    const conversation = await this.client.getConversation(input.conversationId);
    const participant = conversation.participants.find(({ id }) => id === input.agentIdentityId);
    if (!participant || (participant.type !== "agent" && participant.type !== "service")) {
      throw new Error("Agent must participate in the Conversation");
    }
    const config = await this.store.getWorkspaceAgentConfig(
      conversation.workspaceId,
      input.agentIdentityId,
    );
    if (!config || config.status !== "active") {
      throw new Error("Active private Workspace agent configuration is required");
    }
    const existing = (await this.store.listConversationBindings(input.conversationId))
      .find(({ agentIdentityId }) => agentIdentityId === input.agentIdentityId);
    if (existing) throw new Error("Conversation agent binding already exists; replace it explicitly");
    const timestamp = this.now().toISOString();
    return this.store.putBinding({
      id: createResourceId("binding"),
      workspaceAgentConfigId: config.id,
      workspaceId: conversation.workspaceId,
      conversationId: input.conversationId,
      agentIdentityId: input.agentIdentityId,
      runtimeAdapter: input.runtimeAdapter,
      runtimeSessionId: input.runtimeSessionId,
      runtimeOwnerId: input.runtimeOwnerId,
      generation: 1,
      state: "connected",
      wakePolicy: input.wakePolicy ?? "mentions",
      lastActiveAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    }, {
      origin: input.origin ?? (input.runtimeOwnerId ? "started" : "attached"),
      conversationSequence: input.conversationSequenceAtActivation,
      contextMode: input.contextMode,
      authoredContext: input.authoredContext,
      nativeTaskToolVersion: input.nativeTaskToolVersion,
      sessionMarker: input.sessionMarker,
    });
  }

  async replaceSession(input: {
    sessionMarker?: SessionMarkerActivation;
    nativeTaskToolVersion?: number;
    bindingId: string;
    expectedGeneration: number;
    runtimeAdapter: string;
    runtimeSessionId: string;
    runtimeOwnerId?: string;
    conversationSequenceAtActivation?: number;
    contextMode?: RuntimeSessionContextMode;
    origin?: RuntimeSessionHistoryOrigin;
    authoredContext?: AuthoredContextSnapshot;
    recoveryLeaseOwner?: string;
  }): Promise<ConversationAgentBindingRecord> {
    const replaced = await this.store.replaceBindingSession(
      input.bindingId,
      input.expectedGeneration,
      input.runtimeAdapter,
      input.runtimeSessionId,
      this.now().toISOString(),
      input.runtimeOwnerId,
      {
        origin: input.origin ?? (input.runtimeOwnerId ? "started" : "attached"),
        conversationSequence: input.conversationSequenceAtActivation,
        contextMode: input.contextMode,
        authoredContext: input.authoredContext,
        nativeTaskToolVersion: input.nativeTaskToolVersion,
      sessionMarker: input.sessionMarker,
      },
      input.recoveryLeaseOwner,
    );
    if (!replaced) throw new Error("Binding generation changed; reload before replacing the session");
    return replaced;
  }
}

export type RestoreBindingOutcome =
  | "attached"
  | "lease_unavailable"
  | "invalid_binding"
  | "runtime_unavailable"
  | "runtime_offline"
  | "runtime_uncertain"
  | "session_metadata_unavailable"
  | "session_transcript_invalid"
  | "session_resume_failed";

export type RestoreConversationBindingsOptions = (
  | { executionHost: ExecutionHostPort; runtimes?: never }
  | { runtimes: Readonly<Record<string, AgentRuntimePort>>; executionHost?: never }
) & {
  /** Explicit initiating actor for this restore only; future wakes use current triggers. */
  actorIdentityId?: string;
  /** Hosted admission before native reconnect/resume and final turn dispatch. */
  authorizeExecution?(binding: ConversationAgentBindingRecord, actorIdentityId?: string): Promise<void>;
  /** Recovery must not attach a replacement generation that appeared after its stop fence. */
  expectedBinding?: Pick<ConversationAgentBindingRecord, "id" | "generation" | "runtimeSessionId" | "runtimeOwnerId" | "executionEnvironmentId">;
  client: ConversationClient;
  store: RelayBindingStore;
  conversationId: string;
  /** Restore only these records when attaching one runner to an already-live Relay. */
  bindingIds?: readonly string[];
  /** Explicit Start may reattach a user-paused Runtime session; automatic recovery never does. */
  resumePaused?: boolean;
  /** A queued message can resume only an existing, verified suspended session under the delivery lease. */
  resumeQueued?: boolean;
  /** Defer connected state until the caller has completed Relay attachment. */
  markConnected?: boolean;
  leaseOwner: string;
  leaseDurationMs?: number;
  statusTimeoutMs?: number;
  resumeTimeoutMs?: number;
  /** Best-effort observation after durable wake transitions; never lifecycle authority. */
  onWakeTransition?(binding: Pick<ConversationAgentBindingRecord, "workspaceId" | "conversationId" | "agentIdentityId" | "state">, phase: "requested" | "succeeded" | "failed"): void;
  now?: () => Date;
}

export class RestoredConversationBindings {
  readonly bindings: AgentConversationBinding[];
  private closed = false;
  private renewalTimer: NodeJS.Timeout | undefined;
  private renewalActive = false;
  private onLeaseLost: (() => void | Promise<void>) | undefined;

  constructor(
    bindings: AgentConversationBinding[],
    readonly outcomes: ReadonlyMap<string, RestoreBindingOutcome>,
    private readonly records: ConversationAgentBindingRecord[],
    private readonly store: RelayBindingStore,
    private readonly leaseOwner: string,
    private readonly leaseDurationMs: number,
    private readonly now: () => Date,
  ) {
    this.bindings = bindings;
    this.beginRenewal();
  }

  async markConnected(): Promise<boolean> {
    if (this.closed) return false;
    const timestamp = this.now().toISOString();
    const results = await Promise.all(this.records.map((record) => record.state === "sleeping"
      ? this.store.updateBindingState(
        record.id,
        record.generation,
        this.leaseOwner,
        "sleeping",
        record.lastVerifiedAt,
        timestamp,
        "sleeping",
      )
      : this.store.updateBindingState(
        record.id,
        record.generation,
        this.leaseOwner,
        "connected",
        timestamp,
        timestamp,
        record.state === "waking" ? "waking" : record.state === "paused" ? "paused" : undefined,
        record.state === "waking"
          ? { lastActiveAt: timestamp, wakeRequestedAt: null }
          : { lastActiveAt: timestamp },
      )));
    return results.every(Boolean);
  }

  async markOffline(): Promise<boolean> {
    if (this.closed) return false;
    const timestamp = this.now().toISOString();
    const results = await Promise.all(this.records.map((record) =>
      this.store.updateBindingState(
        record.id,
        record.generation,
        this.leaseOwner,
        "offline",
        record.lastVerifiedAt,
        timestamp,
      )));
    return results.every(Boolean);
  }

  async renew(): Promise<boolean> {
    if (this.closed) return false;
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.leaseDurationMs).toISOString();
    const results = await Promise.all(this.records.map((record) =>
      this.store.renewBindingLease(
        record.id,
        record.generation,
        this.leaseOwner,
        now.toISOString(),
        expiresAt,
      )));
    return results.every(Boolean);
  }

  startAutoRenew(onLeaseLost: () => void | Promise<void>): void {
    if (this.closed) throw new Error("Conversation bindings are closed");
    this.onLeaseLost = onLeaseLost;
    this.beginRenewal();
  }

  private beginRenewal(): void {
    if (this.renewalTimer || this.records.length === 0 || this.closed) return;
    const intervalMs = Math.max(1, Math.floor(this.leaseDurationMs / 3));
    this.renewalTimer = setInterval(() => {
      if (this.renewalActive || this.closed) return;
      this.renewalActive = true;
      void this.renew().then(async (renewed) => {
        if (!renewed && !this.closed) {
          if (this.renewalTimer) clearInterval(this.renewalTimer);
          this.renewalTimer = undefined;
          await Promise.resolve(this.onLeaseLost?.()).catch(() => undefined);
        }
      }).catch(async () => {
        if (!this.closed) {
          if (this.renewalTimer) clearInterval(this.renewalTimer);
          this.renewalTimer = undefined;
          await Promise.resolve(this.onLeaseLost?.()).catch(() => undefined);
        }
      }).finally(() => {
        this.renewalActive = false;
      });
    }, intervalMs);
    this.renewalTimer.unref();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.renewalTimer) clearInterval(this.renewalTimer);
    this.renewalTimer = undefined;
    await Promise.all(this.records.map((record) =>
      this.store.releaseBindingLease(record.id, record.generation, this.leaseOwner)));
  }
}

export async function restoreConversationBindings(
  options: RestoreConversationBindingsOptions,
): Promise<RestoredConversationBindings> {
  const host = options.executionHost ?? localExecutionHost(options.runtimes);
  const leaseDurationMs = options.leaseDurationMs ?? 30_000;
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 1) {
    throw new RangeError("leaseDurationMs must be a positive integer");
  }
  const statusTimeoutMs = options.statusTimeoutMs ?? 2_000;
  if (!Number.isSafeInteger(statusTimeoutMs) || statusTimeoutMs < 1) {
    throw new RangeError("statusTimeoutMs must be a positive integer");
  }
  const resumeTimeoutMs = options.resumeTimeoutMs ?? 30_000;
  if (!Number.isSafeInteger(resumeTimeoutMs) || resumeTimeoutMs < 1 || resumeTimeoutMs > 2_147_483_647) {
    throw new RangeError("resumeTimeoutMs must be a supported positive timeout");
  }
  const now = options.now ?? (() => new Date());
  const conversation = await options.client.getConversation(options.conversationId);
  const [candidates, workspaceMembers, workspaceConfig, sessionHistory] = await Promise.all([
    options.store.listConversationBindings(options.conversationId),
    options.client.listWorkspaceMembers(conversation.workspaceId),
    options.store.getWorkspaceConfig(conversation.workspaceId),
    options.store.listSessionHistory(options.conversationId),
  ]);
  if (!workspaceConfig) throw new Error("Private Workspace configuration is required");
  const sessionHistoryByBinding = new Map(sessionHistory
    .filter(({ state }) => state === "active")
    .map((activation) => [`${activation.bindingId}\0${activation.bindingGeneration}`, activation]));
  const bindings: AgentConversationBinding[] = [];
  const records: ConversationAgentBindingRecord[] = [];
  const outcomes = new Map<string, RestoreBindingOutcome>();
  const hasCurrentLease = async (record: ConversationAgentBindingRecord, state = record.state) => {
    const current = await options.store.getBinding(record.id);
    return !!current && current.generation === record.generation && current.state === state
      && sameExecutionTarget(current, record)
      && current.runtimeOwnerId === record.runtimeOwnerId && current.runtimeSessionId === record.runtimeSessionId
      && current.leaseOwner === options.leaseOwner && !!current.leaseExpiresAt && current.leaseExpiresAt > now().toISOString();
  };
  const provisionalRenewals = new Map<string, {
    record: ConversationAgentBindingRecord;
    timer: NodeJS.Timeout;
    drain: () => Promise<boolean> | undefined;
  }>();
  const stopProvisional = async (bindingId: string) => {
    const provisional = provisionalRenewals.get(bindingId);
    if (!provisional) return;
    clearInterval(provisional.timer);
    await provisional.drain();
    provisionalRenewals.delete(bindingId);
  };
  const releaseProvisional = async (bindingId: string) => {
    const provisional = provisionalRenewals.get(bindingId);
    if (!provisional) return;
    await stopProvisional(bindingId);
    await options.store.releaseBindingLease(
      provisional.record.id,
      provisional.record.generation,
      options.leaseOwner,
    );
  };

  try {
    for (const candidate of candidates) {
    if (options.bindingIds && !options.bindingIds.includes(candidate.id)) continue;
    // A different host may be running the same adapter. Never claim its lease.
    if (candidate.executionEnvironmentId !== host.executionEnvironmentId) {
      outcomes.set(candidate.id, "runtime_unavailable");
      continue;
    }
    const expected = options.expectedBinding;
    if (expected && (candidate.id !== expected.id || candidate.generation !== expected.generation
      || candidate.executionEnvironmentId !== expected.executionEnvironmentId
      || candidate.runtimeSessionId !== expected.runtimeSessionId || candidate.runtimeOwnerId !== expected.runtimeOwnerId)) {
      outcomes.set(candidate.id, "invalid_binding");
      continue;
    }
    if (options.resumeQueued && (!expected || !candidate.runtimeOwnerId || candidate.managedSessionMissingAt
      || candidate.wakePolicy === "muted" || (candidate.state !== "connected" && candidate.state !== "offline"))) {
      outcomes.set(candidate.id, "invalid_binding");
      continue;
    }
    if (candidate.state === "disabled" || candidate.state === "stopping"
      || (candidate.state === "paused" && !options.resumePaused)) continue;
    const timestamp = now();
    const leased = await options.store.acquireBindingLease(
      candidate.id,
      options.leaseOwner,
      timestamp.toISOString(),
      new Date(timestamp.getTime() + leaseDurationMs).toISOString(),
      { generation: candidate.generation, state: candidate.state },
    );
    if (!leased) {
      outcomes.set(candidate.id, "lease_unavailable");
      continue;
    }
    if (leased.generation !== candidate.generation || leased.state !== candidate.state
      || !sameExecutionTarget(leased, candidate)
      || (leased.state === "paused" && !options.resumePaused)) {
      await options.store.releaseBindingLease(leased.id, leased.generation, options.leaseOwner);
      outcomes.set(candidate.id, "lease_unavailable");
      continue;
    }
    const renewalIntervalMs = Math.max(1, Math.floor(leaseDurationMs / 3));
    // Heartbeat and queued admission share one proof. A lost lease cannot be
    // restored by a later acknowledgement within the same attachment attempt.
    let inFlight: Promise<boolean> | undefined, lost = false;
    const renew = () => inFlight ??= Promise.resolve().then(async () => {
      if (lost) return false;
      const checkedAt = now();
      const renewed = await options.store.renewBindingLease(leased.id, leased.generation, options.leaseOwner,
        checkedAt.toISOString(), new Date(checkedAt.getTime() + leaseDurationMs).toISOString());
      if (!renewed || !options.resumeQueued) return renewed;
      // The write can succeed before another host takes over, yet return after it.
      return hasCurrentLease(leased);
    }).catch(() => false).then(valid => {
      if (!valid && options.resumeQueued) lost = true;
      return valid;
    }).finally(() => { inFlight = undefined; });
    const provisionalRenewal = setInterval(renew, renewalIntervalMs);
    provisionalRenewal.unref();
    provisionalRenewals.set(leased.id, { record: leased, timer: provisionalRenewal, drain: () => inFlight });
    const release = async () => releaseProvisional(leased.id);
    if (leased.runtimeOwnerId === undefined
      && (leased.state === "sleeping" || leased.state === "waking")) {
      // Never infer managed ownership for legacy bindings, even during recovery.
      outcomes.set(leased.id, "invalid_binding");
      await release();
      continue;
    }
    const [config, identity] = await Promise.all([
      options.store.getAgentConfig(leased.workspaceAgentConfigId),
      options.client.getIdentity(leased.agentIdentityId).catch(() => undefined),
    ]);
    const participant = conversation.participants.find(({ id }) => id === leased.agentIdentityId);
    const member = workspaceMembers.find(({ identityId }) => identityId === leased.agentIdentityId);
    if (leased.workspaceId !== conversation.workspaceId || !participant || !member
      || member.status !== "active" || !identity || identity.status !== "active"
      || (identity.type !== "agent" && identity.type !== "service")
      || !config || config.status !== "active" || config.workspaceId !== leased.workspaceId
      || config.agentIdentityId !== leased.agentIdentityId) {
      outcomes.set(leased.id, "invalid_binding");
      await release();
      continue;
    }
    const activation = sessionHistoryByBinding.get(`${leased.id}\0${leased.generation}`);
    if (activation?.contextMode === "fresh" && activation.conversationSequenceAtActivation === undefined) {
      outcomes.set(leased.id, "invalid_binding");
      await release();
      continue;
    }
    if (activation?.contextMode === "fresh") {
      await options.store.setCursor(
        options.conversationId,
        leased.agentIdentityId,
        activation.conversationSequenceAtActivation!,
      );
    }
    const runtime = runtimeForBinding(host, leased);
    if (!runtime) {
      outcomes.set(leased.id, "runtime_unavailable");
      await release();
      continue;
    }
    let managedSessionState: "active" | "suspended" | "unavailable" | undefined;
    let interruptedWakeRecovered = false;
    let recoveredWakeBinding: ConversationAgentBindingRecord | undefined;
    if (leased.runtimeOwnerId !== undefined) {
      if (!leased.runtimeOwnerId.trim()) {
        outcomes.set(leased.id, "invalid_binding");
        await release();
        continue;
      }
      if (!runtime.getManagedSession && !runtime.listManagedSessions) {
        outcomes.set(leased.id, "runtime_unavailable");
        await release();
        continue;
      }
      let ownedSession: Awaited<ReturnType<typeof getManagedRuntimeSession>>;
      try {
        ownedSession = await withRuntimeTimeout(
          getManagedRuntimeSession(runtime, leased.runtimeSessionId, leased.runtimeOwnerId, statusTimeoutMs),
          statusTimeoutMs,
          "Runtime session listing",
        );
      } catch {
        outcomes.set(leased.id, "runtime_uncertain");
        await release();
        continue;
      }
      if (!ownedSession) {
        if (leased.state !== "paused") {
          const verifiedAt = now().toISOString();
          const offline = await options.store.updateBindingState(
            leased.id,
            leased.generation,
            options.leaseOwner,
            "offline",
            verifiedAt,
            verifiedAt,
            leased.state,
            {
              managedSessionMissingAt: verifiedAt,
              ...((leased.state === "sleeping" || leased.state === "waking")
                ? { wakeRequestedAt: null }
                : {}),
            },
          );
          outcomes.set(leased.id, offline ? "runtime_offline" : "runtime_uncertain");
        } else {
          outcomes.set(leased.id, "session_metadata_unavailable");
        }
        await release();
        continue;
      }
      managedSessionState = ownedSession.state;
      if (managedSessionState === "unavailable") {
        const reason = ownedSession.unavailableReason;
        outcomes.set(leased.id, reason === "session_metadata_unavailable" || reason === "session_transcript_invalid" ? reason : "runtime_uncertain");
        await release();
        continue;
      }
      if (options.resumeQueued && !await renew()) {
        outcomes.set(leased.id, "lease_unavailable");
        await release();
        continue;
      }
      if (managedSessionState === "active" && runtime.connectManaged) {
        try {
          await options.authorizeExecution?.(leased, options.actorIdentityId);
          if (!await hasCurrentLease(leased)) throw new Error("Managed binding lease changed before connection");
          const connected = await withRuntimeTimeout(
            runtime.connectManaged(leased.runtimeSessionId, leased.runtimeOwnerId),
            statusTimeoutMs,
            "Runtime living-worker connection",
          );
          if (connected.id !== leased.runtimeSessionId || connected.ownerId !== leased.runtimeOwnerId) throw new Error("Runtime connected a different identity");
        } catch {
          outcomes.set(leased.id, "runtime_uncertain");
          await release();
          continue;
        }
      }
      if (((leased.state === "paused" && options.resumePaused) || options.resumeQueued) && managedSessionState === "suspended") {
        if (!runtime.resume) {
          outcomes.set(leased.id, "runtime_unavailable");
          await release();
          continue;
        }
        let resumed: { id: string; ownerId: string };
        try {
          await options.authorizeExecution?.(leased, options.actorIdentityId);
          if (!await hasCurrentLease(leased)) throw new Error("Managed binding lease changed before resume");
          resumed = await withRuntimeTimeout(
            resumeManagedRuntimeSession(runtime, leased.runtimeSessionId, leased.runtimeOwnerId,
              leased.state === "paused" ? { allowStopped: true } : undefined),
            options.resumeTimeoutMs ?? runtimeOperationTimeoutMs(runtime, "resumeMs", resumeTimeoutMs),
            "Runtime session resume",
          );
        } catch {
          // An unsuccessfully reopened worker is not connected. Preserve both
          // cursors and leave explicit Reconnect able to retry the same session.
          if (options.resumeQueued && !lost && leased.state === "connected") {
            await options.store.updateBindingState(leased.id, leased.generation, options.leaseOwner,
              "offline", leased.lastVerifiedAt, now().toISOString(), "connected");
          }
          outcomes.set(leased.id, "session_resume_failed");
          await release();
          continue;
        }
        if (resumed.id !== leased.runtimeSessionId || resumed.ownerId !== leased.runtimeOwnerId) {
          outcomes.set(leased.id, "runtime_uncertain");
          await release();
          continue;
        }
        managedSessionState = "active";
      }
      if (leased.state === "waking") {
        if (!await renew() || !await hasCurrentLease(leased)) {
          outcomes.set(leased.id, "lease_unavailable");
          await release();
          continue;
        }
        if (!runtime.resume) {
          outcomes.set(leased.id, "runtime_unavailable");
          await release();
          continue;
        }
        let resumed: { id: string; ownerId: string } | undefined;
        try {
          // Resume is idempotent and serialized by Runtime. Calling it for an already-
          // active worker also waits out any interrupted suspend/resume transition.
          await options.authorizeExecution?.(leased, options.actorIdentityId);
          if (!await hasCurrentLease(leased)) throw new Error("Managed binding lease changed before resume");
          resumed = await withRuntimeTimeout(
            resumeManagedRuntimeSession(runtime, leased.runtimeSessionId, leased.runtimeOwnerId),
            options.resumeTimeoutMs ?? runtimeOperationTimeoutMs(runtime, "resumeMs", resumeTimeoutMs),
            "Runtime session resume",
          );
        } catch {
          // A timed-out request may still complete inside Runtime; retain the sleeping fence.
        }
        if (resumed && (resumed.id !== leased.runtimeSessionId || resumed.ownerId !== leased.runtimeOwnerId)) {
          outcomes.set(leased.id, "runtime_uncertain");
          await release();
          continue;
        }
        if (resumed) {
          managedSessionState = "active";
        } else {
          const sleeping = await options.store.updateBindingState(
            leased.id,
            leased.generation,
            options.leaseOwner,
            "sleeping",
            leased.lastVerifiedAt,
            now().toISOString(),
            "waking",
            { sleptAt: null, wakeRequestedAt: null },
          );
          if (!sleeping) {
            outcomes.set(leased.id, "runtime_uncertain");
            await release();
            continue;
          }
          // Reattach behind the sleeping fence so the next message retries the
          // idempotent owner-scoped wake.
          interruptedWakeRecovered = true;
          recoveredWakeBinding = sleeping;
          managedSessionState = ownedSession.state;
        }
      }
    }
    let status: "idle" | "working" | "offline" | "uncertain" | "suspended";
    if ((leased.state === "sleeping" || interruptedWakeRecovered) && managedSessionState === "suspended") {
      // The owner-scoped listing is authoritative for a sleeping binding; a suspended
      // Runtime session may correctly report offline to ordinary status queries.
      status = "suspended";
    } else {
      try {
        status = await withRuntimeTimeout(
          runtime.status(leased.runtimeSessionId),
          statusTimeoutMs,
          "Runtime status query",
        );
      } catch {
        status = "uncertain";
      }
    }
    if (leased.state === "paused" && options.resumePaused && status !== "idle") {
      outcomes.set(leased.id, status === "offline" ? "runtime_offline" : "runtime_uncertain");
      await release();
      continue;
    }
    const verifiedAt = now().toISOString();
    let remainsSleeping = leased.state === "sleeping" || interruptedWakeRecovered;
    if (leased.state === "waking" && !interruptedWakeRecovered && status !== "idle") {
      const sleeping = await options.store.updateBindingState(
        leased.id,
        leased.generation,
        options.leaseOwner,
        "sleeping",
        leased.lastVerifiedAt,
        verifiedAt,
        "waking",
        { sleptAt: null, wakeRequestedAt: null },
      );
      if (!sleeping) {
        outcomes.set(leased.id, "runtime_uncertain");
        await release();
        continue;
      }
      recoveredWakeBinding = sleeping;
      interruptedWakeRecovered = true;
      remainsSleeping = true;
    }
    if (!remainsSleeping && status === "uncertain") {
      outcomes.set(leased.id, "runtime_uncertain");
      await release();
      continue;
    }
    if (!remainsSleeping && status === "offline") {
      outcomes.set(leased.id, "runtime_offline");
      if (leased.state !== "paused") {
        await options.store.updateBindingState(
          leased.id,
          leased.generation,
          options.leaseOwner,
          "offline",
          verifiedAt,
          verifiedAt,
        );
      }
      await release();
      continue;
    }
    // Reconnect/resume can itself span several heartbeats. Never hand off a
    // route after a refused proof, even when Runtime eventually returns idle.
    if (options.resumeQueued && !await renew()) {
      outcomes.set(leased.id, "lease_unavailable");
      await release();
      continue;
    }
    const connected = options.markConnected === false || remainsSleeping
      ? recoveredWakeBinding ?? leased
      : await options.store.updateBindingState(
        leased.id,
        leased.generation,
        options.leaseOwner,
        "connected",
        verifiedAt,
        verifiedAt,
        leased.state === "waking" ? "waking" : leased.state === "paused" ? "paused" : undefined,
        leased.state === "waking"
          ? { lastActiveAt: verifiedAt, wakeRequestedAt: null }
          : { lastActiveAt: verifiedAt },
      );
    if (!connected) {
      await release();
      continue;
    }
    outcomes.set(connected.id, "attached");
    records.push(connected);
    bindings.push({
      authorizeExecution: options.authorizeExecution ? actor => options.authorizeExecution!(connected, actor) : undefined,
      participantId: connected.agentIdentityId,
      sessionId: connected.runtimeSessionId,
      runtime,
      wakePolicy: connected.wakePolicy,
      contextSequenceFloor: activation?.contextMode === "fresh"
        ? activation.conversationSequenceAtActivation
        : undefined,
      maxMessages: config.recentContextMessages ?? DEFAULT_RECENT_CONTEXT_MESSAGES,
      maxTokens: config.recentContextTokens ?? DEFAULT_RECENT_CONTEXT_TOKENS,
      diagnosticBinding: { id: connected.id, generation: connected.generation, workspaceId: connected.workspaceId,
        runtimeAdapter: connected.runtimeAdapter, runtimeOwnerId: connected.runtimeOwnerId },
      isSleeping: remainsSleeping,
      prepareAuthoredTurn: async trigger => (await prepareLinkedAuthoredInvocationTurn(options.store, options.client, trigger,
        { identityId: connected.agentIdentityId, bindingId: connected.id, generation: connected.generation },
        { owner: options.leaseOwner, now }))?.input,
      verifyLease: async () => {
        const checkedAt = now();
        return options.store.renewBindingLease(
          connected.id,
          connected.generation,
          options.leaseOwner,
          checkedAt.toISOString(),
          new Date(checkedAt.getTime() + leaseDurationMs).toISOString(),
        );
      },
      ensureAwake: connected.runtimeOwnerId ? async actorIdentityId => {
        const latest = await options.store.getBinding(connected.id);
        if (!latest || latest.generation !== connected.generation
          || !sameExecutionTarget(latest, connected)
          || latest.runtimeSessionId !== connected.runtimeSessionId
          || latest.runtimeOwnerId !== connected.runtimeOwnerId) {
          throw new Error("Managed binding changed before wake");
        }
        if (latest.state !== "sleeping" && latest.state !== "waking") return;
        const ownerId = latest.runtimeOwnerId;
        if (!ownerId || (!runtime.getManagedSession && !runtime.listManagedSessions)) {
          throw new Error("Managed session listing is unavailable");
        }
        const requestedAt = now().toISOString();
        const waking = await options.store.updateBindingState(
          latest.id,
          latest.generation,
          options.leaseOwner,
          "waking",
          latest.lastVerifiedAt,
          requestedAt,
          latest.state,
          // A prior suspend no longer proves the session is asleep once wake starts.
          { sleptAt: null, wakeRequestedAt: latest.wakeRequestedAt ?? requestedAt },
        );
        if (!waking) throw new Error("Managed binding lease changed before wake");
        const notify = (record: ConversationAgentBindingRecord, phase: "requested" | "succeeded" | "failed") => {
          try { options.onWakeTransition?.({ workspaceId: record.workspaceId, conversationId: record.conversationId,
            agentIdentityId: record.agentIdentityId, state: record.state }, phase); } catch { /* Observation cannot affect delivery. */ }
        };
        notify(waking, "requested");
        try {
          const owned = await withRuntimeTimeout(
            getManagedRuntimeSession(runtime, latest.runtimeSessionId, ownerId, statusTimeoutMs),
            statusTimeoutMs,
            "Runtime session listing",
          );
          if (!owned) {
            const verifiedAt = now().toISOString();
            const offline = await options.store.updateBindingState(
              latest.id,
              latest.generation,
              options.leaseOwner,
              "offline",
              verifiedAt,
              verifiedAt,
              "waking",
              { wakeRequestedAt: null, managedSessionMissingAt: verifiedAt },
            );
            if (!offline) throw new Error("Managed binding lease changed during missing-session recovery");
            notify(offline, "failed");
            return "missing";
          }
          if (owned.state === "unavailable") {
            throw new Error("Managed Runtime session is unavailable");
          }
          if (!runtime.resume) throw new Error("Managed Runtime resume is unavailable");
          await options.authorizeExecution?.(latest, actorIdentityId);
          if (!await hasCurrentLease(waking)) throw new Error("Managed binding lease changed before resume");
          // Recheck after inventory and authorization. Runtime serializes idempotent
          // resume with suspend; automatic wake never clears its explicit-stop guard.
          const resumed = await withRuntimeTimeout(
            resumeManagedRuntimeSession(runtime, latest.runtimeSessionId, ownerId),
            options.resumeTimeoutMs ?? runtimeOperationTimeoutMs(runtime, "resumeMs", resumeTimeoutMs),
            "Runtime session resume",
          );
          if (resumed.id !== latest.runtimeSessionId || resumed.ownerId !== ownerId) {
            throw new Error("Runtime resumed a different managed session");
          }
          const status = await withRuntimeTimeout(
            runtime.status(latest.runtimeSessionId),
            statusTimeoutMs,
            "Runtime status query",
          );
          if (status !== "idle") throw new Error("Managed Runtime session is not verified idle");
          const verifiedAt = now().toISOString();
          const awake = await options.store.updateBindingState(
            latest.id,
            latest.generation,
            options.leaseOwner,
            "connected",
            verifiedAt,
            verifiedAt,
            "waking",
            { lastActiveAt: verifiedAt, wakeRequestedAt: null },
          );
          if (!awake) throw new Error("Managed binding lease changed during wake");
          notify(awake, "succeeded");
        } catch (error) {
          const sleeping = await options.store.updateBindingState(
            latest.id,
            latest.generation,
            options.leaseOwner,
            "sleeping",
            latest.lastVerifiedAt,
            now().toISOString(),
            "waking",
            { sleptAt: null, wakeRequestedAt: null },
          ).catch(() => undefined);
          if (sleeping) notify(sleeping, "failed");
          throw error;
        }
      } : undefined,
      onTurnSettled: connected.runtimeOwnerId ? async () => {
        const timestamp = now().toISOString();
        const touched = await options.store.updateBindingState(
          connected.id,
          connected.generation,
          options.leaseOwner,
          "connected",
          connected.lastVerifiedAt,
          timestamp,
          "connected",
          { lastActiveAt: timestamp },
        );
        if (!touched) throw new Error("Could not persist managed binding activity");
      } : undefined,
    });
    }

    // Stop and drain provisional renewal before transferring every surviving lease. Draining
    // first prevents an already-started renewal from racing a later close/release.
    await Promise.all([...provisionalRenewals.keys()].map(stopProvisional));
    return new RestoredConversationBindings(
      bindings,
      outcomes,
      records,
      options.store,
      options.leaseOwner,
      leaseDurationMs,
      now,
    );
  } catch (error) {
    await Promise.allSettled([...provisionalRenewals.keys()].map(releaseProvisional));
    throw error;
  }
}
