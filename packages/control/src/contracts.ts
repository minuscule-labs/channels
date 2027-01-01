/** Compact, privileged projection: never includes prompts, skills or Runtime identifiers. */
export interface LocalAgentProfileSummary {
  identityId: string;
  capturedAt: string;
  running?: Pick<LocalRuntimeSessionProfile, "model" | "reasoning">;
  saved?: { model?: { provider: string; id: string }; reasoningLevel?: LocalReasoningLevel };
}
export interface LocalConversationAgentProfiles {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  agents: LocalAgentProfileSummary[];
}
import type { DiagnosticDetail, DiagnosticHistory, DeliveryHistory, DeliveryDetail } from "@minu/channels-relay";
import type { ConversationPreset, ConversationSetup, ConversationCreationSetup, ConversationSettings } from "@minu/channels-relay";
export type { ConversationPreset, ConversationSetup, ConversationCreationSetup, ConversationSettings } from "@minu/channels-relay";

export interface LocalConversationSettings {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  settings: ConversationSettings;
}
export interface UpdateConversationSettingsInput extends ConversationSetup { expectedRevision: number }

export interface LocalConversationPresets {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  presets: ConversationPreset[];
}

export interface SaveConversationPresetInput extends Pick<ConversationPreset, "participants" | "guidance"> {
  name: string;
  expectedRevision: number | null;
}

export interface CreateLocalConversationInput extends ConversationSetup {
  /** Retain across retries so a lost response cannot create a duplicate. */
  id: string;
  name: string;
  /** Public navigation metadata, independent of the private creation setup. */
  folderId?: string | null;
  workingFolder?: { path: string } | { relativePath: string };
}

export interface LocalConversationCreationSetup {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  setup: ConversationCreationSetup | null;
}

export const LOCAL_CONTROL_PROTOCOL_VERSION = 25 as const;

export type LocalReasoningLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface LocalRuntimeModelOption {
  provider: string;
  id: string;
  name: string;
  reasoning: boolean;
  enabled: boolean;
}

export interface LocalRuntimeModelRef {
  provider: string;
  id: string;
}

export interface LocalRuntimeSkillOption {
  id: string;
  name: string;
  description: string;
}

export interface LocalRuntimeOptions {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  workspaceId: string;
  models: LocalRuntimeModelOption[];
  reasoningLevels: LocalReasoningLevel[];
  modelPolicyConfigured: boolean;
  skills: LocalRuntimeSkillOption[];
  defaultModel?: LocalRuntimeModelRef;
  defaultReasoningLevel?: LocalReasoningLevel;
}

export interface LocalAgentRuntimeOptions extends LocalRuntimeOptions {
  identityId: string;
  skillSelectionConfigured: boolean;
  selectedSkillIds: string[];
}

export interface UpdateLocalRuntimeModelPolicyInput {
  enabledModels: LocalRuntimeModelRef[];
}

/** Browser-facing agent API credential administration contract; summaries never include secrets or digests. */
export type AgentCredentialCapability = "conversation.inspect" | "conversation.read" | "conversation.thread.create" | "terminal.control" | "browser.control" | "routine.read" | "routine.create" | "routine.manage";
export interface AgentCredentialGrant { conversationId: string; includeThreads: boolean }
export type AgentCredentialScopeInput =
  | { mode: "generic"; grants: AgentCredentialGrant[] }
  | ({ mode: "locked" } & AgentCredentialGrant);
export interface LocalAgentCredentialSummary {
  id: string;
  workspaceId: string;
  principalIdentityId: string;
  requestId: string;
  name: string;
  externalAgent?: import("@minu/channels-core/types").ExternalAgentIdentity;
  capabilities: AgentCredentialCapability[];
  scope: AgentCredentialScopeInput;
  revision: number;
  secretGeneration: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  revokedAt?: string;
}
/** The raw secret is returned once; callers must keep it out of caches, URLs, storage and logs. */
export interface LocalAgentCredentialIssue { credential: LocalAgentCredentialSummary; secret: string }
export interface CreateLocalAgentCredentialInput {
  requestId: string;
  name: string;
  externalAgentName?: string;
  capabilities: AgentCredentialCapability[];
  scope: AgentCredentialScopeInput;
  expiresAt?: string;
}
export interface UpdateLocalAgentCredentialInput {
  expectedRevision: number;
  name?: string;
  externalAgentName?: string;
  capabilities?: AgentCredentialCapability[];
  scope?: AgentCredentialScopeInput;
  expiresAt?: string;
}

export interface LocalCurrentSession {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  identityId: string;
}

export type { WorkspacePresetDefinition, WorkspaceCompositionPlan, WorkspaceCompositionRequest, WorkspaceComposition } from "@minu/channels-relay";
export interface WorkspaceCompositionSummary { requestId: string; name: string; workspaceId: string; state: "pending" | "complete"; createdAt: string }

export interface ProvisionLocalWorkspaceInput {
  slug: string;
  name: string;
  rootUri: string;
}

export interface ProvisionLocalWorkspaceResult {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  workspaceId: string;
  conversationId: string;
}

export interface LocalControlHealth {
  status: "ok";
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
}

export interface CreateWorkspaceAgentFromAccountTemplateInput {
  templateId: string;
  expectedTemplateVersion: number;
  displayName: string;
  mentionHandle: string;
}

export interface CreateWorkspaceAgentFromAccountTemplateResult {
  identity: import("@minu/channels-core/types").Identity;
  member: import("@minu/channels-core/types").WorkspaceMember;
  templateVersion: number;
}

export interface LocalWorkspaceAgentConfigurationSummary {
  identityId: string;
  configured: boolean;
  personaConfigured: boolean;
  runtimeConfigured: boolean;
  /** Authenticated local-control display label; never exposed by public Conversation APIs. */
  runtimeAdapter?: string;
  /** Saved choices for future sessions, not a live Runtime observation. */
  model?: { provider: string; id: string };
  reasoningLevel?: LocalReasoningLevel;
  modelConfigured: boolean;
  reasoningConfigured: boolean;
  skillsConfigured: boolean;
  selectedSkillCount: number;
  status: "active" | "disabled" | "unconfigured";
  boundConversationCount: number;
  changesApplyToNewSessions: true;
}

export type LocalAccountLibraryItem = import("@minu/channels-relay").AccountLibraryItem;
export type LocalAccountLibraryContent = import("@minu/channels-relay").AccountLibraryContent;
export type UpdateLocalAccountLibraryItemInput = { expectedVersion: number } & (
  | { action: "save"; content: LocalAccountLibraryContent }
  | { action: "archive" }
);

export type LocalAuthoredDocument = import("@minu/channels-relay").AuthoredDocument;
export type LocalAuthoredDocumentRevision = import("@minu/channels-relay").AuthoredDocumentRevision;
export type LocalAuthoredDocumentSummary = Omit<LocalAuthoredDocument, "content">;

export interface LocalAuthoredSkillInvocationInput {
  documentId: string;
  source: "workspace" | "channel";
  revision: number;
  arguments: string;
  /** Explicit stable identity IDs, never mention aliases or broadcast. */
  to: string[];
}

export interface LocalAuthoredSkillInvocationReceipt extends LocalAuthoredSkillInvocationInput {
  id: string;
  requestId: string;
  workspaceId: string;
  conversationId: string;
  actorIdentityId: string;
  name: string;
  acceptedAt: string;
  /** Acceptance acknowledgment only; not a delivery or completion state. */
  acceptance: "accepted";
}

/** Explicit selection of one accepted own operation; neither field is normalized or substituted. */
export interface PublishLocalAuthoredSkillInvocationInput {
  requestId: string;
  invocationId: string;
}

/** Browser-safe observation of publication only, never retry permission or Runtime completion. */
export type LocalAuthoredSkillInvocationPublicationReceipt =
  | { requestId: string; invocationId: string; status: "not_linked" }
  | { requestId: string; invocationId: string; status: "not_observed" | "observed"; messageId: string };

/** Published authored metadata only. Catalog presence is not invocation capability. */
export interface LocalConversationAuthoredSkillCatalog {
  workspaceId: string;
  conversationId: string;
  channelId: string;
  availability: "not_checked";
  /** Session-reference hints only; acceptance and dispatch remain authoritative. */
  agents?: Array<{
    identityId: string;
    state: "ready" | "unavailable";
    supported: boolean;
    skills: Array<{ documentId: string; source: "workspace" | "channel"; revision: number; contentHash: string }>;
    /** Sanitized configured native IDs; not a native invocation grant. */
    harness: string[];
  }>;
  skills: Array<{
    documentId: string;
    source: "workspace" | "channel";
    revision: number;
    contentHash: string;
    name: string;
    description: string;
  }>;
}

export interface LocalConversationAuthoredContext {
  workspaceId: string;
  conversationId: string;
  channelId: string;
  capturedAt: string;
  published: import("@minu/channels-relay").AuthoredContextSnapshot;
  instructions?: string;
  agents: Array<{
    identityId: string;
    status: "not_started" | "legacy" | "applied" | "pending" | "unavailable";
    applied?: import("@minu/channels-relay").AuthoredContextReference[];
  }>;
  changesApplyToNewSessions: true;
}

export interface CreateLocalAuthoredDocumentInput {
  /** Explicit atomic save + activation; omitted retains legacy draft creation. */
  action?: "commit";
  kind: "instructions" | "skill";
  conversationId?: string;
  name?: string;
  description?: string;
  content: string;
}

export type UpdateLocalAuthoredDocumentInput = { expectedVersion: number } & (
  | { action: "save" | "commit"; name?: string; description?: string; content: string }
  | { action: "publish" | "archive" }
);

export interface LocalWorkspaceConfigurationSummary {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  workspaceId: string;
  rootConfigured: boolean;
  notesFolderConfigured: boolean;
  /** Absent means automatic managed-agent sleep is off. */
  idleSleepTimeoutMs?: number;
  turnTimeoutMs?: number;
  agents: LocalWorkspaceAgentConfigurationSummary[];
}

/** Private launch configuration returned only by authenticated local control for one agent. */
export interface LocalWorkspaceAgentConfiguration {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  workspaceId: string;
  identityId: string;
  instructions:
    | { source: "none" }
    | { source: "inline"; text: string }
    | { source: "managed_reference" };
  runtimeAdapter?: string;
  modelProvider?: string;
  modelId?: string;
  reasoningLevel?: LocalReasoningLevel;
  skillIds?: string[];
  accountSkills?: { ownerIdentityId: string; skillIds: string[] };
  workspaceSkillIds?: string[];
  /** Maximum ephemeral, Conversation-derived handoff brief included when a fresh Runtime session starts. */
  handoffSummaryTokens: number;
  /** Maximum recent Conversation context included on each Runtime turn. */
  recentContextTokens: number;
  /** Maximum recent Conversation messages considered on each Runtime turn. */
  recentContextMessages: number;
  status: "active" | "disabled";
  changesApplyToNewSessions: true;
}

export interface UpdateLocalWorkspaceConfigurationInput {
  rootUri?: string;
  notesFolderId?: string | null;
  /** Null explicitly turns automatic sleep off. */
  idleSleepTimeoutMs?: number | null;
  turnTimeoutMs?: number | null;
}

/** Presentation-safe private Conversation scope; absolute Workspace paths never leave local control. */
export interface LocalConversationWorkingFolder {
  relativePath: string;
  position: number;
  primary: boolean;
}

export interface LocalConversationWorkingFolders {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  workspaceId: string;
  conversationId: string;
  inheritedFromWorkspace: boolean;
  folders: LocalConversationWorkingFolder[];
  changesApplyToNewSessions: true;
  enforcement: "advisory";
}

/** Complete replacement. Folder picker selections use `path`; saved rows use `relativePath`. */
export interface LocalConversationWorkingFolderPreview {
  relativePath: string;
}

export interface UpdateLocalConversationWorkingFoldersInput {
  folders: Array<{
    path?: string;
    relativePath?: string;
    primary: boolean;
  }>;
}

/** Presentation-safe view of a private local PTY. Output and absolute paths are never Conversation events. */
export interface LocalTerminalSession {
  epoch?: string;
  persistent?: boolean;
  attachmentState?: "unavailable";
  id: string;
  workspaceId: string;
  conversationId: string;
  host: "local";
  state: "running" | "exited" | "stopped";
  createdAt: string;
  endedAt?: string;
  exitCode?: number;
  signal?: number;
  firstSequence: number;
  nextSequence: number;
}

/** Browser-visible approval. A session ID is present only after successful creation. */
export interface TerminalShare {
  id: string;
  agentName: string;
  sessionId?: string;
}
export type TerminalShareDecision = "approve" | "deny" | "revoke";
/** Native module availability only; successful shell creation is separate. */
export interface LocalTerminalSupport { state: "available" | "unavailable"; message?: string; persistence?: boolean }
export interface LocalTerminalSessions { sessions: LocalTerminalSession[]; support: LocalTerminalSupport }

export interface UpdateLocalWorkspaceAgentConfigurationInput {
  /** Complete replacement selection from the authenticated account. Empty clears. */
  accountSkillIds?: string[];
  workspaceSkillIds?: string[];
  personaPrompt?: string | null;
  runtimeAdapter?: string | null;
  modelProvider?: string | null;
  modelId?: string | null;
  reasoningLevel?: LocalReasoningLevel | null;
  /** null removes the saved list, so the harness uses its own current skills. */
  skillIds?: string[] | null;
  handoffSummaryTokens?: number | null;
  recentContextTokens?: number | null;
  recentContextMessages?: number | null;
  status?: "active" | "disabled";
}

export interface LocalControlCapabilities {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  features: {
    currentSession: boolean;
    conversationAgentStatus: boolean;
    workspaceConfigRead: boolean;
    workspaceConfigWrite: boolean;
    conversationWorkingFolders: boolean;
    agentCreate: boolean;
    agentRuntimeOptions: boolean;
    agentSkills: boolean;
    authoredContent?: boolean;
    authoredSkillPublication?: boolean;
    /** Authenticated durable steering routes; exact-turn eligibility is checked per agent. */
    messageSteering?: boolean;
    /** Authenticated viewer-specific pending projections and guarded mutations. */
    pendingMessageEdits?: boolean;
    agentStart: boolean;
    agentReplace: boolean;
    agentStop: boolean;
    agentBulkStart: boolean;
    agentBulkStop: boolean;
    agentBulkReplace?: boolean;
    agentBulkFresh?: boolean;
    sessionLifecycleMarkers?: boolean;
    steer: boolean;
    interrupt: boolean;
    reconnect: boolean;
  };
  /** Present only when this control listener serves the agent API; derived from its bound loopback address. */
  agentApi?: { inspectionUrl?: string; terminalControlUrl?: string; browserControlUrl?: string };
}

export type LocalConversationAgentState =
  | "unbound"
  | "starting"
  | "idle"
  | "sleeping"
  | "waking"
  | "running"
  | "disconnected"
  | "offline"
  | "stopped"
  | "disabled"
  | "uncertain";

export type LocalWakePolicy = "mentions" | "direct_mentions" | "all_messages" | "muted";
export type LocalSessionContextMode = "with_context" | "fresh";

/** Presentation-safe Relay activity; it deliberately omits Runtime/session internals. */
export interface LocalAgentActivity {
  phase: "running" | "using_tools" | "responding" | "retrying" | "canceling";
  triggerMessageId: string;
  triggerSequence: number;
  startedAt: string;
  queuedTurns: number;
  queuedTurnsExact: boolean;
  retryAttempt?: number;
}

export type LocalLiveCapabilityState = "available" | "unavailable" | "not_verified";

export interface LocalAgentDiagnostics {
  connection: "connected" | "disconnected" | "offline" | "uncertain";
  phase?: LocalAgentActivity["phase"];
  startedAt?: string;
  queuedTurns: number;
  queuedTurnsExact: boolean;
  lastVerifiedAt?: string;
  capabilities: {
    safeActivityEvents: LocalLiveCapabilityState;
    interrupt: LocalLiveCapabilityState;
    reconnectExisting: LocalLiveCapabilityState;
    interactiveAttach: LocalLiveCapabilityState;
    openDiagnostic: LocalLiveCapabilityState;
    liveSkillVerification: LocalLiveCapabilityState;
  };
}

export interface LocalConversationAgent {
  workspaceId: string;
  conversationId: string;
  identityId: string;
  state: LocalConversationAgentState;
  wakePolicy?: LocalWakePolicy;
  /** Hosted only. Direct requests above this conversation sequence are waiting for an offline agent. */
  waitingAfterSequence?: number;
  /** Only public conversation sequences. An absent cursor means the device route has not started. */
  device?: { cursor?: number; turnSequence?: number };
  activity?: LocalAgentActivity;
  capabilities: {
    start: boolean;
    replace: boolean;
    stop: boolean;
    /** Explicit owner-scoped worker shutdown/restart, independent of live status. */
    recover?: boolean;
    steer: boolean;
    interrupt: boolean;
    reconnect: boolean;
  };
  lastVerifiedAt?: string;
  diagnostics?: LocalAgentDiagnostics;
}

export type LocalAgentAction = "start" | "start-fresh" | "reconnect" | "replace" | "replace-fresh" | "stop" | "stop-runtime" | "restart-runtime" | "cancel" | "start-all" | "stop-all" | "replace-all" | "replace-all-fresh";

/** An exact browser intent. Reuse its ID only to inspect it, never to retry an uncertain mutation. */
export interface LocalAgentActionInput {
  requestId: string;
  action: LocalAgentAction;
  identityId?: string;
}

/** In-process lifecycle receipt, independent of optional diagnostics and Runtime status reads.
 * Missing receipts (including after host restart) mean unconfirmed, never failed or safe to replay. */
export interface LocalAgentActionReceipt extends LocalAgentActionInput {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  state: "pending" | "succeeded" | "failed" | "unconfirmed";
  requestedAt: number;
  completedAt?: number;
  error?: string;
  results?: LocalBulkAgentLifecycleResult[];
}

export interface LocalConversationAgentsResponse {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  agents: LocalConversationAgent[];
}

/** Active turns projected onto sidebar parents; no Runtime/session details. */
export interface LocalWorkspaceActivity {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  workspaceId: string;
  workingConversationIds: string[];
}

/** Minimal issue notice safe to show in a shared Conversation timeline. */
export interface LocalTurnFailureNotice {
  participant: {
    identityId: string;
    displayLabel: string;
  };
  /** Public Conversation sequence of the message that triggered the failed turn. */
  triggerSequence: number;
  failedAt: string;
}

export interface LocalAgentOperationHistory extends DiagnosticHistory {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  participantIdentityId: string;
  capturedAt: string;
}

export interface LocalAgentOperationDetail {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  participantIdentityId: string;
  capturedAt: string;
  coverage: "available" | "unavailable";
  /** Missing can mean unrecorded, pruned, expired, or not yet persisted. */
  detail?: DiagnosticDetail;
  relations: Array<{ kind: "bulk_parent" | "retired_session_cleanup"; operationId: string }>;
  failures: LocalOperationTurnFailure[];
  failuresUnavailable: boolean;
}

export interface LocalOperationTurnFailure extends LocalTurnFailureDiagnostic {
  /** Correlation is evidence of a targeted turn, not causation. */
  operationRelation: "targeted_trigger" | "uncorrelated" | "unavailable";
}

/** Browser-safe structural contract; Runtime remains an optional, separately versioned adapter. */
export interface LocalRuntimeSessionProfile {
  version: 1;
  capturedAt: string;
  model: { status: "verified"; provider: string; id: string } | { status: "not_verified" };
  reasoning: { status: "verified"; level: LocalReasoningLevel } | { status: "not_verified" };
  skills: { status: "verified"; commandIds: string[]; complete: boolean } | { status: "not_verified" };
}
export const LOCAL_RUNTIME_EVENT_CODES = [
  "bridge_ready", "turn_accepted", "turn_reused", "turn_rejected_conflict",
  "turn_dispatch_requested", "turn_dispatch_returned", "turn_dispatch_failed", "turn_completed", "turn_failed",
  "request_rejected_busy", "steer_requested", "steer_acknowledged", "steer_failed",
  "interrupt_requested", "interrupt_acknowledged", "interrupt_failed", "stop_requested",
] as const;
export type LocalRuntimeEventCode = typeof LOCAL_RUNTIME_EVENT_CODES[number];
export interface LocalRuntimeSessionEvents {
  version: 1;
  source: "runtime_bridge";
  capturedAt: string;
  recordingSince: string;
  eventsDropped: number;
  events: Array<{ sequence: number; observedAt: string; code: LocalRuntimeEventCode }>;
}
export interface LocalAgentDeliveryTrails {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  participantIdentityId: string;
  capturedAt: string;
  availability: "available" | "unavailable" | "changed";
  history?: DeliveryHistory;
  selected?: DeliveryDetail;
  retention: { days: number; terminalLimit: number; eventLimit: number };
}

export interface LocalAgentSessionEvents {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  participantIdentityId: string;
  capturedAt: string;
  availability: "available" | "unavailable" | "changed";
  snapshot?: LocalRuntimeSessionEvents;
}

export interface LocalRuntimeSessionIntegrations {
  version: 1;
  capturedAt: string;
  status: "available" | "partial" | "unsupported" | "unavailable";
  workerId?: string;
  coverage: { configuration: "complete" | "partial" | "unknown"; tools: "complete" | "partial" | "unknown" };
  operations: { inspect: "supported" | "unsupported" | "unknown"; reconnect: "supported" | "unsupported" | "unknown"; reloadConfiguration: "supported" | "unsupported" | "unknown" };
  integrations: Array<{
    id: string; name: string; kind: "mcp" | "native" | "other";
    source: "user" | "project" | "extension" | "native" | "unknown";
    configured: "enabled" | "disabled" | "unknown";
    connection: "disabled" | "connecting" | "connected" | "disconnected" | "authentication_required" | "failed" | "closed" | "not_applicable" | "unknown";
    toolCoverage: "complete" | "partial" | "unknown";
    failureCode?: "connection_failed" | "authentication_required" | "discovery_failed" | "registration_failed";
    offeredCount?: number; registeredCount?: number; callableCount?: number; reachableCount?: number;
  }>;
  tools: Array<{ name: string; integrationId?: string; visibility: "declared" | "discoverable" | "hidden" | "unknown"; routes: Array<"model" | "indirect">; reachability: "reachable" | "not_reachable" | "unknown" }>;
  issues: Array<"configuration_invalid" | "connection_failed" | "authentication_required" | "discovery_failed" | "registration_failed" | "provider_unavailable" | "invalid_observation" | "truncated">;
}

export interface LocalAgentSessionInspection {
  integrations?: LocalRuntimeSessionIntegrations;
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  participantIdentityId: string;
  capturedAt: string;
  availability: "available" | "unbound" | "unavailable" | "changed" | "conflict" | "legacy";
  recorded?: {
    delegation?: "current" | "requires_new_session";
    /** Recorded catalogue generation, not proof that a tool ran or current content access. */
    nativeTools?: "current" | "requires_new_session";
    bindingState: "connected" | "sleeping" | "waking" | "offline" | "replacing" | "stopping" | "paused" | "disabled";
    origin: "started" | "resumed" | "forked" | "restored" | "attached" | "migrated" | "unknown";
    adapter?: string;
    contextMode?: LocalSessionContextMode;
    activationSequence?: number;
    activatedAt?: string;
  };
  running: { status: "available"; profile: LocalRuntimeSessionProfile } | { status: "not_verified" };
  /** Saved launch profile and host limits; recent limits apply on Relay attachment, not only new Runtime sessions. */
  saved: { status: "unconfigured" | "unavailable" } | { status: "available"; profile: {
    updatedAt?: string; adapter?: string; model?: { provider: string; id: string }; reasoningLevel?: LocalReasoningLevel;
    skills: { selection: "default" | "explicit"; ids: string[]; complete: boolean };
    recentContextTokens?: number; recentContextMessages?: number; handoffSummaryTokens?: number;
  } };
  latestStart: "not_verified";
  lastStopBoundary: "not_recorded";
}

export interface LocalAgentDiagnosticReport {
  formatVersion: 1;
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  capturedAt: string;
  conversationId: string;
  participant: { identityId: string; displayLabel: string; availability: "current" | "historical_or_unavailable" };
  snapshot?: Pick<LocalConversationAgent, "state" | "diagnostics" | "lastVerifiedAt">;
  selected: LocalAgentOperationDetail;
  /** Optional independently authorized current-session snapshot; never inferred from selected history. */
  session?: LocalAgentSessionInspection;
  coverage: {
    snapshotUnavailable: boolean;
    truncated: boolean;
    notes: string[];
  };
}

/** Safe local projection of one durable Relay turn-failure record. */
export interface LocalTurnFailureDiagnostic {
  /** Public Conversation trigger; never the private trigger message reference. */
  triggerSequence: number;
  participant: {
    identityId: string;
    displayLabel: string;
  };
  causeCategory: "turn_timeout" | "runtime_request_timeout" | "runtime_offline" | "runtime_rejected" | "authentication_required" | "claude_skills_unavailable" | "claude_skill_discovery_failed" | "response_delivery_failed" | "unknown";
  failedAt: string;
  elapsedMs: number;
  attemptCount: number;
  deliveryOutcome: "pending" | "delivered" | "delivery_rejected" | "delivery_timed_out" | "cursor_commit_failed";
  remediation: {
    code: "retry_or_start_new_session" | "retry_request" | "reconnect_agent" | "open_runtime_diagnostic" | "review_agent_skills" | "retry_skill_discovery" | "check_connection_and_retry" | "sign_in_claude" | "sign_in_codex" | "sign_in_pi" | "sign_in_runtime";
    label: string;
  };
}

export interface LocalConversationTurnFailuresResponse {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  /** Minimal notices are visible to active Conversation participants. */
  notices: LocalTurnFailureNotice[];
  /** Detailed in-app diagnostics are restricted to active Workspace owners/admins. */
  diagnostics: LocalTurnFailureDiagnostic[];
}

export type LocalBulkAgentLifecycleReason =
  | "already_running"
  | "already_idle"
  | "busy"
  | "unconfigured"
  | "offline"
  | "new_session_required"
  | "uncertain"
  | "unavailable";

export interface LocalBulkAgentLifecycleResult {
  identityId: string;
  outcome: "started" | "stopped" | "skipped" | "failed";
  reason?: LocalBulkAgentLifecycleReason;
}

export interface LocalBulkAgentLifecycleResponse {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  results: LocalBulkAgentLifecycleResult[];
}

/** Private execution-host resource metadata; never public Conversation content. */
export interface LocalSurfaceLease { epoch: number; token: string; actor: { kind: "human" | "agent"; id: string; generation?: number }; expiresAt: number }
export interface LocalManagedBrowser { id: string; workspaceId: string; conversationId: string; host: "local"; state: "running" | "closed"; url: string; title: string; width: number; height: number; canGoBack: boolean; canGoForward: boolean; inputEpoch: number }

/** Member-safe recorded transitions, separate from messages and privileged diagnostics. */
export type { SessionMarker } from "@minu/channels-relay";
export interface LocalConversationSessionMarkers {
  protocolVersion: typeof LOCAL_CONTROL_PROTOCOL_VERSION;
  conversationId: string;
  markers: import("@minu/channels-relay").SessionMarker[];
  nextCursor?: string;
  coverage: { explicitActions: true; automaticTransitions: false; compaction: false; retentionLimit: number };
}

export interface RoutineSchedule {
  firstDueAtMs: number;
  rrule: string;
  tzid: string;
}

export interface RoutineDefinition extends RoutineSchedule {
  /** Omit on create for message delivery; omit on edit to preserve the stored mode. */
  mode?: "message" | "background";
  /** Exclusive deadline. Omit to preserve on edit; null explicitly removes it. */
  endsAtMs?: number | null;
  name: string;
  kind: "prompt" | "playbook" | "workflow";
  instructions: string;
}

export interface CreateRoutineInput extends RoutineDefinition {
  requestId: string;
  conversationId: string;
  agentIdentityId: string;
  paused: boolean;
}

export interface LocalRoutine extends CreateRoutineInput {
  lastRun?: Pick<RoutineRun, "observedAtMs" | "outcome">;
  id: string;
  endsAtMs: number | null;
  ended: boolean;
  revision: number;
  nextDueAtMs: number;
}

export type RoutineChange = { expectedRevision: number } & (
  | { action: "edit"; definition: RoutineDefinition }
  | { action: "run_now"; requestId: string }
  | { action: "turn_on" | "turn_off" | "delete" }
);

export interface RoutineRun {
  id: number;
  routineId: string;
  revision: number;
  dueAtMs: number | null;
  observedAtMs: number;
  skippedCount: number;
  outcome: "dry_run" | "access_revoked" | "conversation_inactive" | "sent" | "delivery_unknown"
    | "agent_busy" | "agent_unavailable" | "agent_muted" | "canceled" | "failed" | "running" | "quiet" | "reported";
}
