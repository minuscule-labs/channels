import type { AccountPrincipal, ConversationStorage, ResolvedAccountSession } from "@minu/channels-core";
import { DrizzleLibSqlRelayStorage, SharedExecutionStorage, TeamAuthStorage } from "@minu/channels-relay-storage-drizzle";
import { AccountAccessError, AccountPrincipalResolver } from "./account-principal.ts";
import { TeamAuth, TeamAccessError, TEAM_AUTH_PROVIDER } from "./team-auth.ts";
import { sharedExecutionAuthority, type createSharedExecutionPolicy } from "./shared-execution.ts";
import type { SharedAgentGrantInput } from "./shared-execution-contracts.ts";

/** Same private/public authority only. No native lifecycle or configuration port. */
export class HostedSharedExecution {
  private readonly resources: TeamAuth["options"]["publicStorage"];
  constructor(readonly auth: TeamAuth, readonly policy: Awaited<ReturnType<typeof createSharedExecutionPolicy>>) {
    this.resources=auth.options.publicStorage;
    this.assertComposition(auth,this.resources);
    Object.freeze(this);
  }
  assertComposition(auth: TeamAuth, resources: ConversationStorage): void {
    const policy=this.policy, authority = sharedExecutionAuthority(policy);
    if (auth!==this.auth || resources!==this.resources || resources!==auth.options.publicStorage || !authority || authority.resources !== resources || !(authority.store instanceof SharedExecutionStorage)
      || authority.store.database !== auth.options.storage.database || !(policy.bindingStore instanceof DrizzleLibSqlRelayStorage)
      || policy.bindingStore.sharedExecution !== authority.store) throw new Error("Hosted execution composition mismatch");
  }
  private same(initial: ResolvedAccountSession, current: ResolvedAccountSession, expected: Readonly<AccountPrincipal>, headers: Headers) {
    const p = current.principal;
    if (initial.sessionId !== current.sessionId || p.accountId !== expected.accountId || p.identityId !== expected.identityId
      || p.serviceId !== expected.serviceId || p.kind !== expected.kind
      || headers.get("x-minu-team-account") !== p.accountId || headers.get("x-minu-team-service") !== p.serviceId) throw new AccountAccessError("unauthenticated");
  }
  async change(headers: Headers, expected: Readonly<AccountPrincipal>, sessionId: string, workspaceId: string, configId: string,
    input: SharedAgentGrantInput, admit: () => void): Promise<void> {
    const initial = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    if (initial.sessionId!==sessionId) throw new AccountAccessError("unauthenticated");
    this.same(initial,initial,expected,headers);
    const entries = await this.policy.catalog(workspaceId,expected.identityId);
    const entry = entries.find(entry => entry.configId === configId);
    if (!entry || entry.fingerprint !== input.fingerprint || entry.revision !== input.expectedRevision) throw new TeamAccessError("conflict",409,"Sharing changed. Refresh before continuing.");
    let admissionError: unknown, admitted = false;
    try {
      await this.policy.changeGrant({ ...input, workspaceId, configId, actorIdentityId: expected.identityId }, async context => {
        try {
          if (!(context.store instanceof SharedExecutionStorage)) throw new AccountAccessError("unavailable");
          const storage = new TeamAuthStorage(context.store.database);
          // Initial provider verification happened above. Under the private write
          // transaction only recheck that pinned durable session; never renew it.
          const resolver = new AccountPrincipalResolver({ storage:storage.accounts, resources:this.resources,
            sessions:{ verifySession:async()=> {
              const row = await storage.database.query.teamAuthSessions.findFirst({ columns:{id:true,userId:true,expiresAt:true},where:(session,{eq})=>eq(session.id,initial.sessionId) });
              return row ? {providerId:TEAM_AUTH_PROVIDER,subject:row.userId,sessionId:row.id,expiresAt:row.expiresAt.toISOString()} : undefined;
            } } });
          const current = await resolver.requireWorkspaceAccess({headers,workspaceId,action:"manage-members",serviceId:expected.serviceId,actorIdentityId:expected.identityId});
          this.same(initial,current,expected,headers);
          this.same(initial,await resolver.authenticate(headers),expected,headers);
          admit(); admitted = true;
        } catch (error) { admissionError = error; throw error; }
      });
    } catch (error) {
      if (admissionError) throw admissionError;
      throw new TeamAccessError(admitted ? "unavailable" : "conflict",admitted ? 503 : 409,
        admitted ? "Unable to confirm sharing. Refresh authoritative state." : "Sharing is unavailable or changed. Refresh before continuing.");
    }
  }
}
