import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Private installation state. These tables never belong to the Channels API database.
export const teamAuthUsers = sqliteTable("team_auth_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  username: text("username").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const teamAuthSessions = sqliteTable("team_auth_sessions", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  userId: text("user_id").notNull().references(() => teamAuthUsers.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
}, (table) => [index("team_auth_sessions_user_idx").on(table.userId)]);

export const teamAuthAccounts = sqliteTable("team_auth_accounts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => teamAuthUsers.id, { onDelete: "cascade" }),
  password: text("password"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
  scope: text("scope"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (table) => [
  index("team_auth_accounts_user_idx").on(table.userId),
  uniqueIndex("team_auth_accounts_provider_unique").on(table.providerId, table.accountId),
]);

export const teamAuthVerifications = sqliteTable("team_auth_verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (table) => [index("team_auth_verifications_identifier_idx").on(table.identifier)]);

export const teamAuthAdapterSchema = { user: teamAuthUsers, session: teamAuthSessions, account: teamAuthAccounts, verification: teamAuthVerifications };

export const teamAuthProvisioning = sqliteTable("team_auth_provisioning", {
  userId: text("user_id").primaryKey().references(() => teamAuthUsers.id),
  identityId: text("identity_id").notNull().unique(),
  sourceId: text("source_id").notNull(),
  createdAt: text("created_at").notNull(),
});
export const teamAuthBootstrap = sqliteTable("team_auth_bootstrap", {
  id: text("id").primaryKey(),
  proofHash: text("proof_hash"),
  proofExpiresAt: text("proof_expires_at"),
  userId: text("user_id").references(() => teamAuthUsers.id),
  workspaceId: text("workspace_id"),
  workspaceName: text("workspace_name"),
  admittedAt: text("admitted_at"),
  complete: integer("complete", { mode: "boolean" }).notNull().default(false),
}, table => [check("team_auth_bootstrap_singleton", sql`${table.id} = 'owner'`)]);
export const teamAuthInvitations = sqliteTable("team_auth_invitations", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  issuerIdentityId: text("issuer_identity_id").notNull(),
  requestId: text("request_id").notNull(),
  expiresInHours: integer("expires_in_hours").notNull(),
  role: text("role", { enum: ["admin", "member"] }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  revokedAt: text("revoked_at"),
  claimedUserId: text("claimed_user_id").references(() => teamAuthUsers.id),
  claimedIdentityId: text("claimed_identity_id"),
  claimedAt: text("claimed_at"),
  recoveryExpiresAt: text("recovery_expires_at"),
  completedAt: text("completed_at"),
}, table => [uniqueIndex("team_auth_invitation_request_unique").on(table.workspaceId, table.issuerIdentityId, table.requestId), index("team_auth_invitations_workspace_idx").on(table.workspaceId), check("team_auth_invitation_role", sql`${table.role} in ('admin', 'member')`)]);
