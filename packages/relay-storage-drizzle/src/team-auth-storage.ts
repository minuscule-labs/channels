import type { ResultSet } from "@libsql/client";
import { and, eq, type ExtractTablesWithRelations } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import type { SQLiteTransaction } from "drizzle-orm/sqlite-core";
import * as schema from "./schema.ts";
import { AccountPrincipalStorage } from "./account-principals.ts";

export type TeamAuthDatabase = LibSQLDatabase<typeof schema> | SQLiteTransaction<"async", ResultSet, typeof schema, ExtractTablesWithRelations<typeof schema>>;
export type TeamInvitationRecord = typeof schema.teamAuthInvitations.$inferSelect;
export class TeamAuthStorage {
  readonly accounts: AccountPrincipalStorage;
  constructor(readonly database: TeamAuthDatabase) { this.accounts = new AccountPrincipalStorage(database); }
  transaction<T>(operation: (store: TeamAuthStorage) => Promise<T>): Promise<T> {
    return this.database.transaction(database => operation(new TeamAuthStorage(database)), { behavior: "immediate" });
  }
  async bootstrap() { return (await this.database.select().from(schema.teamAuthBootstrap).where(eq(schema.teamAuthBootstrap.id, "owner")).limit(1))[0]; }
  async user(id: string) { return (await this.database.select().from(schema.teamAuthUsers).where(eq(schema.teamAuthUsers.id, id)).limit(1))[0]; }
  async userByName(name: string) { return (await this.database.select().from(schema.teamAuthUsers).where(eq(schema.teamAuthUsers.username, name)).limit(1))[0]; }
  async provisioning(userId: string) { return (await this.database.select().from(schema.teamAuthProvisioning).where(eq(schema.teamAuthProvisioning.userId, userId)).limit(1))[0]; }
  async invitationByHash(hash: string) { return (await this.database.select().from(schema.teamAuthInvitations).where(eq(schema.teamAuthInvitations.tokenHash, hash)).limit(1))[0]; }
  async invitationByRequest(workspaceId: string, issuerIdentityId: string, requestId: string) { return (await this.database.select().from(schema.teamAuthInvitations).where(and(eq(schema.teamAuthInvitations.workspaceId, workspaceId), eq(schema.teamAuthInvitations.issuerIdentityId, issuerIdentityId), eq(schema.teamAuthInvitations.requestId, requestId))).limit(1))[0]; }
  async invitation(id: string) { return (await this.database.select().from(schema.teamAuthInvitations).where(eq(schema.teamAuthInvitations.id, id)).limit(1))[0]; }
  async invitations(workspaceId: string) { return this.database.select().from(schema.teamAuthInvitations).where(eq(schema.teamAuthInvitations.workspaceId, workspaceId)); }
  async initializeBootstrap() { await this.database.insert(schema.teamAuthBootstrap).values({ id: "owner", complete: false }).onConflictDoNothing(); }
  async updateBootstrap(values: Partial<typeof schema.teamAuthBootstrap.$inferInsert>) { await this.database.update(schema.teamAuthBootstrap).set(values).where(eq(schema.teamAuthBootstrap.id, "owner")); }
  async createProvisioning(values: typeof schema.teamAuthProvisioning.$inferInsert) { await this.database.insert(schema.teamAuthProvisioning).values(values); }
  async createInvitation(values: TeamInvitationRecord) { await this.database.insert(schema.teamAuthInvitations).values(values); }
  async updateInvitation(id: string, values: Partial<TeamInvitationRecord>) { await this.database.update(schema.teamAuthInvitations).set(values).where(eq(schema.teamAuthInvitations.id, id)); }
  async credentials(userId: string) { return this.database.select().from(schema.teamAuthAccounts).where(eq(schema.teamAuthAccounts.userId, userId)); }
  async sessions(userId: string) { return this.database.select().from(schema.teamAuthSessions).where(eq(schema.teamAuthSessions.userId, userId)); }
  async deleteSessions(userId: string) { await this.database.delete(schema.teamAuthSessions).where(eq(schema.teamAuthSessions.userId, userId)); }
}
