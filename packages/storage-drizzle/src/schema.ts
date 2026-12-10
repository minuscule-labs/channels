import { sql } from "drizzle-orm";
import type { ConversationMessage, ThreadCreationAttribution } from "@minu/channels-core";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const steeringIntents = sqliteTable("steering_intents", {
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  actorId: text("actor_id").notNull(),
  requestId: text("request_id").notNull(),
  messageId: text("message_id").notNull().references(() => messages.id),
  recordJson: text("record_json").notNull(),
}, table => [primaryKey({ columns: [table.conversationId, table.actorId, table.requestId] }), uniqueIndex("steering_message_unique").on(table.messageId)]);

export const identities = sqliteTable("identities", {
  id: text("id").primaryKey(),
  type: text("type", { enum: ["human", "agent", "service"] }).notNull(),
  displayName: text("display_name"),
  publicProfile: text("public_profile"),
  status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const workspaces = sqliteTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status", { enum: ["active", "archived"] }).notNull().default("active"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("workspaces_slug_unique").on(table.slug)],
);

export const workspaceMembers = sqliteTable(
  "workspace_members",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    identityId: text("identity_id")
      .notNull()
      .references(() => identities.id),
    mentionHandle: text("mention_handle").notNull(),
    accessRole: text("access_role", { enum: ["owner", "admin", "member"] }).notNull(),
    roleLabel: text("role_label"),
    profileOverride: text("profile_override"),
    status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
    manageChannels: integer("manage_channels", { mode: "boolean" }).notNull().default(false),
    joinedAt: text("joined_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.identityId] }),
    uniqueIndex("workspace_members_handle_unique").on(table.workspaceId, table.mentionHandle),
  ],
);

export const conversationFolders = sqliteTable("conversation_folders", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  // Computed with the same Unicode toLowerCase policy as the in-memory adapter.
  nameKey: text("name_key").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("conversation_folders_workspace_name_unique").on(table.workspaceId, table.nameKey),
  check("conversation_folders_name_length", sql`length(${table.name}) between 1 and 100`),
]);

export const deletedConversations = sqliteTable("deleted_conversations", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
});

export const conversations = sqliteTable("conversations", {
  deletionPending: integer("deletion_pending", { mode: "boolean" }).notNull().default(false),
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").references(() => workspaces.id),
  name: text("name").notNull().default("Untitled Conversation"),
  folderId: text("folder_id").references(() => conversationFolders.id),
  createdAt: text("created_at").notNull(),
  nextSequence: integer("next_sequence").notNull().default(1),
  rosterRevision: integer("roster_revision").notNull().default(1),
  parentConversationId: text("parent_conversation_id"),
  rootMessageId: text("root_message_id"),
  threadCreatorIdentityId: text("thread_creator_identity_id").references(() => identities.id),
  threadCreationSource: text("thread_creation_source", { enum: ["human", "api"] }),
  threadCreationAttribution: text("thread_creation_attribution_json", { mode: "json" }).$type<ThreadCreationAttribution>(),
  threadContext: text("thread_context_json", { mode: "json" }).$type<ConversationMessage[]>(),
  agentTaskPolicy: text("agent_task_policy", { enum: ["approval_required", "allowed"] }).notNull().default("approval_required"),
  focusedTask: text("focused_task_json", { mode: "json" }).$type<import("@minu/channels-core").FocusedThreadTask>(),
  taskRequestKey: text("task_request_key"),
  taskFingerprint: text("task_fingerprint"),
}, (table) => [
  uniqueIndex("conversations_thread_root_unique").on(table.parentConversationId, table.rootMessageId).where(sql`${table.focusedTask} is null`),
  uniqueIndex("conversations_task_request_unique").on(table.taskRequestKey),
  index("conversations_workspace_folder_idx").on(table.workspaceId, table.folderId),
  check("conversations_deletion_pending_check", sql`${table.deletionPending} IN (0, 1)`),
]);

export const conversationLifecycles = sqliteTable("conversation_lifecycles", {
  conversationId: text("conversation_id")
    .primaryKey()
    .references(() => conversations.id, { onDelete: "cascade" }),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  state: text("state", { enum: ["active", "snoozed", "settled"] }).notNull(),
  snoozedUntil: text("snoozed_until"),
  settledAt: text("settled_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("conversation_lifecycles_workspace_state_idx").on(table.workspaceId, table.state),
]);

export const participants = sqliteTable(
  "participants",
  {
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    handle: text("handle"),
    type: text("type", { enum: ["human", "agent", "service"] }).notNull(),
    displayName: text("display_name"),
    role: text("role"),
    profile: text("profile"),
    status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
    position: integer("position").notNull(),
  },
  (table) => [primaryKey({ columns: [table.conversationId, table.id] })],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    // Legacy/new ordinary messages remain sealed until the guarded delivery flow opts in.
    deliveryRevision: integer("delivery_revision").notNull().default(1),
    deliveryState: text("delivery_state", { enum: ["pending", "sealed", "canceled", "steering"] }).notNull().default("sealed"),
    authoredInvocationId: text("authored_invocation_id"),
    authoredSkill: text("authored_skill_json", { mode: "json" }).$type<NonNullable<ConversationMessage["authoredSkill"]>>(),
    participantId: text("participant_id").notNull(),
    targets: text("targets_json", { mode: "json" }).$type<string[]>().notNull(),
    body: text("body").notNull(),
    replyTo: text("reply_to"),
    createdAt: text("created_at").notNull(),
    /** foldSearchText(body), written with every insert; NULL only for rows awaiting the startup backfill. */
    searchText: text("search_text"),
  },
  (table) => [
    uniqueIndex("messages_conversation_sequence_unique").on(table.conversationId, table.sequence),
    index("messages_conversation_sequence").on(table.conversationId, table.sequence),
    index("messages_activity_order").on(table.createdAt, table.id),
    index("messages_search_text_pending").on(table.id).where(sql`${table.searchText} is null`),
  ],
);

export const messageIdempotency = sqliteTable(
  "message_idempotency",
  {
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    participantId: text("participant_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestFingerprint: text("request_fingerprint").notNull(),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.participantId, table.idempotencyKey] }),
    uniqueIndex("message_idempotency_message_unique").on(table.messageId),
  ],
);

export const responseDeliveries = sqliteTable(
  "response_deliveries",
  {
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    participantId: text("participant_id").notNull(),
    triggerMessageId: text("trigger_message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    triggerSequence: integer("trigger_sequence").notNull(),
    responseMessageId: text("response_message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.participantId, table.triggerMessageId] }),
    uniqueIndex("response_deliveries_response_unique").on(table.responseMessageId),
  ],
);

export const humanReadCursors = sqliteTable("human_read_cursors", {
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  identityId: text("identity_id").notNull().references(() => identities.id),
  sequence: integer("sequence").notNull(),
}, table => [primaryKey({ columns: [table.conversationId, table.identityId] }), check("human_read_sequence_nonnegative", sql`${table.sequence} >= 0`)]);

export const agentCursors = sqliteTable(
  "agent_cursors",
  {
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    participantId: text("participant_id").notNull(),
    lastProcessedSequence: integer("last_processed_sequence").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.conversationId, table.participantId] })],
);

export const conversationAttachments = sqliteTable(
  "conversation_attachments",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "cascade" }),
    uploaderIdentityId: text("uploader_identity_id").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type", { enum: ["image/png", "image/jpeg", "image/gif", "image/webp"] }).notNull(),
    size: integer("size").notNull(),
    contentHash: text("content_hash").notNull(),
    status: text("status", { enum: ["staged", "attached", "deleting"] }).notNull(),
    position: integer("position"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("conversation_attachments_conversation_status_created_idx").on(table.conversationId, table.status, table.createdAt),
    index("conversation_attachments_status_created_idx").on(table.status, table.createdAt),
    uniqueIndex("conversation_attachments_message_position_unique").on(table.messageId, table.position),
    check("conversation_attachments_size_check", sql`${table.size} BETWEEN 1 AND 10485760`),
    check(
      "conversation_attachments_state_check",
      sql`(${table.status} = 'staged' AND ${table.messageId} IS NULL AND ${table.position} IS NULL)
        OR (${table.status} = 'attached' AND ${table.messageId} IS NOT NULL AND ${table.position} IS NOT NULL AND ${table.position} >= 0)
        OR ${table.status} = 'deleting'`,
    ),
  ],
);

export const teamJoinReceipts = sqliteTable("team_join_receipts", {
  id: text("id").primaryKey(),
  request: text("request").notNull(),
});
