import { and, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import { executionHosts as hosts, executionHostAssignments as assignments } from "./schema.ts";
import type { TeamAuthStorage } from "./team-auth-storage.ts";
import { SharedExecutionStorage } from "./shared-execution.ts";

export type HostRecord = typeof hosts.$inferSelect;
export type HostAssignmentRecord = typeof assignments.$inferSelect;

/** Construct inside TeamAuthStorage.transaction. The account, approvals and credential
 * generations share a single immediate transaction, including across connections. */
export class HostEnrollmentStore {
  readonly profiles: SharedExecutionStorage;
  constructor(readonly storage: TeamAuthStorage) {
    this.profiles = new SharedExecutionStorage(storage.database);
  }
  private get db() { return this.storage.database; }

  async host(id: string) {
    return this.db.query.executionHosts.findFirst({ where: eq(hosts.id, id) });
  }
  async owned(accountId: string) {
    return this.db.select().from(hosts).where(and(eq(hosts.ownerAccountId, accountId), isNotNull(hosts.enrolledAt)));
  }
  async pending(input: typeof hosts.$inferInsert, now: number) {
    await this.db.delete(hosts).where(and(isNull(hosts.enrolledAt), lte(hosts.proofExpiresAt, now)));
    await this.db.insert(hosts).values(input);
  }
  async enrolledKey(publicKey: string) {
    return this.db.query.executionHosts.findFirst({ columns: { id: true },
      where: and(eq(hosts.publicKey, publicKey), isNotNull(hosts.enrolledAt), isNull(hosts.revokedAt)) });
  }
  async enroll(id: string, proofHash: string, now: number) {
    const [host] = await this.db.update(hosts).set({
      proofHash: null, proofExpiresAt: null, enrolledAt: now, lastSeenAt: now,
    }).where(and(eq(hosts.id, id), eq(hosts.proofHash, proofHash), gt(hosts.proofExpiresAt, now),
      isNull(hosts.enrolledAt), isNull(hosts.revokedAt))).returning();
    return host;
  }
  async revokeHost(id: string, now: number) {
    await this.db.update(hosts).set({ revokedAt: now, proofHash: null, proofExpiresAt: null })
      .where(and(eq(hosts.id, id), isNull(hosts.revokedAt)));
    await this.db.update(assignments).set({ revokedAt: now, credentialHash: null, credentialExpiresAt: null })
      .where(and(eq(assignments.hostId, id), isNull(assignments.revokedAt)));
  }
  async assignment(id: string) {
    return this.db.query.executionHostAssignments.findFirst({ where: eq(assignments.id, id) });
  }
  async forWorkspace(workspaceId: string) {
    return this.db.select({ assignment: assignments, label: hosts.label, ownerIdentityId: hosts.ownerIdentityId })
      .from(assignments).innerJoin(hosts, eq(assignments.hostId, hosts.id))
      .where(eq(assignments.workspaceId, workspaceId));
  }
  async forHost(hostId: string) {
    return this.db.select().from(assignments).where(eq(assignments.hostId, hostId));
  }
  async propose(input: typeof assignments.$inferInsert) {
    const [row] = await this.db.insert(assignments).values(input).returning();
    return row!;
  }
  async approve(id: string, actorId: string) {
    const [row] = await this.db.update(assignments).set({ approvedBy: actorId })
      .where(and(eq(assignments.id, id), isNull(assignments.approvedBy), isNull(assignments.revokedAt))).returning();
    return row;
  }
  async revokeAssignment(id: string, now: number) {
    await this.db.update(assignments).set({ revokedAt: now, credentialHash: null, credentialExpiresAt: null })
      .where(and(eq(assignments.id, id), isNull(assignments.revokedAt)));
  }
  async rotate(row: HostAssignmentRecord, hash: string, now: number, expiresAt: number) {
    const result = await this.db.update(assignments).set({
      generation: row.generation + 1, credentialHash: hash, credentialExpiresAt: expiresAt,
    }).where(and(eq(assignments.id, row.id), eq(assignments.generation, row.generation),
      isNotNull(assignments.approvedBy), isNull(assignments.revokedAt),
      row.generation === 0 ? isNull(assignments.credentialHash) : gt(assignments.credentialExpiresAt, now)
    )).returning({ id: assignments.id });
    if (!result.length) return false;
    await this.db.update(hosts).set({ lastSeenAt: now }).where(eq(hosts.id, row.hostId));
    return true;
  }
}
