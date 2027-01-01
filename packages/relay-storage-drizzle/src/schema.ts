export * from "./team-auth-schema.ts";
import type { SessionMarkerRecord, PendingMessageBatch } from "@minu/channels-relay";
import { sql } from "drizzle-orm";
import type { AgentCredentialRecord } from "./agent-credentials.ts";
import type { WorkspaceComposition, WorkspaceAgentConfig, AccountLibraryItem, AuthoredInvocationTarget } from "@minu/channels-relay";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Device keys and proof/credential digests stay in the private Relay database.
export const executionHosts = sqliteTable("execution_hosts", {
  id: text("id").primaryKey(),
  serviceId: text("service_id").notNull(),
  ownerIdentityId: text("owner_identity_id").notNull(),
  ownerAccountId: text("owner_account_id").notNull(),
  label: text("label").notNull(),
  publicKey: text("public_key").notNull(),
  proofHash: text("proof_hash"),
  proofExpiresAt: integer("proof_expires_at"),
  enrolledAt: integer("enrolled_at"),
  lastSeenAt: integer("last_seen_at"),
  revokedAt: integer("revoked_at"),
}, table => [
  uniqueIndex("execution_hosts_active_key").on(table.publicKey).where(sql`enrolled_at IS NOT NULL AND revoked_at IS NULL`),
  index("execution_hosts_owner").on(table.ownerAccountId),
]);

export const executionHostAssignments = sqliteTable("execution_host_assignments", {
  id: text("id").primaryKey(),
  hostId: text("host_id").notNull().references(() => executionHosts.id),
  workspaceId: text("workspace_id").notNull(),
  configId: text("config_id").notNull(),
  agentIdentityId: text("agent_identity_id").notNull(),
  runtimeAdapter: text("runtime_adapter").notNull(),
  policyDigest: text("policy_digest").notNull(),
  configDigest: text("config_digest").notNull(),
  approvedBy: text("approved_by"),
  revokedAt: integer("revoked_at"),
  generation: integer("generation").notNull().default(0),
  credentialHash: text("credential_hash"),
  credentialExpiresAt: integer("credential_expires_at"),
}, table => [
  uniqueIndex("execution_host_active_assignment").on(table.workspaceId, table.configId)
    .where(sql`approved_by IS NOT NULL AND revoked_at IS NULL`),
  index("execution_host_assignments_host").on(table.hostId),
]);

export const executionHostRoutes = sqliteTable("execution_host_routes", {
  assignmentId: text("assignment_id").notNull().references(() => executionHostAssignments.id, { onDelete: "cascade" }),
  conversationId: text("conversation_id").notNull(),
  cursor: integer("cursor").notNull(),
  stage: text("stage", { enum: ["ready", "offered", "received", "admitted", "uncertain", "committed"] }).notNull(),
  deliveryId: text("delivery_id"),
  messageId: text("message_id"),
  sequence: integer("sequence"),
  generation: integer("generation"),
  lease: text("lease"),
  expiresAt: integer("expires_at"),
  responseId: text("response_id"),
}, table => [primaryKey({ columns: [table.assignmentId, table.conversationId] })]);

export const agentCredentials = sqliteTable("agent_credentials", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  principalIdentityId: text("principal_identity_id").notNull(),
  requestId: text("request_id").notNull(),
  revision: integer("revision").notNull(),
  definition: text("definition", { mode: "json" }).$type<AgentCredentialRecord>().notNull(),
}, table => [uniqueIndex("agent_credentials_request_idx").on(table.workspaceId, table.principalIdentityId, table.requestId)]);

export const workspaceCompositions = sqliteTable("workspace_compositions", {
  ownerIdentityId: text("owner_identity_id").notNull(),
  requestId: text("request_id").notNull(),
  state: text("state", { enum: ["pending", "complete"] }).notNull(),
  definition: text("definition", { mode: "json" }).$type<WorkspaceComposition>().notNull(),
}, table => [primaryKey({ columns: [table.ownerIdentityId, table.requestId] })]);

export const accountLibraryItems = sqliteTable("account_library_items", {
  id: text("id").primaryKey(),
  ownerIdentityId: text("owner_identity_id").notNull(),
  version: integer("version").notNull(),
  definition: text("definition", { mode: "json" }).$type<AccountLibraryItem>().notNull(),
}, table => [index("account_library_owner_idx").on(table.ownerIdentityId)]);

export const accountLibraryVersions = sqliteTable("account_library_versions", {
  itemId: text("item_id").notNull().references(() => accountLibraryItems.id),
  ownerIdentityId: text("owner_identity_id").notNull(),
  version: integer("version").notNull(),
  definition: text("definition", { mode: "json" }).$type<AccountLibraryItem>().notNull(),
}, table => [primaryKey({ columns: [table.itemId, table.version] })]);

export const conversationPresets = sqliteTable("conversation_presets", {
  workspaceId: text("workspace_id").notNull(),
  id: text("id").notNull(),
  revision: integer("revision").notNull(),
  definition: text("definition").notNull(),
}, (table) => [primaryKey({ columns: [table.workspaceId, table.id] })]);

export const conversationSettings = sqliteTable("conversation_settings", {
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  revision: integer("revision").notNull(),
  definition: text("definition").notNull(),
}, (table) => [primaryKey({ columns: [table.workspaceId, table.conversationId] })]);

export const conversationCreationSetups = sqliteTable("conversation_creation_setups", {
  // Operational initialization state; the snapshot definition stays immutable.
  workingFoldersPrepared: integer("working_folders_prepared").notNull().default(0),
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  definition: text("definition").notNull(),
}, (table) => [primaryKey({ columns: [table.workspaceId, table.conversationId] })]);
export const authoredSkillInvocations = sqliteTable("authored_skill_invocations", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  channelId: text("channel_id").notNull(),
  actorIdentityId: text("actor_identity_id").notNull(),
  requestId: text("request_id").notNull(),
  requestHash: text("request_hash").notNull(),
  documentId: text("document_id").notNull().references(() => authoredDocuments.id),
  source: text("source", { enum: ["workspace", "channel"] }).notNull(),
  revision: integer("revision").notNull(),
  contentHash: text("content_hash").notNull(),
  name: text("name").notNull(),
  arguments: text("arguments").notNull(),
  targets: text("targets", { mode: "json" }).$type<AuthoredInvocationTarget[]>().notNull(),
  to: text("recipients_json", { mode: "json" }).$type<string[]>(),
  acceptedAt: text("accepted_at").notNull(),
}, (table) => [
  uniqueIndex("authored_skill_invocation_request_unique").on(table.conversationId, table.actorIdentityId, table.requestId),
]);

export const authoredInvocationMessageLinks = sqliteTable("authored_invocation_message_links", {
  invocationId: text("invocation_id").primaryKey().references(() => authoredSkillInvocations.id),
  messageId: text("message_id").notNull().unique(),
});

export const authoredDocuments = sqliteTable("authored_documents", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id"),
  kind: text("kind", { enum: ["instructions", "skill"] }).notNull(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  content: text("content").notNull(),
  version: integer("version").notNull(),
  publishedRevision: integer("published_revision"),
  state: text("state", { enum: ["active", "archived"] }).notNull(),
  createdBy: text("created_by").notNull(),
  updatedBy: text("updated_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("authored_documents_scope_idx").on(table.workspaceId, table.conversationId),
  uniqueIndex("authored_workspace_instructions_unique").on(table.workspaceId)
    .where(sql`${table.kind} = 'instructions' AND ${table.conversationId} IS NULL`),
  uniqueIndex("authored_channel_instructions_unique").on(table.workspaceId, table.conversationId)
    .where(sql`${table.kind} = 'instructions' AND ${table.conversationId} IS NOT NULL`),
]);

export const authoredDocumentRevisions = sqliteTable("authored_document_revisions", {
  documentId: text("document_id").notNull().references(() => authoredDocuments.id),
  workspaceId: text("workspace_id").notNull(),
  revision: integer("revision").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  content: text("content").notNull(),
  contentHash: text("content_hash").notNull(),
  publishedBy: text("published_by").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.documentId, table.revision] }),
]);

export const localRuntimeOwners = sqliteTable("local_runtime_owners", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().unique(),
  createdAt: text("created_at").notNull(),
});

export const localWorkspaceConfigs = sqliteTable("local_workspace_config", {
  workspaceId: text("workspace_id").primaryKey(),
  rootUri: text("root_uri").notNull(),
  notesFolderId: text("notes_folder_id"),
  idleSleepTimeoutMs: integer("idle_sleep_timeout_ms"),
  turnTimeoutMs: integer("turn_timeout_ms"),
  runtimeModelPolicies: text("runtime_model_policies"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const conversationWorkingFolders = sqliteTable("conversation_working_folders", {
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  relativePath: text("relative_path").notNull(),
  position: integer("position").notNull(),
  isPrimary: integer("is_primary").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.conversationId, table.relativePath] }),
  uniqueIndex("conversation_working_folders_position_unique").on(table.conversationId, table.position),
  uniqueIndex("conversation_working_folders_primary_unique")
    .on(table.conversationId)
    .where(sql`${table.isPrimary} = 1`),
  index("conversation_working_folders_workspace_conversation_idx").on(table.workspaceId, table.conversationId),
]);

export const workspaceAgentConfigs = sqliteTable("workspace_agent_configs", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  agentIdentityId: text("agent_identity_id").notNull(),
  personaRef: text("persona_ref"),
  personaPrompt: text("persona_prompt"),
  runtimeAdapter: text("runtime_adapter"),
  modelProvider: text("model_provider"),
  modelId: text("model_id"),
  reasoningLevel: text("reasoning_level", {
    enum: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  }),
  skillIds: text("skill_ids"),
  accountSkills: text("account_skills", { mode: "json" }).$type<WorkspaceAgentConfig["accountSkills"]>(),
  workspaceSkillIds: text("workspace_skill_ids", { mode: "json" }).$type<string[]>(),
  handoffSummaryTokens: integer("handoff_summary_tokens"),
  recentContextTokens: integer("recent_context_tokens"),
  recentContextMessages: integer("recent_context_messages"),
  status: text("status", { enum: ["active", "disabled"] }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("workspace_agent_configs_assignment_unique")
    .on(table.workspaceId, table.agentIdentityId),
]);

export const agentHostCursors = sqliteTable("agent_host_cursors", {
  conversationId: text("conversation_id").notNull(),
  participantId: text("participant_id").notNull(),
  lastProcessedSequence: integer("last_processed_sequence").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("agent_host_cursors_conversation_route_unique").on(table.conversationId, table.participantId),
]);

export const turnFailureDiagnostics = sqliteTable("turn_failure_diagnostics", {
  conversationId: text("conversation_id").notNull(),
  participantId: text("participant_id").notNull(),
  triggerMessageId: text("trigger_message_id").notNull(),
  triggerSequence: integer("trigger_sequence").notNull(),
  bindingId: text("binding_id"),
  bindingGeneration: integer("binding_generation"),
  startedAt: text("started_at").notNull(),
  failedAt: text("failed_at").notNull(),
  elapsedMs: integer("elapsed_ms").notNull(),
  attemptCount: integer("attempt_count").notNull(),
  causeCategory: text("cause_category", {
    enum: [
      "turn_timeout",
      "runtime_request_timeout",
      "runtime_offline",
      "runtime_rejected",
      "authentication_required",
      "claude_skills_unavailable",
      "claude_skill_discovery_failed",
      "response_delivery_failed",
      "unknown",
    ],
  }).notNull(),
  deliveryOutcome: text("delivery_outcome", {
    enum: ["pending", "delivered", "delivery_rejected", "delivery_timed_out", "cursor_commit_failed"],
  }).notNull(),
  remediationCode: text("remediation_code", {
    enum: [
      "retry_or_start_new_session",
      "retry_request",
      "reconnect_agent",
      "open_runtime_diagnostic",
      "review_agent_skills",
      "retry_skill_discovery",
      "check_connection_and_retry",
      "sign_in_claude",
      "sign_in_codex",
      "sign_in_pi",
      "sign_in_runtime",
    ],
  }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("turn_failure_diagnostics_trigger_unique")
    .on(table.conversationId, table.participantId, table.triggerMessageId),
  index("turn_failure_diagnostics_retention_idx")
    .on(table.conversationId, table.failedAt, table.triggerSequence, table.participantId),
]);

/** Private recovery marker for a pending diagnostic evicted from the 100-row safe projection. */
export const turnFailureFinalizationTombstones = sqliteTable("turn_failure_finalization_tombstones", {
  conversationId: text("conversation_id").notNull(),
  participantId: text("participant_id").notNull(),
  triggerMessageId: text("trigger_message_id").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("turn_failure_finalization_tombstones_trigger_unique")
    .on(table.conversationId, table.participantId, table.triggerMessageId),
]);

export const deliveryDeadLetters = sqliteTable("delivery_dead_letters", {
  conversationId: text("conversation_id").notNull(),
  participantId: text("participant_id").notNull(),
  triggerMessageId: text("trigger_message_id").notNull(),
  triggerSequence: integer("trigger_sequence").notNull(),
  reason: text("reason", {
    enum: ["delivery_rejected", "delivery_timed_out", "cursor_commit_failed"],
  }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("delivery_dead_letters_conversation_trigger_unique")
    .on(table.conversationId, table.participantId, table.triggerMessageId),
  index("delivery_dead_letters_conversation_route_sequence_idx")
    .on(table.conversationId, table.participantId, table.triggerSequence),
]);

export const conversationAgentSessionHistory = sqliteTable("conversation_agent_session_history", {
  nativeTaskToolVersion: integer("native_task_tool_version"),
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  agentIdentityId: text("agent_identity_id").notNull(),
  workspaceAgentConfigId: text("workspace_agent_config_id").notNull(),
  bindingId: text("binding_id").notNull(),
  bindingGeneration: integer("binding_generation").notNull(),
  runtimeAdapter: text("runtime_adapter").notNull(),
  managedSessionId: text("managed_session_id"),
  runtimeOwnerId: text("runtime_owner_id"),
  legacyRuntimeSessionRef: text("legacy_runtime_session_ref"),
  mapping: text("mapping", { enum: ["managed", "legacy_unmapped"] }).notNull(),
  state: text("state", { enum: ["active", "retired"] }).notNull(),
  origin: text("origin", {
    enum: ["started", "resumed", "forked", "restored", "attached", "migrated"],
  }).notNull(),
  contextMode: text("context_mode", { enum: ["with_context", "fresh"] })
    .notNull().default("with_context"),
  // Decode explicitly: SQL NULL is legacy; JSON null/falsy/corrupt values are not.
  authoredContext: text("authored_context"),
  conversationSequenceAtActivation: integer("conversation_sequence_at_activation"),
  conversationSequenceAtRetirement: integer("conversation_sequence_at_retirement"),
  activatedAt: text("activated_at").notNull(),
  retiredAt: text("retired_at"),
  retirementReason: text("retirement_reason", {
    enum: ["replaced", "stopped", "disabled", "conversation_retired", "recovered"],
  }),
  cleanupAction: text("cleanup_action", { enum: ["none", "suspend", "destroy"] }).notNull(),
  cleanupStatus: text("cleanup_status", {
    enum: ["not_required", "pending", "succeeded", "failed", "unknown"],
  }).notNull(),
  retentionStatus: text("retention_status", {
    enum: ["retained", "destroy_pending", "destroyed"],
  }).notNull(),
  cleanupAttemptCount: integer("cleanup_attempt_count").notNull(),
  lastCleanupAttemptAt: text("last_cleanup_attempt_at"),
  lastObservedRuntimeStatus: text("last_observed_runtime_status", {
    enum: ["idle", "working", "offline", "unknown"],
  }),
  lastVerifiedAt: text("last_verified_at"),
  lastCleanupErrorCategory: text("last_cleanup_error_category", {
    enum: ["runtime_unavailable", "session_unavailable", "operation_unsupported", "operation_failed"],
  }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("conversation_agent_session_history_binding_generation_unique")
    .on(table.bindingId, table.bindingGeneration),
  uniqueIndex("conversation_agent_session_history_active_route_unique")
    .on(table.workspaceId, table.conversationId, table.agentIdentityId)
    .where(sql`${table.state} = 'active'`),
  uniqueIndex("conversation_agent_session_history_active_managed_session_unique")
    .on(table.runtimeAdapter, table.runtimeOwnerId, table.managedSessionId)
    .where(sql`${table.mapping} = 'managed' AND ${table.state} = 'active'`),
  index("conversation_agent_session_history_route_idx")
    .on(table.conversationId, table.agentIdentityId, table.activatedAt),
  index("conversation_agent_session_history_cleanup_idx")
    .on(table.cleanupStatus, table.updatedAt),
]);

export const conversationAgentBindings = sqliteTable("conversation_agent_bindings", {
  id: text("id").primaryKey(),
  workspaceAgentConfigId: text("workspace_agent_config_id").notNull()
    .references(() => workspaceAgentConfigs.id),
  workspaceId: text("workspace_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  agentIdentityId: text("agent_identity_id").notNull(),
  executionEnvironmentId: text("execution_environment_id"),
  runtimeAdapter: text("runtime_adapter").notNull(),
  runtimeSessionId: text("runtime_session_id").notNull(),
  runtimeOwnerId: text("runtime_owner_id"),
  generation: integer("generation").notNull(),
  state: text("state", { enum: ["connected", "sleeping", "waking", "offline", "replacing", "stopping", "paused", "disabled"] }).notNull(),
  wakePolicy: text("wake_policy", {
    enum: ["mentions", "direct_mentions", "all_messages", "muted"],
  }).notNull(),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: text("lease_expires_at"),
  lastVerifiedAt: text("last_verified_at"),
  lastActiveAt: text("last_active_at"),
  sleptAt: text("slept_at"),
  wakeRequestedAt: text("wake_requested_at"),
  managedSessionMissingAt: text("managed_session_missing_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("conversation_agent_bindings_route_unique")
    .on(table.workspaceId, table.conversationId, table.agentIdentityId),
  uniqueIndex("conversation_agent_bindings_runtime_session_unique")
    .on(table.runtimeAdapter, table.runtimeSessionId),
  index("conversation_agent_bindings_conversation_idx").on(table.conversationId),
  index("conversation_agent_bindings_idle_idx").on(table.state, table.lastActiveAt),
]);

/** One recoverable ordinary-message group per activation route. No transcript copy. */
export const pendingMessageBatches = sqliteTable("pending_message_batches", {
  conversationId: text("conversation_id").notNull(),
  participantId: text("participant_id").notNull(),
  scope: text("scope").notNull(),
  definition: text("definition", { mode: "json" }).$type<PendingMessageBatch>().notNull(),
}, table => [primaryKey({ columns: [table.conversationId, table.participantId, table.scope] })]);

/** Canonical lifecycle projection; not part of public messages or diagnostic retention. */
export const sessionLifecycleMarkers = sqliteTable("session_lifecycle_markers", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  afterSequence: integer("after_sequence").notNull(),
  requestedAt: text("requested_at").notNull(),
  definition: text("definition", { mode: "json" }).$type<SessionMarkerRecord>().notNull(),
}, table => [index("session_lifecycle_markers_window_idx").on(table.conversationId, table.afterSequence, table.requestedAt, table.id)]);

// Account authority lives in private Relay state, separately from public identities and credentials.
export const serviceIdentity = sqliteTable("service_identity", {
  singleton: text("singleton").primaryKey(),
  serviceId: text("service_id").notNull().unique(),
  createdAt: text("created_at").notNull(),
}, table => [check("service_identity_singleton", sql`${table.singleton} = 'authority'`)]);

export const accountPrincipals = sqliteTable("account_principals", {
  accountId: text("account_id").primaryKey(),
  providerId: text("provider_id").notNull(),
  subject: text("subject").notNull(),
  identityId: text("identity_id").notNull().unique(),
  status: text("status", { enum: ["active", "disabled"] }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [
  uniqueIndex("account_principals_subject_unique").on(table.providerId, table.subject),
  check("account_principals_status", sql`${table.status} in ('active', 'disabled')`),
]);

export const sharedExecutionGrants = sqliteTable("shared_execution_grants", {
  workspaceId: text("workspace_id").notNull(),
  configId: text("config_id").notNull(),
  revision: integer("revision").notNull(),
  definition: text("definition", { mode: "json" }).$type<import("@minu/channels-relay").SharedExecutionGrant>().notNull(),
}, table => [primaryKey({ columns: [table.workspaceId, table.configId] })]);
export const sharedExecutionSessions = sqliteTable("shared_execution_sessions", {
  runtimeAdapter: text("runtime_adapter").notNull(),
  sessionId: text("session_id").notNull(),
  definition: text("definition", { mode: "json" }).$type<import("@minu/channels-relay").SharedExecutionSession>().notNull(),
}, table => [primaryKey({ columns: [table.runtimeAdapter, table.sessionId] })]);

export const routines = sqliteTable("routines", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  ownerIdentityId: text("owner_identity_id").notNull(),
  requestId: text("request_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  agentIdentityId: text("agent_identity_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["prompt", "playbook", "workflow"] }).notNull(),
  mode: text("mode", { enum: ["message", "background"] }).notNull().default("message"),
  instructions: text("instructions").notNull(),
  firstDueAtMs: integer("first_due_at_ms").notNull(),
  endsAtMs: integer("ends_at_ms"),
  delegation: text("delegation", { mode: "json" }).$type<{ credentialId: string; capability: "routine.create" | "routine.manage" }>(),
  rrule: text("rrule").notNull().default(""),
  tzid: text("tzid").notNull().default("UTC"),
  revision: integer("revision").notNull(),
  paused: integer("paused", { mode: "boolean" }).notNull(),
  nextDueAtMs: integer("next_due_at_ms").notNull(),
}, table => [
  uniqueIndex("routines_request_idx").on(table.workspaceId, table.ownerIdentityId, table.requestId),
  index("routines_due_idx").on(table.paused, table.nextDueAtMs, table.id),
]);

export const routineRuns = sqliteTable("routine_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  routineId: text("routine_id").notNull().references(() => routines.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  // NULL marks an explicit manual run. Only scheduled occurrences consume the cursor.
  dueAtMs: integer("due_at_ms"),
  observedAtMs: integer("observed_at_ms").notNull(),
  skippedCount: integer("skipped_count").notNull(),
  deliveryKey: text("delivery_key"),
  outcome: text("outcome", { enum: ["dry_run", "access_revoked", "conversation_inactive", "sent",
    "delivery_unknown", "agent_busy", "agent_unavailable", "agent_muted", "canceled", "failed", "running", "quiet", "reported"] }).notNull(),
}, table => [
  uniqueIndex("routine_runs_delivery_idx").on(table.deliveryKey),
  uniqueIndex("routine_runs_occurrence_idx").on(table.routineId, table.revision, table.dueAtMs),
  index("routine_runs_history_idx").on(table.routineId, table.id),
]);
