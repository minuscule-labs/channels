import { TeamJoinError, teamJoinFingerprint, validateTeamJoin, type TeamJoinRequest, type TeamJoinResult } from "@minu/channels-core";
import { listAgentConversations, listAgentMessages, listAgentParticipants, admitAgentContext } from "./agent-context.ts";
import type { AgentConversationQuery, AgentMessageQuery, AgentContextAdmission } from "@minu/channels-core";
import { mutableDeliveryActor } from "./delivery-authority.ts";
import { createIntent, readIntent, claimIntent, settleIntent } from "./steering.ts";
import type { SteeringIntent, SteeringSubmission } from "@minu/channels-core";
import { threadCreationAttribution } from "@minu/channels-core";

import { listInbox, listActivity } from "./inbox.ts";
import { backfillMessageSearchText, searchMessages } from "./search.ts";
import { createClient, LibsqlError, type Client } from "@libsql/client";
import { assertConversationLifecycle, foldSearchText, ConversationMessageIdConflictError, ConversationAttachmentUnavailableError, ConversationFolderConflictError, ConversationThreadUnavailableError, ConversationResponseRetiredError, normalizeConversationFolderName } from "@minu/channels-core";
import { chmod, mkdir, lstat } from "node:fs/promises";
import type {
  Conversation,
  MessageRevision,
  PendingMessageMutation,
  MessageAdmissionStorage,
  ConversationAttachmentRecord,
  ConversationCursorStore,
  ConversationFolder,
  ConversationLifecycle,
  ConversationMessage,
  ConversationMetadata,
  ConversationThread,
  ConversationRosterUpdateResult,
  ConversationStorage,
  TeamWorkspaceRoleChange,
  Identity,
  IdentityUpdateResult,
  HumanThreadCommitOptions,
  ThreadReportCommitContext,
  MessageCommitResult,
  MessageListOptions,
  MessageAttachment,
  NewConversationMessage,
  NewResponseMessage,
  Participant,
  ResponseResult,
  Workspace,
  WorkspaceMember,
  WorkspaceMemberUpdateResult,
} from "@minu/channels-core";
import { and, asc, desc, DrizzleQueryError, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.ts";
import { ThreadTaskUnavailableError, ThreadTaskConflictError, taskTerminal,
  type FocusedTaskCommit, type FocusedTaskReceipt, type FocusedTaskTransition, type FocusedThreadTask } from "@minu/channels-core";
import type { Transaction } from "@libsql/client";

function storedMessageDelivery(row: typeof schema.messages.$inferSelect): Pick<ConversationMessage, "delivery"> {
  return { delivery: { revision: row.deliveryRevision, kind: row.deliveryState === "steering" ? "steering" : "queued",
    state: row.deliveryState === "steering" ? "sealed" : row.deliveryState, editable: false } };
}

/** Sealing and the child insert share the caller\'s write transaction. */
async function sealThreadContext(transaction: Transaction, parentId: string, context: ConversationMessage[]): Promise<void> {
  for (const message of context) {
    if (message.conversationId !== parentId) throw new ConversationThreadUnavailableError("Thread context scope changed");
    const result = await transaction.execute({
      sql: "UPDATE messages SET delivery_state = \'sealed\' WHERE id = ? AND conversation_id = ? AND body = ? AND delivery_revision = ? AND delivery_state IN (\'pending\', \'sealed\')",
      args: [message.id, parentId, message.body, message.delivery?.revision ?? 1],
    });
    if (result.rowsAffected !== 1) throw new ConversationThreadUnavailableError("Thread context changed before capture");
  }
}

function threadMetadata(row: typeof schema.conversations.$inferSelect): Pick<ConversationMetadata, "thread" | "agentTaskPolicy" | "deletionPending"> {
  return { ...(row.deletionPending ? { deletionPending: true } : {}), ...(row.agentTaskPolicy === "allowed" ? { agentTaskPolicy: "allowed" as const } : {}), ...(row.parentConversationId && row.rootMessageId ? {
    thread: {
      parentConversationId: row.parentConversationId,
      rootMessageId: row.rootMessageId,
      context: row.threadContext ?? [],
      ...(row.focusedTask ? { task: row.focusedTask } : {}),
      ...(row.threadCreationAttribution ? { createdBy: row.threadCreationAttribution } : row.threadCreatorIdentityId && row.threadCreationSource ? { createdBy: { identityId: row.threadCreatorIdentityId, source: row.threadCreationSource } } : {}),
    },
  } : {}) };
}

function conversationFolder(row: typeof schema.conversationFolders.$inferSelect): ConversationFolder {
  return { id: row.id, workspaceId: row.workspaceId, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

export interface DrizzleLibSqlStorageOptions {
  url: string;
  authToken?: string;
  /** Offline operator use: existing local schema only; no migration or search backfill. */
  existingOnly?: boolean;
  migrationsFolder?: string;
}

export function defaultConversationMigrationsFolder(): string {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const packageRoot = currentDirectory.endsWith("/dist/src")
    ? resolve(currentDirectory, "../..")
    : resolve(currentDirectory, "..");
  return resolve(packageRoot, "drizzle");
}

export function localLibSqlUrl(path: string): string {
  return path.startsWith("file:") ? path : `file:${resolve(path)}`;
}

function assertLocalDatabaseUrl(url: string): void {
  if (!url.startsWith("file:")) throw new Error("Database backup requires a local file database");
}

/** Returns whether migrations in the supplied folder would change this local database. */
export async function hasPendingLocalLibSqlMigrations(
  url: string,
  migrationsFolder: string,
): Promise<boolean> {
  assertLocalDatabaseUrl(url);
  const migrations = readMigrationFiles({ migrationsFolder });
  if (migrations.length === 0) return false;
  const client = createClient({ url });
  try {
    const result = await client.execute(
      "SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1",
    );
    const lastAppliedAt = Number(result.rows[0]?.created_at ?? 0);
    return migrations.some(({ folderMillis }) => folderMillis > lastAppliedAt);
  } catch (error) {
    if (/no such table: __drizzle_migrations/i.test(error instanceof Error ? error.message : "")) return true;
    throw error;
  } finally {
    client.close();
  }
}

/** Creates a compact, transactionally consistent SQLite snapshot after the caller has stopped writers. */
export async function backupLocalLibSqlDatabase(url: string, backupPath: string): Promise<void> {
  assertLocalDatabaseUrl(url);
  await mkdir(dirname(backupPath), { recursive: true, mode: 0o700 });
  const client = createClient({ url });
  try {
    await client.execute("PRAGMA busy_timeout = 5000");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
    await client.execute({ sql: "VACUUM INTO ?", args: [backupPath] });
    await chmod(backupPath, 0o600);
  } finally {
    client.close();
  }
}

const pendingMessageCommits = new Map<
  string,
  { requestFingerprint: string; commit: Promise<MessageCommitResult> }
>();
const pendingResponseCommits = new Map<string, Promise<ResponseResult>>();
const pendingHumanThreadCommits = new Map<string, Promise<unknown>>();
const pendingWorkspaceMemberUpdates = new Map<string, Promise<unknown>>();
const pendingConversationRosterUpdates = new Map<string, Promise<unknown>>();

function conversationLifecycle(
  row: typeof schema.conversationLifecycles.$inferSelect,
): ConversationLifecycle {
  return {
    workspaceId: row.workspaceId,
    conversationId: row.conversationId,
    state: row.state,
    ...(row.snoozedUntil ? { snoozedUntil: row.snoozedUntil } : {}),
    ...(row.settledAt ? { settledAt: row.settledAt } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function conversationAttachmentRecord(
  row: typeof schema.conversationAttachments.$inferSelect,
): ConversationAttachmentRecord {
  return {
    id: row.id,
    conversationId: row.conversationId,
    uploaderIdentityId: row.uploaderIdentityId,
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    contentHash: row.contentHash,
    status: row.status,
    messageId: row.messageId ?? undefined,
    position: row.position ?? undefined,
    createdAt: row.createdAt,
  };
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

// Avoid synchronous libSQL lock contention between local connections. The write
// transaction/CAS, not this queue, is the authority across processes.
const admissionWrites = new Map<string, Promise<unknown>>();
async function admissionWrite<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = admissionWrites.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  admissionWrites.set(key, current);
  try { return await current; }
  finally { if (admissionWrites.get(key) === current) admissionWrites.delete(key); }
}

export class DrizzleLibSqlConversationStorage implements ConversationStorage, ConversationCursorStore, MessageAdmissionStorage {
  async changeTeamWorkspaceRole(input: TeamWorkspaceRoleChange, beforeCommit?: () => Promise<void>): Promise<boolean> {
    if (!["admin", "member", "transfer"].includes(input.action) || !["admin", "member"].includes(input.expectedRole) || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) return false;
    return this.database.transaction(async tx => {
      const [workspace] = await tx.select().from(schema.workspaces).where(eq(schema.workspaces.id, input.workspaceId)).limit(1);
      const members = await tx.select().from(schema.workspaceMembers).where(and(eq(schema.workspaceMembers.workspaceId, input.workspaceId), inArray(schema.workspaceMembers.identityId, [input.actorIdentityId, input.targetIdentityId])));
      const identities = await tx.select().from(schema.identities).where(inArray(schema.identities.id, [input.actorIdentityId, input.targetIdentityId]));
      const actor = members.find(row => row.identityId === input.actorIdentityId), target = members.find(row => row.identityId === input.targetIdentityId);
      if (workspace?.status !== "active" || input.actorIdentityId === input.targetIdentityId || actor?.status !== "active" || actor.accessRole !== "owner"
        || target?.status !== "active" || target.accessRole !== input.expectedRole || target.updatedAt !== input.expectedUpdatedAt
        || !["admin", "member"].includes(target.accessRole) || identities.length !== 2 || identities.some(row => row.type !== "human" || row.status !== "active")) return false;
      await beforeCommit?.();
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(actor.updatedAt) + 1, Date.parse(target.updatedAt) + 1)).toISOString();
      await tx.update(schema.workspaceMembers).set({ accessRole: input.action === "transfer" ? "owner" : input.action, updatedAt }).where(and(eq(schema.workspaceMembers.workspaceId, input.workspaceId), eq(schema.workspaceMembers.identityId, input.targetIdentityId)));
      if (input.action === "transfer") await tx.update(schema.workspaceMembers).set({ accessRole: "admin", updatedAt }).where(and(eq(schema.workspaceMembers.workspaceId, input.workspaceId), eq(schema.workspaceMembers.identityId, input.actorIdentityId)));
      return true;
    }, { behavior: "immediate" });
  }
  listAgentConversations(query: AgentConversationQuery) { return listAgentConversations(this.client, query); }
  listAgentMessages(query: AgentMessageQuery) { return listAgentMessages(this.client, query); }
  listAgentParticipants(query: Pick<AgentMessageQuery, "workspaceId" | "agentIdentityId" | "conversationId" | "limit">) { return listAgentParticipants(this.client, query); }
  admitAgentContext(admission: AgentContextAdmission): Promise<boolean> {
    return admissionWrite(this.storageKey, async () => {
      const transaction = await this.client.transaction("write");
      try {
        const admitted = await admitAgentContext(transaction, admission);
        if (admitted) await transaction.commit(); else await transaction.rollback();
        return admitted;
      } catch (error) { await transaction.rollback().catch(() => undefined); throw error; }
      finally { transaction.close(); }
    });
  }

  admitMessages(messages: MessageRevision[]): Promise<boolean> {
    return admissionWrite(this.storageKey, () => this.admitMessagesOnce(messages));
  }

  private async admitMessagesOnce(messages: MessageRevision[]): Promise<boolean> {
    if (messages.some(message => !Number.isSafeInteger(message.revision) || message.revision < 1)) return false;
    const transaction = await this.client.transaction("write");
    try {
      // Validate the whole read set before changing anything. A sealed revision is
      // reusable, but canceled/converted messages must force context reconstruction.
      for (const message of messages) {
        const found = await transaction.execute({
          sql: "SELECT id FROM messages WHERE id = ? AND conversation_id = ? AND delivery_revision = ? AND delivery_state IN (\'pending\', \'sealed\')",
          args: [message.messageId, message.conversationId, message.revision],
        });
        if (!found.rows.length) { await transaction.rollback(); return false; }
      }
      for (const message of messages) await transaction.execute({
        sql: "UPDATE messages SET delivery_state = \'sealed\' WHERE id = ? AND conversation_id = ?",
        args: [message.messageId, message.conversationId],
      });
      await transaction.commit();
      return true;
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    } finally { transaction.close(); }
  }

  mutatePendingMessage(message: MessageRevision, authorId: string, mutation: PendingMessageMutation): Promise<boolean> {
    return admissionWrite(this.storageKey, () => this.mutatePendingMessageOnce(message, authorId, mutation));
  }

  private async mutatePendingMessageOnce(message: MessageRevision, authorId: string, mutation: PendingMessageMutation): Promise<boolean> {
    if (!Number.isSafeInteger(message.revision) || message.revision < 1 || message.revision >= Number.MAX_SAFE_INTEGER) return false;
    // Skill invocation procedure text/linkage cannot be rewritten as ordinary chat.
    // Service-level eligibility and input validation are required before calling this.
    const transaction = await this.client.transaction("write");
    try {
      if (!await mutableDeliveryActor(transaction, message.conversationId, authorId)) { await transaction.rollback(); return false; }
      const result = await transaction.execute({
        sql: mutation.type === "edit"
          ? "UPDATE messages SET body = ?, search_text = ?, delivery_revision = delivery_revision + 1 WHERE id = ? AND conversation_id = ? AND participant_id = ? AND delivery_revision = ? AND delivery_state = 'pending' AND authored_invocation_id IS NULL AND authored_skill_json IS NULL"
          : "UPDATE messages SET delivery_state = 'canceled', delivery_revision = delivery_revision + 1 WHERE id = ? AND conversation_id = ? AND participant_id = ? AND delivery_revision = ? AND delivery_state = 'pending' AND authored_invocation_id IS NULL AND authored_skill_json IS NULL",
        args: [...(mutation.type === "edit" ? [mutation.body, foldSearchText(mutation.body)] : []), message.messageId, message.conversationId, authorId, message.revision],
      });
      await transaction.commit();
      return result.rowsAffected === 1;
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    } finally { transaction.close(); }
  }

  createSteeringIntent(intent: SteeringIntent, pending?: SteeringSubmission["pendingMessage"]) {
    return admissionWrite(this.storageKey, () => createIntent(this.client, intent, pending));
  }
  getSteeringIntent(conversationId: string, actorId: string, requestId: string) { return readIntent(this.client, conversationId, actorId, requestId); }
  async getMessageSteeringIntent(messageId: string): Promise<SteeringIntent | undefined> {
    const row = (await this.client.execute({ sql: "SELECT record_json FROM steering_intents WHERE message_id=?", args: [messageId] })).rows[0];
    return row ? JSON.parse(String(row.record_json)) as SteeringIntent : undefined;
  }
  claimSteeringIntent(conversationId: string, actorId: string, requestId: string) {
    return admissionWrite(this.storageKey, () => claimIntent(this.client, conversationId, actorId, requestId));
  }
  settleSteeringIntent(conversationId: string, actorId: string, requestId: string, phase: "accepted" | "not_delivered" | "uncertain", reason?: SteeringIntent["reason"]) {
    return admissionWrite(this.storageKey, () => settleIntent(this.client, conversationId, actorId, requestId, phase, reason));
  }

  listInbox(identityId: string) { return listInbox(this.client, identityId); }
  listActivity(identityId: string, before?: string, workspaceId?: string, view?: import("@minu/channels-core").ActivityView) { return listActivity(this.client, identityId, before, workspaceId, view); }
  searchMessages(query: import("@minu/channels-core").MessageSearchQuery) { return searchMessages(this.client, query); }
  async acknowledgeRead(conversationId: string, identityId: string, sequence: number): Promise<number> {
    const rows = await this.database.insert(schema.humanReadCursors).values({ conversationId, identityId, sequence })
      .onConflictDoUpdate({ target: [schema.humanReadCursors.conversationId, schema.humanReadCursors.identityId],
        set: { sequence: sql`max(${schema.humanReadCursors.sequence}, ${sequence})` } }).returning();
    return rows[0]!.sequence;
  }

  private constructor(
    private readonly client: Client,
    private readonly database: LibSQLDatabase<typeof schema>,
    private readonly storageKey: string,
  ) {}

  static async open(options: DrizzleLibSqlStorageOptions): Promise<DrizzleLibSqlConversationStorage> {
    if (options.existingOnly && (!options.url.startsWith("file:") || !(await lstat(options.url.slice(5))).isFile())) throw new Error("Existing local database required");
    const client = createClient({ url: options.url, authToken: options.authToken });
    if (options.url.startsWith("file:")) {
      await client.execute("PRAGMA journal_mode = WAL");
      await client.execute("PRAGMA busy_timeout = 5000");
    }
    const database = drizzle(client, { schema });
    try {
      if (!options.existingOnly) {
      await migrate(database, {
        migrationsFolder: options.migrationsFolder ?? defaultConversationMigrationsFolder(),
      });
      // Completes before the storage is usable, so search never serves upgrade rows with ASCII-only folding.
      await backfillMessageSearchText(client);
      } else await database.select().from(schema.identities).limit(0);
      return new DrizzleLibSqlConversationStorage(client, database, options.url);
    } catch (error) {
      client.close();
      throw error;
    }
  }

  async createIdentity(identity: Identity): Promise<Identity> {
    await this.database.insert(schema.identities).values(identity);
    return { ...identity };
  }

  async updateHumanDisplayName(identityId: string, displayName: string, updatedAt: string): Promise<IdentityUpdateResult | undefined> {
    return this.writeIdentity({ id: identityId, displayName, updatedAt } as Identity, true);
  }

  async updateIdentity(identity: Identity): Promise<IdentityUpdateResult | undefined> { return this.writeIdentity(identity); }

  private async writeIdentity(identity: Identity, humanNameOnly = false): Promise<IdentityUpdateResult | undefined> {
    return await this.database.transaction(async (transaction) => {
      const [updated] = await transaction.update(schema.identities).set(humanNameOnly ? { displayName: identity.displayName, updatedAt: identity.updatedAt } : {
        displayName: identity.displayName,
        publicProfile: identity.publicProfile,
        status: identity.status,
        updatedAt: identity.updatedAt,
      }).where(and(eq(schema.identities.id, identity.id), ...(humanNameOnly ? [eq(schema.identities.type, "human"), eq(schema.identities.status, "active")] : []))).returning();
      if (!updated) return undefined;
      const affected = await transaction.select({ conversationId: schema.participants.conversationId })
        .from(schema.participants)
        .innerJoin(schema.conversations, eq(schema.conversations.id, schema.participants.conversationId))
        .leftJoin(schema.conversationLifecycles, eq(schema.conversationLifecycles.conversationId, schema.participants.conversationId))
        .where(and(
          eq(schema.participants.id, identity.id),
          sql`coalesce(${schema.conversationLifecycles.state}, 'active') <> 'settled'`,
        ));
      const rosters: IdentityUpdateResult["rosters"] = [];
      for (const { conversationId } of affected) {
        await transaction.update(schema.participants).set({
          displayName: identity.displayName,
        }).where(and(
          eq(schema.participants.conversationId, conversationId),
          eq(schema.participants.id, identity.id),
        ));
        const [conversation] = await transaction.update(schema.conversations).set({
          rosterRevision: sql`${schema.conversations.rosterRevision} + 1`,
        }).where(eq(schema.conversations.id, conversationId)).returning({
          rosterRevision: schema.conversations.rosterRevision,
        });
        rosters.push({ conversationId, rosterRevision: conversation!.rosterRevision });
      }
      return {
        identity: {
          ...updated,
          displayName: updated.displayName ?? undefined,
          publicProfile: updated.publicProfile ?? undefined,
        },
        rosters,
      };
    }, { behavior: "immediate" });
  }

  async getIdentity(identityId: string): Promise<Identity | undefined> {
    const identity = await this.database.query.identities.findFirst({
      where: eq(schema.identities.id, identityId),
    });
    return identity ? { ...identity, displayName: identity.displayName ?? undefined, publicProfile: identity.publicProfile ?? undefined } : undefined;
  }

  async listIdentities(): Promise<Identity[]> {
    const identities = await this.database.select().from(schema.identities).orderBy(asc(schema.identities.createdAt));
    return identities.map((identity) => ({
      ...identity,
      displayName: identity.displayName ?? undefined,
      publicProfile: identity.publicProfile ?? undefined,
    }));
  }

  async createWorkspace(workspace: Workspace): Promise<Workspace> {
    await this.database.insert(schema.workspaces).values(workspace);
    return { ...workspace };
  }

  async updateWorkspace(workspace: Workspace): Promise<Workspace | undefined> {
    const [updated] = await this.database.update(schema.workspaces).set({
      name: workspace.name,
      description: workspace.description,
      status: workspace.status,
      updatedAt: workspace.updatedAt,
    }).where(eq(schema.workspaces.id, workspace.id)).returning();
    return updated ? { ...updated, description: updated.description ?? undefined } : undefined;
  }

  async getWorkspace(workspaceId: string): Promise<Workspace | undefined> {
    const workspace = await this.database.query.workspaces.findFirst({
      where: eq(schema.workspaces.id, workspaceId),
    });
    return workspace ? { ...workspace, description: workspace.description ?? undefined } : undefined;
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const workspaces = await this.database.select().from(schema.workspaces).orderBy(asc(schema.workspaces.createdAt));
    return workspaces.map((workspace) => ({ ...workspace, description: workspace.description ?? undefined }));
  }

  async addWorkspaceMember(member: WorkspaceMember): Promise<WorkspaceMember> {
    await this.database.insert(schema.workspaceMembers).values(member);
    return { ...member };
  }

  async updateWorkspaceMember(
    member: WorkspaceMember,
    participant: Participant,
    expectedUpdatedAt: string,
    approvalActorId?: string,
    teamActorIdentityId?: string,
  ): Promise<WorkspaceMemberUpdateResult | undefined> {
    const key = `${this.storageKey}:${member.workspaceId}`;
    const prior = pendingWorkspaceMemberUpdates.get(key) ?? Promise.resolve();
    const operation = prior.catch(() => undefined).then(
      () => this.updateWorkspaceMemberOnce(member, participant, expectedUpdatedAt, approvalActorId, teamActorIdentityId),
    );
    pendingWorkspaceMemberUpdates.set(key, operation);
    try {
      return await operation;
    } finally {
      if (pendingWorkspaceMemberUpdates.get(key) === operation) {
        pendingWorkspaceMemberUpdates.delete(key);
      }
    }
  }

  private async updateWorkspaceMemberOnce(
    member: WorkspaceMember,
    participant: Participant,
    expectedUpdatedAt: string,
    approvalActorId?: string,
    teamActorIdentityId?: string,
  ): Promise<WorkspaceMemberUpdateResult | undefined> {
    return await this.database.transaction(async (transaction) => {
      if (teamActorIdentityId !== undefined) {
        const [actor] = await transaction.select().from(schema.workspaceMembers).where(and(eq(schema.workspaceMembers.workspaceId, member.workspaceId), eq(schema.workspaceMembers.identityId, teamActorIdentityId))).limit(1);
        const [identity] = await transaction.select().from(schema.identities).where(eq(schema.identities.id, teamActorIdentityId)).limit(1);
        const [workspace] = await transaction.select().from(schema.workspaces).where(eq(schema.workspaces.id, member.workspaceId)).limit(1);
        const [target] = await transaction.select().from(schema.workspaceMembers).where(and(eq(schema.workspaceMembers.workspaceId, member.workspaceId), eq(schema.workspaceMembers.identityId, member.identityId))).limit(1);
        if (workspace?.status !== "active" || identity?.type !== "human" || identity.status !== "active" || actor?.status !== "active"
          || !["owner", "admin"].includes(actor.accessRole) || target?.accessRole === "owner" || (actor.accessRole === "admin" && target?.accessRole !== "member")
          || member.status !== "disabled" || member.accessRole !== target?.accessRole) throw new TeamJoinError("forbidden");
      }
      if (approvalActorId) {
        const authority = await transaction.select({ id: schema.identities.id }).from(schema.identities)
          .innerJoin(schema.workspaceMembers, and(eq(schema.workspaceMembers.identityId, schema.identities.id), eq(schema.workspaceMembers.workspaceId, member.workspaceId)))
          .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.workspaceMembers.workspaceId))
          .where(and(eq(schema.identities.id, approvalActorId), eq(schema.identities.type, "human"), eq(schema.identities.status, "active"),
            eq(schema.workspaceMembers.status, "active"), inArray(schema.workspaceMembers.accessRole, ["owner", "admin"]), eq(schema.workspaces.status, "active")));
        const target = await transaction.select({ type: schema.identities.type }).from(schema.identities).where(eq(schema.identities.id, member.identityId));
        if (!authority.length || target[0]?.type !== "agent") throw new Error("Approval administrator unavailable");
      }
      const updated = await transaction.update(schema.workspaceMembers).set({
        mentionHandle: member.mentionHandle,
        accessRole: member.accessRole,
        roleLabel: member.roleLabel,
        profileOverride: member.profileOverride,
        status: member.status,
        manageChannels: member.manageChannels ?? false,
        updatedAt: member.updatedAt,
      }).where(and(
        eq(schema.workspaceMembers.workspaceId, member.workspaceId),
        eq(schema.workspaceMembers.identityId, member.identityId),
        eq(schema.workspaceMembers.updatedAt, expectedUpdatedAt),
      )).returning();
      if (!updated[0]) return undefined;
      const affected = await transaction.select({ conversationId: schema.participants.conversationId })
        .from(schema.participants)
        .innerJoin(schema.conversations, eq(schema.conversations.id, schema.participants.conversationId))
        .leftJoin(schema.conversationLifecycles, eq(schema.conversationLifecycles.conversationId, schema.participants.conversationId))
        .where(and(
          eq(schema.conversations.workspaceId, member.workspaceId),
          eq(schema.participants.id, member.identityId),
          sql`coalesce(${schema.conversationLifecycles.state}, 'active') <> 'settled'`,
        ));
      const rosters: WorkspaceMemberUpdateResult["rosters"] = [];
      for (const { conversationId } of affected) {
        await transaction.update(schema.participants).set({
          handle: participant.handle,
          displayName: participant.displayName,
          role: participant.role,
          profile: participant.profile,
          status: participant.status ?? "active",
        }).where(and(
          eq(schema.participants.conversationId, conversationId),
          eq(schema.participants.id, member.identityId),
        ));
        const revisions = await transaction.update(schema.conversations).set({
          rosterRevision: sql`${schema.conversations.rosterRevision} + 1`,
        }).where(eq(schema.conversations.id, conversationId)).returning({
          rosterRevision: schema.conversations.rosterRevision,
        });
        if (member.status === "disabled") {
          const latest = await transaction.select({
            sequence: sql<number>`coalesce(max(${schema.messages.sequence}), 0)`,
          }).from(schema.messages).where(eq(schema.messages.conversationId, conversationId));
          await transaction.insert(schema.agentCursors).values({
            conversationId: conversationId,
            participantId: member.identityId,
            lastProcessedSequence: latest[0]?.sequence ?? 0,
            updatedAt: member.updatedAt,
          }).onConflictDoUpdate({
            target: [schema.agentCursors.conversationId, schema.agentCursors.participantId],
            set: {
              lastProcessedSequence: sql`max(${schema.agentCursors.lastProcessedSequence}, ${latest[0]?.sequence ?? 0})`,
              updatedAt: member.updatedAt,
            },
          });
        }
        rosters.push({ conversationId, rosterRevision: revisions[0]!.rosterRevision });
      }
      return { member: { ...member }, rosters };
    }, { behavior: "immediate" });
  }

  async commitTeamJoin(request: TeamJoinRequest): Promise<TeamJoinResult> {
    return this.database.transaction(async transaction => {
      const fingerprint = teamJoinFingerprint(request);
      const [receipt] = await transaction.select().from(schema.teamJoinReceipts).where(eq(schema.teamJoinReceipts.id, request.id)).limit(1);
      const [existing] = await transaction.select().from(schema.workspaceMembers).where(and(eq(schema.workspaceMembers.workspaceId, request.member.workspaceId), eq(schema.workspaceMembers.identityId, request.member.identityId))).limit(1);
      const current = existing ? { ...existing, roleLabel: existing.roleLabel ?? undefined, profileOverride: existing.profileOverride ?? undefined } : undefined;
      if (receipt) {
        if (receipt.request !== fingerprint) throw new TeamJoinError("conflict");
        return current?.status === "active" ? { state: "already-joined", member: current } : { state: "removed" };
      }
      const [identity] = await transaction.select().from(schema.identities).where(eq(schema.identities.id, request.member.identityId)).limit(1);
      const [workspace] = await transaction.select().from(schema.workspaces).where(eq(schema.workspaces.id, request.member.workspaceId)).limit(1);
      const [issuer] = request.issuerIdentityId ? await transaction.select().from(schema.identities).where(eq(schema.identities.id, request.issuerIdentityId)).limit(1) : [];
      const [issuerMember] = request.issuerIdentityId ? await transaction.select().from(schema.workspaceMembers).where(and(eq(schema.workspaceMembers.workspaceId, request.member.workspaceId), eq(schema.workspaceMembers.identityId, request.issuerIdentityId))).limit(1) : [];
      validateTeamJoin(request, {
        identity: identity ? { ...identity, displayName: identity.displayName ?? undefined, publicProfile: identity.publicProfile ?? undefined } : undefined,
        workspace: workspace ? { ...workspace, description: workspace.description ?? undefined } : undefined,
        issuer: issuer ? { ...issuer, displayName: issuer.displayName ?? undefined, publicProfile: issuer.publicProfile ?? undefined } : undefined,
        issuerMember: issuerMember ? { ...issuerMember, roleLabel: issuerMember.roleLabel ?? undefined, profileOverride: issuerMember.profileOverride ?? undefined } : undefined, member: current,
      });
      if (request.bootstrapWorkspace) await transaction.insert(schema.workspaces).values(request.bootstrapWorkspace);
      if (!existing) await transaction.insert(schema.workspaceMembers).values(request.member);
      await transaction.insert(schema.teamJoinReceipts).values({ id: request.id, request: fingerprint });
      return { state: existing ? "already-joined" : "joined", member: current ?? request.member };
    }, { behavior: "immediate" });
  }

  async getWorkspaceMember(
    workspaceId: string,
    identityId: string,
  ): Promise<WorkspaceMember | undefined> {
    const [member] = await this.database
      .select()
      .from(schema.workspaceMembers)
      .where(and(
        eq(schema.workspaceMembers.workspaceId, workspaceId),
        eq(schema.workspaceMembers.identityId, identityId),
      ))
      .limit(1);
    return member ? {
      ...member,
      roleLabel: member.roleLabel ?? undefined,
      profileOverride: member.profileOverride ?? undefined,
    } : undefined;
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const members = await this.database
      .select()
      .from(schema.workspaceMembers)
      .where(eq(schema.workspaceMembers.workspaceId, workspaceId))
      .orderBy(asc(schema.workspaceMembers.joinedAt));
    return members.map((member) => ({
      ...member,
      roleLabel: member.roleLabel ?? undefined,
      profileOverride: member.profileOverride ?? undefined,
    }));
  }

  async createConversationFolder(folder: ConversationFolder): Promise<ConversationFolder> {
    const name = normalizeConversationFolderName(folder.name);
    const workspace = await this.database.query.workspaces.findFirst({ where: eq(schema.workspaces.id, folder.workspaceId) });
    if (!workspace) throw new Error("Folder Workspace not found");
    const [created] = await this.database.insert(schema.conversationFolders)
      .values({ ...folder, name, nameKey: name.toLowerCase() }).onConflictDoNothing().returning();
    if (!created) throw new ConversationFolderConflictError("Folder id or name already exists in this Workspace");
    return conversationFolder(created);
  }

  async getConversationFolder(folderId: string): Promise<ConversationFolder | undefined> {
    const row = await this.database.query.conversationFolders.findFirst({ where: eq(schema.conversationFolders.id, folderId) });
    return row ? conversationFolder(row) : undefined;
  }

  async listWorkspaceConversationFolders(workspaceId: string): Promise<ConversationFolder[]> {
    const rows = await this.database.select().from(schema.conversationFolders)
      .where(eq(schema.conversationFolders.workspaceId, workspaceId));
    return rows.map(conversationFolder)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
  }

  async updateConversationFolderName(folderId: string, name: string, updatedAt: string): Promise<ConversationFolder | undefined> {
    const normalized = normalizeConversationFolderName(name);
    try {
      // A single write avoids deferred read-to-write transaction upgrades under contention.
      // The Workspace/name-key unique index decides competing renames atomically.
      const [updated] = await this.database.update(schema.conversationFolders)
        .set({ name: normalized, nameKey: normalized.toLowerCase(), updatedAt })
        .where(eq(schema.conversationFolders.id, folderId)).returning();
      return updated ? conversationFolder(updated) : undefined;
    } catch (error) {
      const cause = error instanceof DrizzleQueryError ? error.cause : error;
      // SQLite's extended UNIQUE constraint code (not a busy or other constraint error).
      if (cause instanceof LibsqlError && cause.rawCode === 2067) {
        throw new ConversationFolderConflictError("Folder name already exists in this Workspace");
      }
      throw error;
    }
  }

  async assignConversationFolder(conversationId: string, folderId: string | null): Promise<ConversationMetadata | undefined> {
    // Migration 0011's trigger validates folder existence and Workspace scope in
    // this same write. Excluding threads also rejects independent unfiling.
    const [updated] = await this.database.update(schema.conversations).set({ folderId })
      .where(and(eq(schema.conversations.id, conversationId), isNull(schema.conversations.parentConversationId)))
      .returning({ id: schema.conversations.id });
    if (!updated) {
      const existing = await this.database.query.conversations.findFirst({
        columns: { parentConversationId: true }, where: eq(schema.conversations.id, conversationId),
      });
      if (existing?.parentConversationId) throw new Error("Threads cannot be independently filed");
      return undefined;
    }
    return await this.getConversationMetadata(conversationId);
  }

  async getConversationDeletionReceipt(conversationId: string): Promise<{ workspaceId: string } | undefined> {
    const rows = await this.database.select({ workspaceId: schema.deletedConversations.workspaceId }).from(schema.deletedConversations)
      .where(eq(schema.deletedConversations.id, conversationId)).limit(1);
    return rows[0];
  }

  async listPendingConversationDeletions(): Promise<string[]> {
    const rows = await this.database.select({ id: schema.conversations.id }).from(schema.conversations).where(and(
      isNull(schema.conversations.parentConversationId), eq(schema.conversations.deletionPending, true),
    ));
    return rows.map(row => row.id);
  }

  async claimConversationDeletion(conversationId: string, actorIdentityId: string, confirmedName: string) {
    return this.database.transaction(async tx => {
      const [parent] = await tx.select().from(schema.conversations).where(and(eq(schema.conversations.id, conversationId),
        isNull(schema.conversations.parentConversationId), eq(schema.conversations.name, confirmedName))).limit(1);
      if (!parent?.workspaceId) return undefined;
      const [authority] = await tx.select({ id: schema.identities.id }).from(schema.identities).innerJoin(schema.workspaceMembers,
        and(eq(schema.workspaceMembers.identityId, schema.identities.id), eq(schema.workspaceMembers.workspaceId, parent.workspaceId)))
        .where(and(eq(schema.identities.id, actorIdentityId), eq(schema.identities.type, "human"), eq(schema.identities.status, "active"),
          eq(schema.workspaceMembers.status, "active"), inArray(schema.workspaceMembers.accessRole, ["owner", "admin"]))).limit(1);
      const [lifecycle] = await tx.select().from(schema.conversationLifecycles).where(eq(schema.conversationLifecycles.conversationId, conversationId));
      if (!authority || lifecycle?.state !== "settled") return undefined;
      const rows = await tx.select({ id: schema.conversations.id }).from(schema.conversations).where(or(
        eq(schema.conversations.id, conversationId), eq(schema.conversations.parentConversationId, conversationId)));
      const conversationIds = rows.map(row => row.id);
      await tx.update(schema.conversations).set({ deletionPending: true }).where(inArray(schema.conversations.id, conversationIds));
      const attachments = await tx.update(schema.conversationAttachments).set({ status: "deleting" }).where(
        inArray(schema.conversationAttachments.conversationId, conversationIds)).returning({ id: schema.conversationAttachments.id });
      return { conversationIds, attachmentIds: attachments.map(a => a.id) };
    });
  }

  async getConversationDeletionClaim(conversationId: string) {
    const [parent] = await this.database.select().from(schema.conversations).where(and(eq(schema.conversations.id, conversationId), isNull(schema.conversations.parentConversationId)));
    if (!parent?.deletionPending) return undefined;
    const scopes = await this.database.select({ id: schema.conversations.id }).from(schema.conversations).where(or(eq(schema.conversations.id, conversationId), eq(schema.conversations.parentConversationId, conversationId)));
    const conversationIds = scopes.map(c => c.id);
    const attachments = await this.database.select({ id: schema.conversationAttachments.id }).from(schema.conversationAttachments).where(inArray(schema.conversationAttachments.conversationId, conversationIds));
    return { conversationIds, attachmentIds: attachments.map(a => a.id) };
  }

  async completeConversationDeletion(conversationId: string): Promise<void> {
    await this.database.transaction(async tx => {
      const [parent] = await tx.select().from(schema.conversations).where(and(eq(schema.conversations.id, conversationId), isNull(schema.conversations.parentConversationId)));
      if (!parent?.deletionPending) return;
      const scope = await tx.select({ id: schema.conversations.id, workspaceId: schema.conversations.workspaceId }).from(schema.conversations).where(or(
        eq(schema.conversations.id, conversationId), eq(schema.conversations.parentConversationId, conversationId)));
      const ids = scope.map(c => c.id);
      await tx.insert(schema.deletedConversations).values(scope.map(c => ({ id: c.id, workspaceId: c.workspaceId ?? "legacy-default-workspace" }))).onConflictDoNothing();
      await tx.delete(schema.steeringIntents).where(inArray(schema.steeringIntents.conversationId, ids));
      await tx.delete(schema.conversations).where(inArray(schema.conversations.id, ids));
    });
  }

  async createConversation(conversation: Conversation): Promise<Conversation> {
    if (conversation.thread?.task) throw new ThreadTaskUnavailableError("Focused tasks require their atomic commit");
    const folderId = conversation.folderId ?? null;
    if (conversation.thread && folderId !== null) throw new Error("Threads cannot be independently filed");
    await this.database.transaction(async (transaction) => {
      for (const message of conversation.thread?.context ?? []) {
        if (message.conversationId !== conversation.thread!.parentConversationId) throw new ConversationThreadUnavailableError("Thread context scope changed");
        const sealed = await transaction.update(schema.messages).set({ deliveryState: "sealed" }).where(and(
          eq(schema.messages.id, message.id), eq(schema.messages.conversationId, message.conversationId),
          eq(schema.messages.body, message.body), eq(schema.messages.deliveryRevision, message.delivery?.revision ?? 1),
          inArray(schema.messages.deliveryState, ["pending", "sealed"]),
        )).returning({ id: schema.messages.id });
        if (!sealed.length) throw new ConversationThreadUnavailableError("Thread context changed before capture");
      }
      if (folderId !== null) {
        const [folder] = await transaction.select({ id: schema.conversationFolders.id }).from(schema.conversationFolders)
          .where(and(eq(schema.conversationFolders.id, folderId),
            eq(schema.conversationFolders.workspaceId, conversation.workspaceId))).limit(1);
        if (!folder) throw new Error("Folder must belong to the Conversation Workspace");
      }
      await transaction.insert(schema.conversations).values({
        id: conversation.id,
        workspaceId: conversation.workspaceId,
        name: conversation.name,
        folderId,
        createdAt: conversation.createdAt,
        nextSequence: 1,
        rosterRevision: conversation.rosterRevision,
        parentConversationId: conversation.thread?.parentConversationId,
        rootMessageId: conversation.thread?.rootMessageId,
        threadCreatorIdentityId: conversation.thread?.createdBy?.authorizedByIdentityId ?? conversation.thread?.createdBy?.identityId,
        threadCreationAttribution: conversation.thread?.createdBy,
        threadCreationSource: conversation.thread?.createdBy?.source,
        threadContext: conversation.thread?.context.map(message => ({ ...message, ...(message.delivery ? { delivery: { ...message.delivery, state: "sealed" as const, editable: false } } : {}) })),
      });
      if (conversation.participants.length > 0) {
        await transaction.insert(schema.participants).values(
          conversation.participants.map((participant, position) => ({
            conversationId: conversation.id,
            id: participant.id,
            handle: participant.handle,
            type: participant.type,
            displayName: participant.displayName,
            role: participant.role,
            profile: participant.profile,
            status: participant.status ?? "active",
            position,
          })),
        );
      }
    });
    return {
      ...conversation,
      folderId,
      participants: conversation.participants.map((participant) => ({ ...participant })),
      messages: [],
    };
  }

  private async taskWrite<T>(run: (transaction: Transaction) => Promise<T>): Promise<T> {
    const previous = pendingHumanThreadCommits.get(this.storageKey) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(async () => {
      const transaction = await this.client.transaction("write");
      try { const result = await run(transaction); await transaction.commit(); return result; }
      catch (error) { await transaction.rollback(); throw error; }
    });
    pendingHumanThreadCommits.set(this.storageKey, current);
    try { return await current; }
    finally { if (pendingHumanThreadCommits.get(this.storageKey) === current) pendingHumanThreadCommits.delete(this.storageKey); }
  }

  private async taskAuthority(transaction: Transaction, parentId: string, actorId: string, agentId?: string, task?: FocusedThreadTask) {
    const row = (await transaction.execute({ sql: `SELECT c.*, w.status AS workspace_status, i.type AS actor_type,
      i.status AS actor_status, p.status AS participant_status, m.status AS member_status, m.access_role, m.manage_channels,
      coalesce(l.state,'active') AS lifecycle FROM conversations c JOIN workspaces w ON w.id=c.workspace_id
      JOIN identities i ON i.id=? JOIN participants p ON p.conversation_id=c.id AND p.id=i.id
      JOIN workspace_members m ON m.workspace_id=c.workspace_id AND m.identity_id=i.id
      LEFT JOIN conversation_lifecycles l ON l.conversation_id=c.id WHERE c.id=?`, args: [actorId, parentId] })).rows[0];
    if (!row || row.parent_conversation_id !== null || row.workspace_status !== "active" || row.lifecycle !== "active"
      || row.actor_status !== "active" || row.participant_status !== "active" || row.member_status !== "active"
      || (row.actor_type === "human" ? !["owner", "admin"].includes(String(row.access_role))
        : row.actor_type !== "agent" || (!row.manage_channels && row.agent_task_policy !== "allowed") || (task && task.creatorIdentityId !== actorId))) throw new ThreadTaskUnavailableError("Focused task permission changed");
    if (agentId && !(await transaction.execute({ sql: `SELECT p.id FROM participants p JOIN identities i ON i.id=p.id
      JOIN workspace_members m ON m.identity_id=i.id AND m.workspace_id=? WHERE p.conversation_id=? AND p.id=?
      AND p.type='agent' AND p.status='active' AND i.status='active' AND m.status='active'`, args: [row.workspace_id, parentId, agentId] })).rows.length) throw new ThreadTaskUnavailableError();
    return row;
  }

  async setAgentTaskPolicy(conversationId: string, actorIdentityId: string, policy: "approval_required" | "allowed"): Promise<void> {
    await this.taskWrite(async transaction => {
      const row = await this.taskAuthority(transaction, conversationId, actorIdentityId);
      if (row.actor_type !== "human") throw new ThreadTaskUnavailableError();
      await transaction.execute({ sql: "UPDATE conversations SET agent_task_policy=? WHERE id=?", args: [policy, conversationId] });
    });
  }

  async commitFocusedThread({ candidate, requestKey, fingerprint }: FocusedTaskCommit): Promise<FocusedTaskReceipt> {
    const task = candidate.thread?.task;
    if (!task || !candidate.thread || candidate.messages.length || candidate.folderId != null
      || task.inputMessageId !== candidate.thread.rootMessageId) throw new ThreadTaskUnavailableError();
    const outcome = await this.taskWrite(async transaction => {
      const parentId = candidate.thread!.parentConversationId;
      const parent = await this.taskAuthority(transaction, parentId, task.creatorIdentityId, task.agentIdentityId);
      if ((parent.actor_type === "human" ? "human" : "agent") !== task.initiator || candidate.workspaceId !== parent.workspace_id
        || !(await transaction.execute({ sql: "SELECT id FROM messages WHERE conversation_id=? AND id=?", args: [parentId, task.inputMessageId] })).rows.length) throw new ThreadTaskUnavailableError();
      const existing = (await transaction.execute({ sql: "SELECT id,task_fingerprint FROM conversations WHERE task_request_key=?", args: [requestKey] })).rows[0];
      if (existing) {
        if (existing.task_fingerprint !== fingerprint) throw new ThreadTaskConflictError("Task retry content changed");
        return { id: String(existing.id), created: false };
      }
      if (task.initiator === "agent") {
        const count = (await transaction.execute({ sql: `SELECT count(*) AS n FROM conversations WHERE parent_conversation_id=?
          AND json_extract(focused_task_json,'$.initiator')='agent' AND json_extract(focused_task_json,'$.closedAt') IS NULL`, args: [parentId] })).rows[0];
        if (Number(count.n) >= 5) throw new ThreadTaskUnavailableError("Five agent-created tasks remain open");
      }
      await sealThreadContext(transaction, parentId, candidate.thread!.context);
      await transaction.execute({ sql: `INSERT INTO conversations (id,workspace_id,name,created_at,next_sequence,roster_revision,
        parent_conversation_id,root_message_id,thread_context_json,focused_task_json,task_request_key,task_fingerprint)
        VALUES (?,?,?,?,1,?,?,?,?,?,?,?)`, args: [candidate.id,candidate.workspaceId,candidate.name,candidate.createdAt,
          parent.roster_revision,parentId,task.inputMessageId,JSON.stringify(candidate.thread!.context.map(message => ({ ...message, ...(message.delivery ? { delivery: { ...message.delivery, state: "sealed", editable: false } } : {}) }))),JSON.stringify(task),requestKey,fingerprint] });
      await transaction.execute({ sql: `INSERT INTO participants (conversation_id,id,handle,type,display_name,role,profile,status,position)
        SELECT ?,id,handle,type,display_name,role,profile,status,position FROM participants WHERE conversation_id=?`, args: [candidate.id,parentId] });
      return { id: candidate.id, created: true };
    });
    return { conversation: (await this.getConversation(outcome.id))!, created: outcome.created };
  }

  async transitionFocusedThread(threadId: string, input: FocusedTaskTransition): Promise<{ task: FocusedThreadTask; report?: ConversationMessage; changed: boolean }> {
    const outcome = await this.taskWrite(async transaction => {
      const child = (await transaction.execute({ sql: "SELECT parent_conversation_id,focused_task_json FROM conversations WHERE id=?", args: [threadId] })).rows[0];
      const task = child?.focused_task_json ? JSON.parse(String(child.focused_task_json)) as FocusedThreadTask : undefined;
      if (!task || !child) throw new ThreadTaskUnavailableError();
      const parentId = String(child.parent_conversation_id), completing = Boolean(input.resultMessage || input.resultMessageId);
      const retaining = input.retainResultOnly === true && completing && !input.report && !input.closeAdmission && input.actorIdentityId === task.creatorIdentityId;
      const parent = retaining ? (await transaction.execute({ sql: "SELECT id FROM conversations WHERE id=?", args: [parentId] })).rows[0]
        : await this.taskAuthority(transaction,parentId,input.actorIdentityId,task.agentIdentityId,task);
      const saved = task.resultMessageId ? (await transaction.execute({ sql: "SELECT id,body,participant_id FROM messages WHERE conversation_id=? AND id=?", args: [threadId, task.resultMessageId] })).rows[0] : undefined;
      if (input.resultMessage && (input.resultMessage.conversationId !== threadId || input.resultMessage.participantId !== task.agentIdentityId || input.resultMessage.to.length)) throw new ThreadTaskUnavailableError();
      if (completing && saved) {
        if ((input.resultMessage && input.resultMessage.body !== saved.body) || (input.resultMessageId && !input.resultMessage && input.resultMessageId !== saved.id)
          || input.state !== task.state) throw new ThreadTaskConflictError("Result message changed");
        if (task.reportMessageId || !input.report) return { task, reportId: task.reportMessageId, changed: false };
      }
      if (input.resultMessageId && !saved && !input.resultMessage) throw new ThreadTaskUnavailableError();
      if (task.resultMessageId && (!saved || (!completing && !input.closeAdmission))) throw new ThreadTaskUnavailableError();
      if (task.closedAt) { if (input.closeAdmission) return { task, changed: false }; throw new ThreadTaskUnavailableError(); }
      if (!input.expectedStates.includes(task.state)) throw new ThreadTaskConflictError("Task state changed");
      if (input.closeAdmission && (parent.actor_type !== "human" || !taskTerminal(task) || !Number.isFinite(Date.parse(input.closeAdmission.expiresAt))
        || Date.parse(input.closeAdmission.expiresAt) <= Date.now())) throw new ThreadTaskUnavailableError();
      if (input.report && (!completing || input.report.conversationId !== parentId || input.report.participantId !== task.agentIdentityId || input.report.to.length)) throw new ThreadTaskUnavailableError();
      const next = { ...task, ...(input.state ? { state: input.state } : {}), ...(input.closeAdmission ? { closedAt: new Date().toISOString() } : {}) };
      if (input.resultMessage && !saved) {
        const message = input.resultMessage;
        const allocated = (await transaction.execute({ sql: "UPDATE conversations SET next_sequence=next_sequence+1 WHERE id=? RETURNING next_sequence-1 AS n", args: [threadId] })).rows[0];
        await transaction.execute({ sql: `INSERT INTO messages (id,conversation_id,sequence,participant_id,targets_json,body,created_at,search_text)
          VALUES (?,?,?,?,'[]',?,?,?)`, args: [message.id,threadId,allocated.n,message.participantId,message.body,message.createdAt,foldSearchText(message.body)] });
        next.resultMessageId = message.id;
      }
      if (input.report) {
        const report = input.report;
        const allocated = (await transaction.execute({ sql: "UPDATE conversations SET next_sequence=next_sequence+1 WHERE id=? RETURNING next_sequence-1 AS n", args: [parentId] })).rows[0];
        await transaction.execute({ sql: `INSERT INTO messages (id,conversation_id,sequence,participant_id,targets_json,body,created_at,search_text)
          VALUES (?,?,?,?,'[]',?,?,?)`, args: [report.id,parentId,allocated.n,report.participantId,report.body,report.createdAt,foldSearchText(report.body)] });
        next.reportMessageId = report.id;
      }
      if (input.closeAdmission && Date.parse(input.closeAdmission.expiresAt) <= Date.now()) throw new ThreadTaskUnavailableError();
      await transaction.execute({ sql: "UPDATE conversations SET focused_task_json=? WHERE id=?", args: [JSON.stringify(next),threadId] });
      return { task: next, reportId: next.reportMessageId, changed: true };
    });
    const report = outcome.reportId ? (await this.listMessages((await this.getConversationMetadata(threadId))!.thread!.parentConversationId))!.find(m => m.id === outcome.reportId) : undefined;
    return { task: outcome.task, report, changed: outcome.changed };
  }

  async commitHumanThread(candidate: Conversation, options: HumanThreadCommitOptions): Promise<{ conversation: Conversation; created: boolean }> {
    // Avoid blocking this event loop on a second local connection's busy timeout.
    // The transaction below remains the authority/uniqueness boundary across processes.
    const prior = pendingHumanThreadCommits.get(this.storageKey) ?? Promise.resolve();
    const current = prior.catch(() => undefined).then(() => this.commitHumanThreadOnce(candidate, options));
    pendingHumanThreadCommits.set(this.storageKey, current);
    try { return await current; }
    finally { if (pendingHumanThreadCommits.get(this.storageKey) === current) pendingHumanThreadCommits.delete(this.storageKey); }
  }

  private async commitHumanThreadOnce(candidate: Conversation, options: HumanThreadCommitOptions): Promise<{ conversation: Conversation; created: boolean }> {
    const origin = candidate.thread;
    if (!origin || candidate.folderId != null || candidate.messages.length) throw new ConversationThreadUnavailableError("Invalid thread candidate");
    // Lock before reading current authority and the unique parent/root relation.
    const transaction = await this.client.transaction("write");
    let threadId = candidate.id;
    let created = false;
    try {
      const { rows } = await transaction.execute({ sql: `
        SELECT c.workspace_id, c.parent_conversation_id, c.roster_revision, c.deletion_pending, w.status AS workspace_status,
               i.type AS identity_type, i.display_name, i.status AS identity_status, p.type AS participant_type,
               p.status AS participant_status, m.status AS member_status, m.access_role, m.manage_channels,
               coalesce(l.state, 'active') AS lifecycle
        FROM conversations c
        JOIN workspaces w ON w.id = c.workspace_id
        JOIN identities i ON i.id = ?
        LEFT JOIN participants p ON p.conversation_id = c.id AND p.id = i.id
        JOIN workspace_members m ON m.workspace_id = c.workspace_id AND m.identity_id = i.id
        LEFT JOIN conversation_lifecycles l ON l.conversation_id = c.id
        WHERE c.id = ?`, args: [options.actorIdentityId, origin.parentConversationId] });
      const parent = rows[0];
      const admission = options.administratorAdmission;
      const attribution = { ...threadCreationAttribution(options.actorIdentityId, admission), ...(parent?.identity_type === "agent" ? { source: "api" as const, transport: "native" as const, displayName: String(parent.display_name ?? options.actorIdentityId) } : {}) };
      const expired = () => admission && (!Number.isFinite(Date.parse(admission.expiresAt)) || Date.parse(admission.expiresAt) <= Date.now());
      if (!parent || parent.deletion_pending || parent.workspace_id !== candidate.workspaceId || parent.parent_conversation_id !== null
        || parent.roster_revision !== options.expectedRosterRevision || parent.workspace_status !== "active"
        || parent.identity_status !== "active" || parent.member_status !== "active"
        || !(parent.identity_type === "agent" && parent.manage_channels || parent.identity_type === "human" && parent.participant_type === "human" && parent.participant_status === "active")
        || parent.lifecycle === "settled" || (admission && (admission.workspaceId !== parent.workspace_id
          || !["owner", "admin"].includes(String(parent.access_role)) || expired()))) {
        throw new ConversationThreadUnavailableError("Thread target changed or is unavailable");
      }
      if (!(await transaction.execute({ sql: "SELECT id FROM messages WHERE id = ? AND conversation_id = ?",
        args: [origin.rootMessageId, origin.parentConversationId] })).rows.length) {
        throw new ConversationThreadUnavailableError("Thread root is unavailable");
      }
      const existing = (await transaction.execute({ sql: "SELECT id FROM conversations WHERE parent_conversation_id = ? AND root_message_id = ? AND focused_task_json IS NULL",
        args: [origin.parentConversationId, origin.rootMessageId] })).rows[0];
      if (existing) threadId = String(existing.id);
      else {
        await sealThreadContext(transaction, origin.parentConversationId, origin.context);
        await transaction.execute({ sql: `INSERT INTO conversations
          (id, workspace_id, name, folder_id, created_at, next_sequence, roster_revision, parent_conversation_id, root_message_id, thread_context_json, thread_creator_identity_id, thread_creation_source, thread_creation_attribution_json)
          VALUES (?, ?, ?, NULL, ?, 1, ?, ?, ?, ?, ?, ?, ?)`, args: [candidate.id, candidate.workspaceId, candidate.name,
          candidate.createdAt, candidate.rosterRevision, origin.parentConversationId, origin.rootMessageId, JSON.stringify(origin.context.map(message => ({ ...message, ...(message.delivery ? { delivery: { ...message.delivery, state: "sealed", editable: false } } : {}) }))), options.actorIdentityId, attribution.source, JSON.stringify(attribution)] });

        for (const [position, participant] of candidate.participants.entries()) await transaction.execute({ sql: `INSERT INTO participants
          (conversation_id, id, handle, type, display_name, role, profile, status, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [candidate.id, participant.id, participant.handle ?? null, participant.type, participant.displayName ?? null,
            participant.role ?? null, participant.profile ?? null, participant.status ?? "active", position] });
        created = true;
      }
      if (expired()) throw new ConversationThreadUnavailableError("Thread admission expired");
      await transaction.commit();
    } catch (error) { await transaction.rollback(); throw error; }
    finally { transaction.close(); }
    const conversation = await this.getConversation(threadId);
    if (!conversation) throw new ConversationThreadUnavailableError("Committed thread unavailable");
    return { conversation, created };
  }

  async listThreadSummaries(parentConversationId: string): Promise<ConversationThread[]> {
    const parent = await this.getConversationMetadata(parentConversationId);
    if (!parent) return [];
    // Filter children in storage and count through the existing message
    // conversation/sequence index. Never project reply bodies/attachments or
    // use nextSequence as a row count.
    const children = await this.database.select({
      conversation: schema.conversations,
      replyCount: sql<number>`(select count(*) from messages where messages.conversation_id = conversations.id)`.mapWith(Number),
    }).from(schema.conversations)
      .where(eq(schema.conversations.parentConversationId, parentConversationId))
      .orderBy(asc(schema.conversations.createdAt));
    return children.filter(({ conversation }) => conversation.rootMessageId !== null).map(({ conversation, replyCount }) => ({
      ...threadMetadata(conversation),
      id: conversation.id,
      workspaceId: conversation.workspaceId ?? "legacy-default-workspace",
      name: conversation.name,
      folderId: conversation.folderId,
      createdAt: conversation.createdAt,
      participants: parent.participants.map(participant => ({ ...participant })),
      rosterRevision: parent.rosterRevision,
      thread: threadMetadata(conversation).thread!,
      replyCount,
    }));
  }

  async listWorkspaceConversations(workspaceId: string): Promise<ConversationMetadata[]> {
    const conversations = await this.database
      .select({ id: schema.conversations.id })
      .from(schema.conversations)
      .where(eq(schema.conversations.workspaceId, workspaceId))
      .orderBy(asc(schema.conversations.createdAt));
    const metadata = await Promise.all(conversations.map((conversation) => this.getConversationMetadata(conversation.id)));
    return metadata.filter((conversation): conversation is ConversationMetadata => conversation !== undefined);
  }

  async getConversationMetadata(conversationId: string): Promise<ConversationMetadata | undefined> {
    const conversation = await this.database.query.conversations.findFirst({
      where: eq(schema.conversations.id, conversationId),
    });
    if (!conversation) return undefined;
    const participants = await this.database
      .select()
      .from(schema.participants)
      .where(eq(schema.participants.conversationId, conversationId))
      .orderBy(asc(schema.participants.position));
    const parent = conversation.parentConversationId
      ? await this.getConversationMetadata(conversation.parentConversationId) : undefined;
    return {
      ...threadMetadata(conversation),
      folderId: conversation.folderId,
      id: conversation.id,
      workspaceId: conversation.workspaceId ?? "legacy-default-workspace",
      name: conversation.name,
      createdAt: conversation.createdAt,
      rosterRevision: conversation.rosterRevision,
      participants: participants.map((participant) => ({
        id: participant.id,
        handle: participant.handle ?? participant.id,
        type: participant.type,
        displayName: participant.displayName ?? undefined,
        role: participant.role ?? undefined,
        profile: participant.profile ?? undefined,
        status: participant.status,
      })),
      ...(parent ? { participants: parent.participants, rosterRevision: parent.rosterRevision, ...(parent.deletionPending ? { deletionPending: true } : {}) } : {}),
    };
  }

  async getConversationLifecycle(conversationId: string): Promise<ConversationLifecycle | undefined> {
    const conversation = await this.database.query.conversations.findFirst({
      columns: { parentConversationId: true },
      where: eq(schema.conversations.id, conversationId),
    });
    if (conversation?.parentConversationId) return this.getConversationLifecycle(conversation.parentConversationId);
    const lifecycle = await this.database.query.conversationLifecycles.findFirst({
      where: eq(schema.conversationLifecycles.conversationId, conversationId),
    });
    return lifecycle ? conversationLifecycle(lifecycle) : undefined;
  }

  async putConversationLifecycle(lifecycle: ConversationLifecycle): Promise<ConversationLifecycle> {
    assertConversationLifecycle(lifecycle);
    const conversation = await this.getConversationMetadata(lifecycle.conversationId);
    if (!conversation) throw new Error(`Conversation not found: ${lifecycle.conversationId}`);
    if (conversation.workspaceId !== lifecycle.workspaceId) {
      throw new Error(`Conversation Workspace does not match: ${lifecycle.conversationId}`);
    }
    await this.database.insert(schema.conversationLifecycles).values({
      conversationId: lifecycle.conversationId,
      workspaceId: lifecycle.workspaceId,
      state: lifecycle.state,
      snoozedUntil: lifecycle.snoozedUntil ?? null,
      settledAt: lifecycle.settledAt ?? null,
      createdAt: lifecycle.createdAt,
      updatedAt: lifecycle.updatedAt,
    }).onConflictDoUpdate({
      target: schema.conversationLifecycles.conversationId,
      set: {
        workspaceId: lifecycle.workspaceId,
        state: lifecycle.state,
        snoozedUntil: lifecycle.snoozedUntil ?? null,
        settledAt: lifecycle.settledAt ?? null,
        updatedAt: lifecycle.updatedAt,
      },
    });
    return (await this.getConversationLifecycle(lifecycle.conversationId))!;
  }

  async updateConversationName(conversationId: string, name: string): Promise<ConversationMetadata | undefined> {
    const updated = await this.database.update(schema.conversations)
      .set({ name })
      .where(eq(schema.conversations.id, conversationId))
      .returning({ id: schema.conversations.id });
    return updated[0] ? await this.getConversationMetadata(conversationId) : undefined;
  }

  async replaceConversationParticipants(
    conversationId: string,
    participants: Participant[],
    expectedRosterRevision: number,
    updatedAt: string,
  ): Promise<ConversationRosterUpdateResult | undefined> {
    const key = `${this.storageKey}:${conversationId}`;
    const prior = pendingConversationRosterUpdates.get(key) ?? Promise.resolve();
    const operation = prior.catch(() => undefined).then(
      () => this.replaceConversationParticipantsOnce(
        conversationId,
        participants,
        expectedRosterRevision,
        updatedAt,
      ),
    );
    pendingConversationRosterUpdates.set(key, operation);
    try {
      return await operation;
    } finally {
      if (pendingConversationRosterUpdates.get(key) === operation) {
        pendingConversationRosterUpdates.delete(key);
      }
    }
  }

  private async replaceConversationParticipantsOnce(
    conversationId: string,
    participants: Participant[],
    expectedRosterRevision: number,
    updatedAt: string,
  ): Promise<ConversationRosterUpdateResult | undefined> {
    return await this.database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({
        id: schema.conversations.id,
        workspaceId: schema.conversations.workspaceId,
        name: schema.conversations.name,
        folderId: schema.conversations.folderId,
        createdAt: schema.conversations.createdAt,
      }).from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
      const previous = await transaction.select({ id: schema.participants.id })
        .from(schema.participants)
        .where(eq(schema.participants.conversationId, conversationId));
      const revisions = await transaction.update(schema.conversations).set({
        rosterRevision: sql`${schema.conversations.rosterRevision} + 1`,
      }).where(and(
        eq(schema.conversations.id, conversationId),
        eq(schema.conversations.rosterRevision, expectedRosterRevision),
      )).returning({ rosterRevision: schema.conversations.rosterRevision });
      if (!revisions[0]) return undefined;

      await transaction.delete(schema.participants)
        .where(eq(schema.participants.conversationId, conversationId));
      if (participants.length > 0) {
        await transaction.insert(schema.participants).values(
          participants.map((participant, position) => ({
            conversationId: conversationId,
            id: participant.id,
            handle: participant.handle,
            type: participant.type,
            displayName: participant.displayName,
            role: participant.role,
            profile: participant.profile,
            status: participant.status ?? "active",
            position,
          })),
        );
      }

      const nextIds = new Set(participants.map(({ id }) => id));
      const removedParticipantIds = previous
        .filter(({ id }) => !nextIds.has(id))
        .map(({ id }) => id);
      if (removedParticipantIds.length > 0) {
        const scopes = await transaction.select({
          id: schema.conversations.id, nextSequence: schema.conversations.nextSequence,
        }).from(schema.conversations).where(or(
          eq(schema.conversations.id, conversationId),
          eq(schema.conversations.parentConversationId, conversationId),
        ));
        for (const scope of scopes) {
          const headSequence = scope.nextSequence - 1;
          for (const participantId of removedParticipantIds) {
            await transaction.insert(schema.agentCursors).values({
              conversationId: scope.id,
              participantId,
              lastProcessedSequence: headSequence,
              updatedAt,
            }).onConflictDoUpdate({
              target: [schema.agentCursors.conversationId, schema.agentCursors.participantId],
              set: {
                lastProcessedSequence: sql`max(${schema.agentCursors.lastProcessedSequence}, ${headSequence})`,
                updatedAt,
              },
            });
          }
        }
      }
      if (!conversation) throw new Error(`Conversation disappeared during roster update: ${conversationId}`);
      return {
        conversation: {
          id: conversation.id,
          workspaceId: conversation.workspaceId ?? "legacy-default-workspace",
          name: conversation.name,
          folderId: conversation.folderId,
          createdAt: conversation.createdAt,
          rosterRevision: revisions[0].rosterRevision,
          participants: participants.map((participant) => ({ ...participant })),
        },
        removedParticipantIds,
      };
    }, { behavior: "immediate" });
  }

  private async messageAttachments(messageIds: string[]): Promise<Map<string, MessageAttachment[]>> {
    const grouped = new Map<string, MessageAttachment[]>();
    for (let offset = 0; offset < messageIds.length; offset += 500) {
      const rows = await this.database
        .select()
        .from(schema.conversationAttachments)
        .where(and(
          inArray(schema.conversationAttachments.messageId, messageIds.slice(offset, offset + 500)),
          eq(schema.conversationAttachments.status, "attached"),
        ))
        .orderBy(asc(schema.conversationAttachments.position));
      for (const row of rows) {
        if (!row.messageId) continue;
        const current = grouped.get(row.messageId) ?? [];
        current.push(messageAttachment(conversationAttachmentRecord(row)));
        grouped.set(row.messageId, current);
      }
    }
    return grouped;
  }

  async getConversation(conversationId: string): Promise<Conversation | undefined> {
    const conversation = await this.database.query.conversations.findFirst({
      where: eq(schema.conversations.id, conversationId),
    });
    if (!conversation) return undefined;
    const [participants, messages] = await Promise.all([
      this.database
        .select()
        .from(schema.participants)
        .where(eq(schema.participants.conversationId, conversationId))
        .orderBy(asc(schema.participants.position)),
      this.database
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, conversationId))
        .orderBy(asc(schema.messages.sequence)),
    ]);
    const attachmentsByMessage = await this.messageAttachments(messages.map(({ id }) => id));
    const inherited = conversation.parentConversationId
      ? await this.getConversationMetadata(conversation.parentConversationId) : undefined;
    return {
      ...threadMetadata(conversation),
      folderId: conversation.folderId,
      id: conversation.id,
      workspaceId: conversation.workspaceId ?? "legacy-default-workspace",
      name: conversation.name,
      createdAt: conversation.createdAt,
      rosterRevision: conversation.rosterRevision,
      participants: participants.map((participant) => ({
        id: participant.id,
        handle: participant.handle ?? participant.id,
        type: participant.type,
        displayName: participant.displayName ?? undefined,
        role: participant.role ?? undefined,
        profile: participant.profile ?? undefined,
        status: participant.status,
      })),
      ...(inherited ? { participants: inherited.participants, rosterRevision: inherited.rosterRevision, ...(inherited.deletionPending ? { deletionPending: true } : {}) } : {}),
      messages: messages.map((message) => ({
        id: message.id,
        conversationId: message.conversationId,
        sequence: message.sequence,
        participantId: message.participantId,
        to: [...message.targets],
        body: message.body,
        replyTo: message.replyTo ?? undefined,
        ...(message.authoredInvocationId !== null ? { authoredInvocationId: message.authoredInvocationId } : {}),
        ...(message.authoredSkill !== null ? { authoredSkill: message.authoredSkill } : {}),
        ...storedMessageDelivery(message),
        createdAt: message.createdAt,
        attachments: attachmentsByMessage.get(message.id) ?? [],
      })),
    };
  }

  async listMessages(
    conversationId: string,
    options: MessageListOptions = {},
  ): Promise<ConversationMessage[] | undefined> {
    const conversation = await this.database.query.conversations.findFirst({
      columns: { id: true },
      where: eq(schema.conversations.id, conversationId),
    });
    if (!conversation) return undefined;
    const conditions = [eq(schema.messages.conversationId, conversationId)];
    if (options.afterSequence !== undefined) conditions.push(gt(schema.messages.sequence, options.afterSequence));
    if (options.beforeSequence !== undefined) conditions.push(lt(schema.messages.sequence, options.beforeSequence));
    const rows = await this.database
      .select()
      .from(schema.messages)
      .where(and(...conditions))
      .orderBy(options.beforeSequence === undefined ? asc(schema.messages.sequence) : desc(schema.messages.sequence))
      .limit(options.limit ?? 2_147_483_647);
    if (options.beforeSequence !== undefined) rows.reverse();
    const attachmentsByMessage = await this.messageAttachments(rows.map(({ id }) => id));
    return rows.map((message) => ({
      id: message.id,
      conversationId: message.conversationId,
      sequence: message.sequence,
      participantId: message.participantId,
      to: [...message.targets],
      body: message.body,
      replyTo: message.replyTo ?? undefined,
      ...(message.authoredInvocationId !== null ? { authoredInvocationId: message.authoredInvocationId } : {}),
      ...(message.authoredSkill !== null ? { authoredSkill: message.authoredSkill } : {}),
      ...storedMessageDelivery(message),
      createdAt: message.createdAt,
      attachments: attachmentsByMessage.get(message.id) ?? [],
    }));
  }

  async stageAttachment(attachment: ConversationAttachmentRecord): Promise<void> {
    if (attachment.status !== "staged" || attachment.messageId !== undefined || attachment.position !== undefined) {
      throw new Error("New attachments must be staged without a message association");
    }
    await this.database.insert(schema.conversationAttachments).values({
      id: attachment.id,
      conversationId: attachment.conversationId,
      uploaderIdentityId: attachment.uploaderIdentityId,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
      contentHash: attachment.contentHash,
      status: "staged",
      createdAt: attachment.createdAt,
    });
  }

  async hasAttachment(attachmentId: string): Promise<boolean> {
    return Boolean(await this.database.query.conversationAttachments.findFirst({
      columns: { id: true }, where: eq(schema.conversationAttachments.id, attachmentId),
    }));
  }

  async getAttachment(conversationId: string, attachmentId: string): Promise<ConversationAttachmentRecord | undefined> {
    const [attachment] = await this.database
      .select()
      .from(schema.conversationAttachments)
      .where(and(
        eq(schema.conversationAttachments.conversationId, conversationId),
        eq(schema.conversationAttachments.id, attachmentId),
      ))
      .limit(1);
    return attachment ? conversationAttachmentRecord(attachment) : undefined;
  }

  async claimStagedAttachmentsForCleanup(cutoff: string, limit: number): Promise<ConversationAttachmentRecord[]> {
    return await this.database.transaction(async (transaction) => {
      const candidates = await transaction
        .select()
        .from(schema.conversationAttachments)
        .where(or(
          eq(schema.conversationAttachments.status, "deleting"),
          and(eq(schema.conversationAttachments.status, "staged"), lt(schema.conversationAttachments.createdAt, cutoff)),
        ))
        .limit(Math.max(1, Math.min(limit, 500)));
      const claimed: Array<typeof schema.conversationAttachments.$inferSelect> = [];
      for (const candidate of candidates) {
        if (candidate.status === "deleting") {
          claimed.push(candidate);
          continue;
        }
        const [updated] = await transaction
          .update(schema.conversationAttachments)
          .set({ status: "deleting" })
          .where(and(
            eq(schema.conversationAttachments.id, candidate.id),
            eq(schema.conversationAttachments.status, "staged"),
            lt(schema.conversationAttachments.createdAt, cutoff),
          ))
          .returning();
        if (updated) claimed.push(updated);
      }
      return claimed.map(conversationAttachmentRecord);
    });
  }

  async completeAttachmentDeletion(attachmentIds: string[]): Promise<void> {
    if (attachmentIds.length === 0) return;
    await this.database
      .delete(schema.conversationAttachments)
      .where(and(
        inArray(schema.conversationAttachments.id, attachmentIds),
        eq(schema.conversationAttachments.status, "deleting"),
      ));
  }

  async appendMessage(message: NewConversationMessage, attachmentIds: string[] = []): Promise<ConversationMessage> {
    return await this.database.transaction(async (transaction) => {
      const [allocated] = await transaction
        .update(schema.conversations)
        .set({ nextSequence: sql`${schema.conversations.nextSequence} + 1` })
        .where(and(eq(schema.conversations.id, message.conversationId), sql`json_extract(${schema.conversations.focusedTask}, '$.closedAt') is null`))
        .returning({ sequence: sql<number>`${schema.conversations.nextSequence} - 1` });
      if (!allocated) throw new Error(`Conversation not found: ${message.conversationId}`);
      await transaction.insert(schema.messages).values({
        id: message.id,
        conversationId: message.conversationId,
        sequence: allocated.sequence,
        participantId: message.participantId,
        targets: message.to,
        body: message.body,
        replyTo: message.replyTo,
        authoredInvocationId: message.authoredInvocationId,
        authoredSkill: message.authoredSkill,
        deliveryState: message.delivery?.state ?? "sealed",
        createdAt: message.createdAt,
        searchText: foldSearchText(message.body),
      });
      const attachments: MessageAttachment[] = [];
      for (const [position, attachmentId] of attachmentIds.entries()) {
        const [candidate] = await transaction
          .select()
          .from(schema.conversationAttachments)
          .where(and(
            eq(schema.conversationAttachments.id, attachmentId),
            eq(schema.conversationAttachments.conversationId, message.conversationId),
            eq(schema.conversationAttachments.uploaderIdentityId, message.participantId),
            eq(schema.conversationAttachments.status, "staged"),
          ))
          .limit(1);
        if (!candidate) throw new ConversationAttachmentUnavailableError("One or more attachments are unavailable");
        const [claimed] = await transaction
          .update(schema.conversationAttachments)
          .set({ status: "attached", messageId: message.id, position })
          .where(and(
            eq(schema.conversationAttachments.id, attachmentId),
            eq(schema.conversationAttachments.conversationId, message.conversationId),
            eq(schema.conversationAttachments.uploaderIdentityId, message.participantId),
            eq(schema.conversationAttachments.status, "staged"),
          ))
          .returning();
        if (!claimed) throw new ConversationAttachmentUnavailableError("One or more attachments are unavailable");
        attachments.push(messageAttachment(conversationAttachmentRecord(claimed)));
      }
      return { ...message, sequence: allocated.sequence, to: [...message.to], attachments };
    });
  }

  /** Routine prompts use the owner's identity. Check their durable origin even after edits/restart. */
  async isInteractiveRequest(conversationId: string, identityId: string, ids: readonly string[]): Promise<boolean> {
    if (!ids.length || ids.length > 100) return false;
    const result = await this.client.execute({
      sql: `SELECT m.id FROM messages m LEFT JOIN message_idempotency i ON i.message_id = m.id
        WHERE m.conversation_id = ? AND m.participant_id = ? AND m.id IN (${ids.map(() => "?").join(",")})
        AND (i.idempotency_key IS NULL OR i.idempotency_key NOT LIKE 'routine:%')`,
      args: [conversationId, identityId, ...ids],
    });
    return result.rows.length === ids.length;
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
    const requestKey = JSON.stringify([
      this.storageKey,
      message.conversationId,
      message.participantId,
      idempotencyKey,
    ]);
    const pending = pendingMessageCommits.get(requestKey);
    if (pending) {
      const result = await pending.commit;
      if (nativeWorkspaceId !== undefined || threadReport || pending.requestFingerprint !== requestFingerprint) {
        return await this.commitMessageWithRetry(message, idempotencyKey, requestFingerprint, attachmentIds, threadReport, nativeWorkspaceId);
      }
      return {
        message: { ...result.message, to: [...result.message.to] },
        outcome: result.outcome === "conflict"
          ? "conflict"
          : pending.requestFingerprint === requestFingerprint
            ? "replayed"
            : "conflict",
      };
    }
    const commit = this.commitMessageWithRetry(message, idempotencyKey, requestFingerprint, attachmentIds, threadReport, nativeWorkspaceId);
    pendingMessageCommits.set(requestKey, { requestFingerprint, commit });
    try {
      return await commit;
    } finally {
      pendingMessageCommits.delete(requestKey);
    }
  }

  private async commitMessageWithRetry(
    message: NewConversationMessage,
    idempotencyKey: string,
    requestFingerprint: string,
    attachmentIds: string[],
    threadReport?: ThreadReportCommitContext,
    nativeWorkspaceId?: string,
  ): Promise<MessageCommitResult> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const result = await this.commitMessageOnce(message, idempotencyKey, requestFingerprint, attachmentIds, threadReport, nativeWorkspaceId);
        const current = (await this.listMessages(message.conversationId))?.find(candidate => candidate.id === result.message.id);
        return current ? { ...result, message: current } : result;
      } catch (error) {
        lastError = error;
        const code = (error as { code?: string }).code;
        if (code !== "SQLITE_BUSY" && code !== "SQLITE_CONSTRAINT") throw error;
        await new Promise((resolve) => setTimeout(resolve, 5 * 2 ** attempt + Math.random() * 5));
      }
    }
    throw lastError;
  }

  private async commitMessageOnce(
    message: NewConversationMessage,
    idempotencyKey: string,
    requestFingerprint: string,
    attachmentIds: string[],
    threadReport?: ThreadReportCommitContext,
    nativeWorkspaceId?: string,
  ): Promise<MessageCommitResult> {
    // A write transaction acquires the lock before the first read. Drizzle's libSQL
    // transaction wrapper currently always starts deferred transactions, which can
    // deadlock when two processes both read and then attempt this commit.
    const transaction = await this.client.transaction("write");
    let result: MessageCommitResult;
    const checkExpiry = () => {
      if (threadReport && (!Number.isFinite(Date.parse(threadReport.expiresAt)) || Date.parse(threadReport.expiresAt) <= Date.now()))
        throw new ConversationThreadUnavailableError("Thread report admission expired");
    };
    try {
      if (nativeWorkspaceId !== undefined) {
        const row = (await transaction.execute({ sql: `SELECT c.id, c.focused_task_json, coalesce(l.state,'active') AS lifecycle
          FROM conversations c LEFT JOIN conversations p ON p.id=c.parent_conversation_id
          JOIN workspaces w ON w.id=c.workspace_id JOIN identities i ON i.id=?
          JOIN workspace_members m ON m.workspace_id=c.workspace_id AND m.identity_id=i.id
          LEFT JOIN conversation_lifecycles l ON l.conversation_id=coalesce(p.id,c.id)
          WHERE c.id=? AND c.workspace_id=? AND (c.parent_conversation_id IS NULL OR (p.id IS NOT NULL AND p.parent_conversation_id IS NULL AND p.workspace_id=c.workspace_id))
            AND c.deletion_pending=0 AND coalesce(p.deletion_pending,0)=0
            AND w.status='active' AND i.type='agent' AND i.status='active' AND m.status='active' AND m.manage_channels=1`,
          args: [message.participantId, message.conversationId, nativeWorkspaceId] })).rows[0];
        const task = row?.focused_task_json ? JSON.parse(String(row.focused_task_json)) as FocusedThreadTask : undefined;
        if (!row || row.lifecycle === "settled" || task?.closedAt || (task && ["pending","starting","running"].includes(task.state)))
          throw new ConversationThreadUnavailableError("Agent write permission changed");
        for (const id of message.to.filter(id => id !== "@conversation")) {
          if (!(await transaction.execute({ sql: `SELECT r.id FROM participants r JOIN conversations c ON c.id=?
            JOIN identities i ON i.id=r.id JOIN workspace_members m ON m.identity_id=i.id AND m.workspace_id=c.workspace_id
            WHERE r.conversation_id=coalesce(c.parent_conversation_id,c.id) AND r.id=? AND r.status='active'
              AND i.status='active' AND m.status='active'`, args: [message.conversationId,id] })).rows.length)
            throw new ConversationThreadUnavailableError("Agent recipient changed");
        }
      }
      if (threadReport) {
        checkExpiry();
        const row = (await transaction.execute({ sql: `SELECT p.id, p.workspace_id, p.parent_conversation_id, p.deletion_pending, c.deletion_pending AS child_deletion_pending,
            c.workspace_id AS child_workspace_id, w.status AS workspace_status, i.type, i.status AS identity_status,
            m.status AS member_status, m.manage_channels, r.status AS participant_status, coalesce(l.state,'active') AS lifecycle
          FROM conversations c JOIN conversations p ON p.id = c.parent_conversation_id
          JOIN workspaces w ON w.id = p.workspace_id JOIN identities i ON i.id = ?
          JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.identity_id = i.id
          LEFT JOIN participants r ON r.conversation_id = p.id AND r.id = i.id
          LEFT JOIN conversation_lifecycles l ON l.conversation_id = p.id WHERE c.id = ?`,
          args: [message.participantId, threadReport.threadId] })).rows[0];
        if (!row || row.deletion_pending || row.child_deletion_pending || row.id !== message.conversationId || row.parent_conversation_id !== null || row.workspace_id !== row.child_workspace_id
          || row.workspace_status !== "active" || row.identity_status !== "active"
          || row.member_status !== "active" || !(row.type === "agent" && row.manage_channels || row.type === "human" && row.participant_status === "active") || row.lifecycle === "settled" || attachmentIds.length) {
          throw new ConversationThreadUnavailableError("Thread report target changed or is unavailable");
        }
        if (threadReport.sourceMessageId !== undefined && !(await transaction.execute({
          sql: "SELECT id FROM messages WHERE conversation_id = ? AND id = ?", args: [threadReport.threadId, threadReport.sourceMessageId] })).rows.length) {
          throw new ConversationThreadUnavailableError("Thread report source unavailable");
        }
        for (const target of message.to.filter(id => id !== "@conversation")) {
          const eligible = (await transaction.execute({ sql: `SELECT p.id FROM participants p
            JOIN identities i ON i.id = p.id JOIN workspace_members m ON m.identity_id = i.id AND m.workspace_id = ?
            WHERE p.conversation_id = ? AND p.id = ? AND p.status <> 'disabled' AND i.status = 'active' AND m.status = 'active'`,
            args: [String(row.workspace_id), message.conversationId, target] })).rows.length;
          if (!eligible) throw new ConversationThreadUnavailableError("Report recipient changed");
        }
      }
      const existingResult = await transaction.execute({
        sql: `
          SELECT i.request_fingerprint, m.id, m.conversation_id, m.sequence,
                 m.participant_id, m.targets_json, m.body, m.reply_to, m.created_at, m.authored_invocation_id, m.authored_skill_json
          FROM message_idempotency i
          JOIN messages m ON m.id = i.message_id
          WHERE i.conversation_id = ? AND i.participant_id = ? AND i.idempotency_key = ?
          LIMIT 1
        `,
        args: [message.conversationId, message.participantId, idempotencyKey],
      });
      const existing = existingResult.rows[0] as Record<string, unknown> | undefined;
      if (existing) {
        result = {
          outcome: existing.request_fingerprint === requestFingerprint ? "replayed" : "conflict",
          message: {
            id: String(existing.id),
            conversationId: String(existing.conversation_id),
            sequence: Number(existing.sequence),
            participantId: String(existing.participant_id),
            to: JSON.parse(String(existing.targets_json)) as string[],
            body: String(existing.body),
            replyTo: existing.reply_to === null ? undefined : String(existing.reply_to),
            ...(existing.authored_invocation_id !== null ? { authoredInvocationId: String(existing.authored_invocation_id) } : {}),
            ...(existing.authored_skill_json !== null ? { authoredSkill: JSON.parse(String(existing.authored_skill_json)) } : {}),
            createdAt: String(existing.created_at),
            attachments: existing.request_fingerprint === requestFingerprint ? [...(message.attachments ?? [])] : [],
          },
        };
        checkExpiry();
        await transaction.commit();
      } else {
        if ((await transaction.execute({ sql: "SELECT id FROM messages WHERE id = ? LIMIT 1", args: [message.id] })).rows.length) {
          throw new ConversationMessageIdConflictError("Message ID is already in use");
        }
        const allocatedResult = await transaction.execute({
          sql: `
            UPDATE conversations SET next_sequence = next_sequence + 1
            WHERE id = ? AND json_extract(focused_task_json, '$.closedAt') IS NULL RETURNING next_sequence - 1 AS sequence
          `,
          args: [message.conversationId],
        });
        const allocated = allocatedResult.rows[0] as Record<string, unknown> | undefined;
        if (!allocated) throw new Error(`Conversation not found: ${message.conversationId}`);
        const sequence = Number(allocated.sequence);
        await transaction.execute({
          sql: `
            INSERT INTO messages
              (id, conversation_id, sequence, participant_id, targets_json, body, reply_to, created_at, authored_invocation_id, authored_skill_json, search_text, delivery_state)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          args: [
            message.id,
            message.conversationId,
            sequence,
            message.participantId,
            JSON.stringify(message.to),
            message.body,
            message.replyTo ?? null,
            message.createdAt,
            message.authoredInvocationId ?? null,
            message.authoredSkill ? JSON.stringify(message.authoredSkill) : null,
            foldSearchText(message.body),
            message.delivery?.state ?? "sealed",
          ],
        });
        for (const [position, attachmentId] of attachmentIds.entries()) {
          const attachmentResult = await transaction.execute({
            sql: `
              SELECT id, conversation_id, uploader_identity_id, filename, mime_type,
                     size, content_hash, created_at
              FROM conversation_attachments
              WHERE id = ? AND conversation_id = ? AND uploader_identity_id = ? AND status = 'staged'
              LIMIT 1
            `,
            args: [attachmentId, message.conversationId, message.participantId],
          });
          if (!attachmentResult.rows[0]) {
            throw new ConversationAttachmentUnavailableError("One or more attachments are unavailable");
          }
          const claimed = await transaction.execute({
            sql: `
              UPDATE conversation_attachments
              SET status = 'attached', message_id = ?, position = ?
              WHERE id = ? AND conversation_id = ? AND uploader_identity_id = ? AND status = 'staged'
            `,
            args: [message.id, position, attachmentId, message.conversationId, message.participantId],
          });
          if (claimed.rowsAffected !== 1) {
            throw new ConversationAttachmentUnavailableError("One or more attachments are unavailable");
          }
        }
        await transaction.execute({
          sql: `
            INSERT INTO message_idempotency
              (conversation_id, participant_id, idempotency_key, request_fingerprint, message_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          args: [
            message.conversationId,
            message.participantId,
            idempotencyKey,
            requestFingerprint,
            message.id,
            message.createdAt,
          ],
        });
        checkExpiry();
        await transaction.commit();
        result = {
          outcome: "created",
          message: { ...message, sequence, to: [...message.to], attachments: [...(message.attachments ?? [])] },
        };
      }
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    }
    const attachments = await this.messageAttachments([result.message.id]);
    return { ...result, message: { ...result.message, attachments: attachments.get(result.message.id) ?? [] } };
  }

  async commitResponse(
    message: NewResponseMessage,
    triggerSequence: number,
  ): Promise<ResponseResult> {
    const deliveryKey = `${this.storageKey}:${message.conversationId}:${message.participantId}:${message.replyTo}`;
    const pending = pendingResponseCommits.get(deliveryKey);
    if (pending) {
      const result = await pending;
      return { message: { ...result.message, to: [...result.message.to] }, created: false };
    }
    const commit = this.commitResponseWithRetry(message, triggerSequence);
    pendingResponseCommits.set(deliveryKey, commit);
    try {
      return await commit;
    } finally {
      pendingResponseCommits.delete(deliveryKey);
    }
  }

  private async commitResponseWithRetry(
    message: NewResponseMessage,
    triggerSequence: number,
  ): Promise<ResponseResult> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return await this.commitResponseOnce(message, triggerSequence);
      } catch (error) {
        lastError = error;
        const code = (error as { code?: string }).code;
        if (code !== "SQLITE_BUSY" && code !== "SQLITE_CONSTRAINT") throw error;
        await new Promise((resolve) => setTimeout(resolve, 5 * 2 ** attempt));
      }
    }
    throw lastError;
  }

  private async commitResponseOnce(
    message: NewResponseMessage,
    triggerSequence: number,
  ): Promise<ResponseResult> {
    return await this.database.transaction(async (transaction) => {
      const [lockedConversation] = await transaction
        .update(schema.conversations)
        .set({ nextSequence: sql`${schema.conversations.nextSequence}` })
        .where(eq(schema.conversations.id, message.conversationId))
        .returning({ id: schema.conversations.id, parentConversationId: schema.conversations.parentConversationId });
      if (!lockedConversation) throw new Error(`Conversation not found: ${message.conversationId}`);
      const [existingDelivery] = await transaction
        .select({ responseMessageId: schema.responseDeliveries.responseMessageId })
        .from(schema.responseDeliveries)
        .where(
          and(
            eq(schema.responseDeliveries.conversationId, message.conversationId),
            eq(schema.responseDeliveries.participantId, message.participantId),
            eq(schema.responseDeliveries.triggerMessageId, message.replyTo),
          ),
        )
        .limit(1);
      if (existingDelivery) {
        const [existing] = await transaction
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.id, existingDelivery.responseMessageId))
          .limit(1);
        if (!existing) throw new Error("Response delivery references a missing response message");
        return {
          created: false,
          message: {
            id: existing.id,
            conversationId: existing.conversationId,
            sequence: existing.sequence,
            participantId: existing.participantId,
            to: [...existing.targets],
            body: existing.body,
            replyTo: existing.replyTo ?? undefined,
            createdAt: existing.createdAt,
            attachments: [],
          },
        };
      }

      // Reuse a committed response above before applying retirement. This check
      // shares the write transaction with allocation, so roster retirement cannot
      // interleave between the floor read and publishing a new thread response.
      if (lockedConversation.parentConversationId) {
        const [cursor] = await transaction.select({ lastProcessedSequence: schema.agentCursors.lastProcessedSequence })
          .from(schema.agentCursors).where(and(
            eq(schema.agentCursors.conversationId, message.conversationId),
            eq(schema.agentCursors.participantId, message.participantId),
          )).limit(1);
        if ((cursor?.lastProcessedSequence ?? 0) >= triggerSequence) {
          throw new ConversationResponseRetiredError("Thread request was retired");
        }
      }
      const [allocated] = await transaction
        .update(schema.conversations)
        .set({ nextSequence: sql`${schema.conversations.nextSequence} + 1` })
        .where(and(eq(schema.conversations.id, message.conversationId), sql`json_extract(${schema.conversations.focusedTask}, '$.closedAt') is null`))
        .returning({ sequence: sql<number>`${schema.conversations.nextSequence} - 1` });
      if (!allocated) throw new Error(`Conversation not found: ${message.conversationId}`);
      await transaction.insert(schema.messages).values({
        id: message.id,
        conversationId: message.conversationId,
        sequence: allocated.sequence,
        participantId: message.participantId,
        targets: message.to,
        body: message.body,
        replyTo: message.replyTo,
        createdAt: message.createdAt,
        searchText: foldSearchText(message.body),
      });
      const updatedAt = new Date().toISOString();
      await transaction
        .insert(schema.agentCursors)
        .values({
          conversationId: message.conversationId,
          participantId: message.participantId,
          lastProcessedSequence: triggerSequence,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: [schema.agentCursors.conversationId, schema.agentCursors.participantId],
          set: {
            lastProcessedSequence: sql`max(${schema.agentCursors.lastProcessedSequence}, ${triggerSequence})`,
            updatedAt,
          },
        });
      await transaction.insert(schema.responseDeliveries).values({
        conversationId: message.conversationId,
        participantId: message.participantId,
        triggerMessageId: message.replyTo,
        triggerSequence,
        responseMessageId: message.id,
        createdAt: updatedAt,
      });
      return {
        created: true,
        message: { ...message, sequence: allocated.sequence, to: [...message.to], attachments: [] },
      };
    });
  }

  async getCursor(conversationId: string, participantId: string): Promise<number> {
    const [cursor] = await this.database
      .select({ lastProcessedSequence: schema.agentCursors.lastProcessedSequence })
      .from(schema.agentCursors)
      .where(
        and(
          eq(schema.agentCursors.conversationId, conversationId),
          eq(schema.agentCursors.participantId, participantId),
        ),
      )
      .limit(1);
    return cursor?.lastProcessedSequence ?? 0;
  }

  async setCursor(conversationId: string, participantId: string, sequence: number): Promise<void> {
    await this.database
      .insert(schema.agentCursors)
      .values({
        conversationId: conversationId,
        participantId,
        lastProcessedSequence: sequence,
        updatedAt: new Date().toISOString(),
      })
      .onConflictDoUpdate({
        target: [schema.agentCursors.conversationId, schema.agentCursors.participantId],
        set: {
          lastProcessedSequence: sequence,
          updatedAt: new Date().toISOString(),
        },
      });
  }

  async close(): Promise<void> {
    this.client.close();
  }
}
