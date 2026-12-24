import type { ResultSet } from "@libsql/client";
import { and, eq, ne, like, type ExtractTablesWithRelations } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import type { SQLiteTransaction } from "drizzle-orm/sqlite-core";
import * as schema from "./schema.ts";
import { AccountPrincipalStorage } from "./account-principals.ts";

export type TeamAuthDatabase = LibSQLDatabase<typeof schema> | SQLiteTransaction<"async", ResultSet, typeof schema, ExtractTablesWithRelations<typeof schema>>;
export type TeamInvitationRecord = typeof schema.teamAuthInvitations.$inferSelect;
// libSQL's local client cannot overlap write transactions on one connection. Database
// transactions still own cross-connection/process authority; this queue only orders local callers.
const writes = new WeakMap<object, Promise<unknown>>();
export class TeamAuthStorage {
  readonly accounts: AccountPrincipalStorage;
  constructor(readonly database: TeamAuthDatabase) { this.accounts = new AccountPrincipalStorage(database); }
  async transaction<T>(operation: (store: TeamAuthStorage) => Promise<T>): Promise<T> {
    const previous = writes.get(this.database) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(() => this.database.transaction(database => operation(new TeamAuthStorage(database)), { behavior: "immediate" }));
    writes.set(this.database, current);
    try { return await current; } finally { if (writes.get(this.database) === current) writes.delete(this.database); }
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
  async session(id: string) { return (await this.database.select().from(schema.teamAuthSessions).where(eq(schema.teamAuthSessions.id, id)).limit(1))[0]; }
  async deleteOtherSessions(userId: string, sessionId: string) { await this.database.delete(schema.teamAuthSessions).where(and(eq(schema.teamAuthSessions.userId, userId), ne(schema.teamAuthSessions.id, sessionId))); }
  async setName(userId: string, name: string, now: Date) { await this.database.update(schema.teamAuthUsers).set({ name, updatedAt: now }).where(eq(schema.teamAuthUsers.id, userId)); }
  async setPassword(userId: string, password: string, now: Date) {
    const rows = await this.database.update(schema.teamAuthAccounts).set({ password, updatedAt: now }).where(and(eq(schema.teamAuthAccounts.userId, userId), eq(schema.teamAuthAccounts.providerId, "credential"))).returning({ id: schema.teamAuthAccounts.id });
    if (rows.length !== 1) throw new Error("Account credential unavailable");
  }
  async resetProof(identifier: string) { return (await this.database.select().from(schema.teamAuthVerifications).where(eq(schema.teamAuthVerifications.identifier, identifier)).limit(1))[0]; }
  async createResetProof(input: typeof schema.teamAuthVerifications.$inferInsert) { await this.database.insert(schema.teamAuthVerifications).values(input); }
  async deleteRecoveryCodes(userId: string) {
    await this.database.delete(schema.teamAuthVerifications).where(and(
      eq(schema.teamAuthVerifications.value, userId), like(schema.teamAuthVerifications.identifier, "crew-recovery-code-v1:%"),
    ));
  }
  async deleteResetProofs(userId: string) { await this.database.delete(schema.teamAuthVerifications).where(and(eq(schema.teamAuthVerifications.value, userId), like(schema.teamAuthVerifications.identifier, "crew-password-reset-v1:%"))); }
}
