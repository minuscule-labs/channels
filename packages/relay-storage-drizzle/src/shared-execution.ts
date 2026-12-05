import { and, eq } from "drizzle-orm";
import type { SharedExecutionGrant, SharedExecutionGrantContext, SharedExecutionSession, SharedExecutionStore } from "@minu/channels-relay";
import type { TeamAuthDatabase } from "./team-auth-storage.ts";
import { workspaceConfig, agentConfig } from "./configuration-records.ts";
import { localWorkspaceConfigs, workspaceAgentConfigs, sharedExecutionGrants as grants, sharedExecutionSessions as sessions } from "./schema.ts";

export class SharedExecutionStorage implements SharedExecutionStore {
  constructor(readonly database: TeamAuthDatabase) {}
  async getGrant(workspaceId: string, configId: string) {
    const row = (await this.database.select().from(grants).where(and(eq(grants.workspaceId, workspaceId), eq(grants.configId, configId))))[0];
    if (!row) return undefined;
    const grant = row.definition;
    if (!grant || grant.workspaceId !== row.workspaceId || grant.configId !== row.configId || grant.revision !== row.revision
      || !Number.isSafeInteger(grant.revision) || grant.revision < 1 || !["approved", "revoked"].includes(grant.state)
      || grant.nativeAccess !== "full-os-user" || !/^[a-f0-9]{64}$/.test(grant.fingerprint) || !grant.actorIdentityId) throw new Error("Invalid execution grant");
    return grant;
  }
  async getWorkspaceConfig(workspaceId: string) {
    const row = (await this.database.select().from(localWorkspaceConfigs).where(eq(localWorkspaceConfigs.workspaceId,workspaceId)))[0];
    return row ? workspaceConfig(row) : undefined;
  }
  async getAgentConfig(configId: string) {
    const row = (await this.database.select().from(workspaceAgentConfigs).where(eq(workspaceAgentConfigs.id,configId)))[0];
    return row ? agentConfig(row) : undefined;
  }
  async putGrant(grant: SharedExecutionGrant, expectedRevision: number, admit?: (context: SharedExecutionGrantContext) => Promise<void>): Promise<boolean> {
    if (admit) return this.database.transaction(async database => {
      const scoped = new SharedExecutionStorage(database);
      await admit({ store: scoped, profiles: scoped });
      return scoped.putGrant(grant, expectedRevision);
    }, { behavior: "immediate" });
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || grant.revision !== expectedRevision + 1
      || !["approved", "revoked"].includes(grant.state) || grant.nativeAccess !== "full-os-user") throw new Error("Invalid execution grant revision");
    const values = { workspaceId: grant.workspaceId, configId: grant.configId, revision: grant.revision, definition: grant };
    const changed = expectedRevision === 0
      ? await this.database.insert(grants).values(values).onConflictDoNothing().returning({ id: grants.configId })
      : await this.database.update(grants).set(values).where(and(eq(grants.workspaceId, grant.workspaceId), eq(grants.configId, grant.configId), eq(grants.revision, expectedRevision))).returning({ id: grants.configId });
    return changed.length === 1;
  }
  async getSession(runtimeAdapter: string, sessionId: string) {
    return (await this.database.select().from(sessions).where(and(eq(sessions.runtimeAdapter, runtimeAdapter), eq(sessions.sessionId, sessionId))))[0]?.definition;
  }
  async putSession(session: SharedExecutionSession) {
    // A native session cannot be reassigned to another profile or workspace.
    await this.database.insert(sessions).values({ runtimeAdapter: session.runtimeAdapter, sessionId: session.sessionId, definition: session });
  }
}
