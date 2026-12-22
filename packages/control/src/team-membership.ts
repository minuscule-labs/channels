import { createHmac, randomUUID } from "node:crypto";
import { ConversationService, ConversationConflictError, TeamJoinError, type AccountWorkspaceAccess, type ResolvedAccountSession } from "@minu/channels-core";
import type { TeamInvitationRecord } from "@minu/channels-relay-storage-drizzle";
import { AccountPrincipalResolver } from "./account-principal.ts";
import { TeamAuth, TeamAccessError, proofHash, teamHandle, validProof, TEAM_AUTH_PROVIDER } from "./team-auth.ts";
import type { TeamAcceptResult, TeamInvitation, TeamInvitationCreated, TeamInvitationList, TeamInvitationPreview, TeamInvitationCreateInput, TeamMemberList, TeamWorkspaceList, TeamOwnerTransferInput, TeamRoleChangeInput } from "./team-access-contracts.ts";

export class TeamMembership {
  constructor(readonly auth: TeamAuth) {}
  private state(invite: TeamInvitationRecord): TeamInvitation["status"] {
    if (invite.completedAt) return "accepted";
    if (invite.revokedAt) return "revoked";
    if (invite.claimedUserId) return Date.parse(invite.recoveryExpiresAt!) > this.auth.now() ? "joining" : "expired";
    return Date.parse(invite.expiresAt) > this.auth.now() ? "available" : "expired";
  }
  private scopedResolver(initial: ResolvedAccountSession, storage: typeof this.auth.options.storage): AccountPrincipalResolver {
    if (storage === this.auth.options.storage) return this.auth.resolver;
    // The request already verified its cookie with the real provider. Inside a private transaction,
    // revalidate only that server-pinned durable session; do not renew through another provider context.
    return new AccountPrincipalResolver({ storage: storage.accounts, resources: this.auth.options.publicStorage,
      sessions: { verifySession: async () => {
        const row = await storage.database.query.teamAuthSessions.findFirst({ columns: { id: true, userId: true, expiresAt: true }, where: (session, { eq }) => eq(session.id, initial.sessionId) });
        return row ? { providerId: TEAM_AUTH_PROVIDER, subject: row.userId, sessionId: row.id, expiresAt: row.expiresAt.toISOString() } : undefined;
      } } });
  }
  private async currentSession(headers: Headers, initial: ResolvedAccountSession, storage = this.auth.options.storage): Promise<ResolvedAccountSession> {
    const current = await this.scopedResolver(initial, storage).authenticate(headers);
    if ((headers.has("x-minu-team-account") && headers.get("x-minu-team-account") !== current.principal.accountId)
      || (headers.has("x-minu-team-service") && headers.get("x-minu-team-service") !== current.principal.serviceId)
      || current.sessionId !== initial.sessionId || current.principal.accountId !== initial.principal.accountId
      || current.principal.identityId !== initial.principal.identityId || current.principal.serviceId !== initial.principal.serviceId) throw new TeamAccessError("unauthorized", 401, "Account changed. Refresh before continuing.");
    return current;
  }
  private async currentIssuer(headers: Headers, workspaceId: string, initial: AccountWorkspaceAccess, storage = this.auth.options.storage): Promise<AccountWorkspaceAccess> {
    const current = await this.scopedResolver(initial, storage).requireWorkspaceAccess({ headers, workspaceId, action: "manage-members", serviceId: initial.principal.serviceId, actorIdentityId: initial.principal.identityId });
    if ((headers.has("x-minu-team-account") && headers.get("x-minu-team-account") !== current.principal.accountId)
      || (headers.has("x-minu-team-service") && headers.get("x-minu-team-service") !== current.principal.serviceId)
      || current.sessionId !== initial.sessionId || current.principal.accountId !== initial.principal.accountId) throw new TeamAccessError("unauthorized", 401, "Account changed. Refresh before continuing.");
    return current;
  }
  private view(invite: TeamInvitationRecord): TeamInvitation { return { id: invite.id, role: invite.role, expiresAt: invite.expiresAt, createdAt: invite.createdAt, status: this.state(invite) }; }
  private requireAvailable(invite?: TeamInvitationRecord): asserts invite is TeamInvitationRecord {
    if (!invite) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    if (invite.revokedAt) throw new TeamAccessError("invitation-revoked", 410, "Invitation was revoked.");
    if (!invite.claimedUserId && Date.parse(invite.expiresAt) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
  }
  private async issuerAllowed(invite: TeamInvitationRecord): Promise<void> {
    const storage = this.auth.options.publicStorage;
    const [identity, workspace, issuer] = await Promise.all([storage.getIdentity(invite.issuerIdentityId), storage.getWorkspace(invite.workspaceId), storage.getWorkspaceMember(invite.workspaceId, invite.issuerIdentityId)]);
    if (identity?.type !== "human" || identity.status !== "active" || workspace?.status !== "active" || issuer?.status !== "active"
      || !["owner", "admin"].includes(issuer.accessRole) || (invite.role === "admin" && issuer.accessRole !== "owner")) throw new TeamAccessError("forbidden", 403, "Invitation is no longer authorized.");
  }
  async workspaces(headers: Headers): Promise<TeamWorkspaceList> {
    const session = await this.auth.requireSession(headers), workspaces = await this.auth.options.publicStorage.listWorkspaces();
    const result = [];
    for (const workspace of workspaces) {
      const member = await this.auth.options.publicStorage.getWorkspaceMember(workspace.id, session.principal.identityId);
      if (workspace.status === "active" && member?.status === "active") result.push({ id: workspace.id, name: workspace.name, role: member.accessRole });
    }
    return { workspaces: result };
  }
  async members(headers: Headers, workspaceId: string): Promise<TeamMemberList> {
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "read" });
    const members = await this.auth.options.publicStorage.listWorkspaceMembers(workspaceId), result = [];
    for (const member of members) {
      const identity = await this.auth.options.publicStorage.getIdentity(member.identityId);
      if (identity?.type === "human") {
        const binding = await this.auth.options.storage.accounts.existingAccountForIdentity(member.identityId);
        const user = binding?.providerId === TEAM_AUTH_PROVIDER ? await this.auth.options.storage.user(binding.subject) : undefined;
        result.push({ identityId: member.identityId, displayName: identity.displayName ?? "Team member", ...(user ? { accountName: user.username } : {}), role: member.accessRole, status: member.status, isCurrentAccount: member.identityId === access.principal.identityId, updatedAt: member.updatedAt });
      }
    }
    return { members: result, role: access.role };
  }
  async changeRole(headers: Headers, workspaceId: string, targetId: string, input: TeamRoleChangeInput | TeamOwnerTransferInput, transfer = false,
    requestPin?: Pick<ResolvedAccountSession, "sessionId" | "principal">, admit?: () => void): Promise<{ changed: true }> {
    if (!input || !["member", "admin"].includes(input.expectedRole) || typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt))
      || (!transfer && (!("role" in input) || !["member", "admin"].includes(input.role)))) throw new TeamAccessError("invalid-input", 400, "Choose a current member/admin role.");
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    if (access.role !== "owner" || targetId === access.principal.identityId) throw new TeamAccessError("forbidden", 403, "Only the current owner may change another member’s role.");
    if (requestPin && (requestPin.sessionId !== access.sessionId || requestPin.principal.accountId !== access.principal.accountId
      || requestPin.principal.identityId !== access.principal.identityId || requestPin.principal.serviceId !== access.principal.serviceId)) throw new TeamAccessError("unauthorized", 401, "Account changed. Refresh before continuing.");
    try {
      await this.auth.options.storage.transaction(async store => {
        const current = async () => {
          const fresh = await this.currentIssuer(headers, workspaceId, access, store);
          if (fresh.role !== "owner") throw new TeamAccessError("forbidden", 403, "Current owner access is required.");
          const binding = await store.accounts.existingAccountForIdentity(targetId), user = binding && await store.user(binding.subject), provisioning = user && await store.provisioning(user.id);
          if (!binding || binding.providerId !== TEAM_AUTH_PROVIDER || binding.status !== "active" || !user || provisioning?.identityId !== targetId) throw new TeamAccessError("forbidden", 403, "Target account is unavailable.");
          // Target lookup may await I/O; expiry/original session are checked at actual admission.
          const final = await this.currentIssuer(headers, workspaceId, access, store);
          if (final.role !== "owner") throw new TeamAccessError("forbidden", 403, "Current owner access is required.");
          admit?.();
        };
        await current();
        await new ConversationService(this.auth.options.publicStorage).changeTeamWorkspaceRole({ workspaceId, actorIdentityId: access.principal.identityId,
          targetIdentityId: targetId, expectedRole: input.expectedRole, expectedUpdatedAt: input.expectedUpdatedAt,
          action: transfer ? "transfer" : (input as TeamRoleChangeInput).role }, current);
      });
    } catch (error) {
      if (error instanceof ConversationConflictError) throw new TeamAccessError("conflict", 409, "Workspace access changed. Refresh before continuing.");
      throw error;
    }
    return { changed: true };
  }
  async create(headers: Headers, workspaceId: string, input: TeamInvitationCreateInput, admit?: () => void): Promise<TeamInvitationCreated> {
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    const hours = input.expiresInHours ?? 24;
    if (!["admin", "member"].includes(input.role) || !Number.isInteger(hours) || hours < 1 || hours > 168) throw new TeamAccessError("invalid-input", 400, "Choose member/admin access and an expiry of 1–168 hours.");
    if (input.role === "admin" && access.role !== "owner") throw new TeamAccessError("forbidden", 403, "Only an owner may invite an administrator.");
    if (typeof input.requestId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(input.requestId)) throw new TeamAccessError("invalid-input", 400, "A creation request ID is required.");
    const serviceId = access.principal.serviceId;
    const derive = (id: string) => createHmac("sha256", this.auth.options.secret).update(`minucrew/team-invite/v1\0${serviceId}\0${id}`).digest("base64url");
    const record = await this.auth.options.storage.transaction(async store => {
      const existing = await store.invitationByRequest(workspaceId, access.principal.identityId, input.requestId);
      if (existing) {
        if (existing.role !== input.role || existing.expiresInHours !== hours) throw new TeamAccessError("conflict", 409, "Invitation creation changed. Start a new request.");
        if (this.state(existing) !== "available") throw new TeamAccessError("conflict", 409, "This creation request no longer has an available invitation.");
        if (existing.tokenHash !== proofHash(derive(existing.id))) throw new TeamAccessError("unavailable", 503, "Invitation link recovery is unavailable.");
        const fresh = await this.currentIssuer(headers, workspaceId, access, store);
        if (existing.role === "admin" && fresh.role !== "owner") throw new TeamAccessError("forbidden", 403, "Only an owner may invite an administrator.");
        return existing;
      }
      const now = this.auth.now(), id = randomUUID();
      const record: TeamInvitationRecord = { id, workspaceId, issuerIdentityId: access.principal.identityId, requestId: input.requestId, expiresInHours: hours, role: input.role, tokenHash: proofHash(derive(id)), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + hours * 60 * 60_000).toISOString(), revokedAt: null, claimedUserId: null, claimedIdentityId: null, claimedAt: null, recoveryExpiresAt: null, completedAt: null };
      const fresh = await this.currentIssuer(headers, workspaceId, access, store);
      if (record.role === "admin" && fresh.role !== "owner") throw new TeamAccessError("forbidden", 403, "Only an owner may invite an administrator.");
      admit?.(); await store.createInvitation(record); return record;
    });
    return { invitation: this.view(record), invitationUrl: `${this.auth.origin}/team/invite#invite=${derive(record.id)}` };
  }

  async list(headers: Headers, workspaceId: string): Promise<TeamInvitationList> {
    await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    return { invitations: (await this.auth.options.storage.invitations(workspaceId)).map(invite => this.view(invite)) };
  }
  async revoke(headers: Headers, workspaceId: string, invitationId: string, admit?: () => void): Promise<{ revoked: true }> {
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    await this.auth.options.storage.transaction(async store => {
      const invite = await store.invitation(invitationId);
      if (!invite || invite.workspaceId !== workspaceId) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
      if (invite.role === "admin" && access.role !== "owner") throw new TeamAccessError("forbidden", 403, "Only an owner may revoke administrator invitations.");
      if (invite.claimedUserId) throw new TeamAccessError("conflict", 409, "Invitation has already been admitted. Remove membership after joining completes.");
      const fresh = await this.currentIssuer(headers, workspaceId, access, store);
      if (invite.role === "admin" && fresh.role !== "owner") throw new TeamAccessError("forbidden", 403, "Only an owner may revoke administrator invitations.");
      admit?.(); await store.updateInvitation(invitationId, { revokedAt: new Date(this.auth.now()).toISOString() });
    });
    return { revoked: true };
  }
  async preview(token: string): Promise<{ invitation: TeamInvitationPreview }> {
    if (!validProof(token)) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    const invite = await this.auth.options.storage.invitationByHash(proofHash(token)); this.requireAvailable(invite);
    // Public metadata access ends at the original deadline even when a private receipt exists.
    // Same-account admission recovery remains available through authenticated accept, not this preview.
    if (!Number.isFinite(Date.parse(invite.expiresAt)) || Date.parse(invite.expiresAt) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
    if (!invite.claimedUserId) await this.issuerAllowed(invite);
    const workspace = await this.auth.options.publicStorage.getWorkspace(invite.workspaceId);
    if (!workspace || workspace.status !== "active") throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    if (!invite.claimedUserId) await this.issuerAllowed(invite);
    const fresh = await this.auth.options.storage.invitationByHash(proofHash(token));
    this.requireAvailable(fresh);
    if (fresh.id !== invite.id || fresh.workspaceId !== invite.workspaceId || fresh.role !== invite.role
      || !Number.isFinite(Date.parse(fresh.expiresAt)) || Date.parse(fresh.expiresAt) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
    const state = this.state(fresh);
    if (state === "expired") throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
    return { invitation: { workspace: { id: workspace.id, name: workspace.name }, role: invite.role, expiresAt: invite.expiresAt, status: state === "accepted" ? "accepted" : state === "joining" ? "joining" : "available" } };
  }
  /** Private continuation preview. Its expiry is the admitted operation's recovery deadline. */
  async resumePreview(headers: Headers, token: string): Promise<{ invitation: TeamInvitationPreview }> {
    const session = await this.auth.resolver.authenticate(headers);
    if (!validProof(token)) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    const invite = await this.auth.options.storage.invitationByHash(proofHash(token));
    if (!invite || !invite.claimedUserId || !invite.claimedIdentityId || invite.revokedAt || invite.completedAt) throw new TeamAccessError("invitation-used", 409, "No pending invitation admission is available.");
    const account = await this.auth.options.storage.accounts.getAccount(TEAM_AUTH_PROVIDER, invite.claimedUserId);
    if (account?.status !== "active" || account.accountId !== session.principal.accountId || invite.claimedIdentityId !== session.principal.identityId) throw new TeamAccessError("forbidden", 403, "This pending admission belongs to another account.");
    const deadline = Date.parse(invite.recoveryExpiresAt ?? "");
    if (!Number.isFinite(deadline) || deadline <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation recovery window has expired.");
    await this.issuerAllowed(invite);
    const [workspace, target] = await Promise.all([
      this.auth.options.publicStorage.getWorkspace(invite.workspaceId),
      this.auth.options.publicStorage.getWorkspaceMember(invite.workspaceId, invite.claimedIdentityId),
    ]);
    if (!workspace || workspace.status !== "active") throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    if (target?.status === "disabled") throw new TeamAccessError("invitation-used", 409, "This invitation cannot restore removed membership.");
    await this.issuerAllowed(invite);
    const currentSession = await this.auth.resolver.authenticate(headers);
    if (currentSession.sessionId !== session.sessionId || currentSession.principal.accountId !== session.principal.accountId) throw new TeamAccessError("unauthorized", 401, "Account changed. Refresh before continuing.");
    const fresh = await this.auth.options.storage.invitationByHash(proofHash(token));
    if (!fresh || fresh.id !== invite.id || fresh.workspaceId !== invite.workspaceId || fresh.role !== invite.role
      || fresh.claimedUserId !== invite.claimedUserId || fresh.claimedIdentityId !== session.principal.identityId
      || fresh.revokedAt || fresh.completedAt || fresh.recoveryExpiresAt !== invite.recoveryExpiresAt) throw new TeamAccessError("invitation-used", 409, "No pending invitation admission is available.");
    if (deadline <= this.auth.now() || Date.parse(session.expiresAt) <= Date.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation recovery window has expired.");
    return { invitation: { workspace: { id: workspace.id, name: workspace.name }, role: invite.role, expiresAt: invite.recoveryExpiresAt!, status: "joining" } };
  }

  async accept(headers: Headers, token: string, admit?: () => void): Promise<TeamAcceptResult> {
    if (!validProof(token)) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    const session = await this.auth.resolver.authenticate(headers);
    const raw = await this.auth.library(this.auth.options.storage).api.getSession({ headers: this.auth.headers(headers.get("cookie") ?? undefined) });
    if (!raw) throw new TeamAccessError("unauthorized", 401, "Sign in to continue.");
    const rawAccount = await this.auth.options.storage.accounts.getAccount(TEAM_AUTH_PROVIDER, raw.user.id);
    if (rawAccount?.accountId !== session.principal.accountId || rawAccount.identityId !== session.principal.identityId) throw new TeamAccessError("unauthorized", 401, "Account changed. Refresh before continuing.");
    const admitted = await this.auth.options.storage.transaction(async store => {
      const invite = await store.invitationByHash(proofHash(token)); this.requireAvailable(invite);
      if (invite.claimedUserId && invite.claimedUserId !== raw.user.id) throw new TeamAccessError("invitation-used", 409, "Invitation has already been used by another account.");
      if (invite.claimedUserId) {
        if (!invite.completedAt && Date.parse(invite.recoveryExpiresAt!) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation recovery window has expired.");
        await this.currentSession(headers, session, store); admit?.(); return invite;
      }
      await this.issuerAllowed(invite);
      const claim = { claimedUserId: raw.user.id, claimedIdentityId: session.principal.identityId, claimedAt: new Date(this.auth.now()).toISOString(), recoveryExpiresAt: new Date(this.auth.now() + 10 * 60_000).toISOString() };
      if (Date.parse(invite.expiresAt) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
      await this.currentSession(headers, session, store); admit?.();
      await store.updateInvitation(invite.id, claim);
      return { ...invite, ...claim };
    });
    let joined;
    try {
      await this.currentSession(headers, session); admit?.();
      joined = await this.auth.options.publicStorage.commitTeamJoin({ id: `invite:${admitted.id}`, issuerIdentityId: admitted.issuerIdentityId,
        expiresAt: new Date(Math.min(Date.parse(admitted.recoveryExpiresAt!), Date.parse(session.expiresAt))).toISOString(),
        member: { workspaceId: admitted.workspaceId, identityId: admitted.claimedIdentityId!, mentionHandle: teamHandle(admitted.claimedIdentityId!), accessRole: admitted.role, status: "active", joinedAt: admitted.claimedAt!, updatedAt: admitted.claimedAt! } });
    } catch (error) {
      if (error instanceof TeamJoinError) throw new TeamAccessError(error.code === "expired" ? "invitation-expired" : "forbidden", error.code === "expired" ? 410 : 403, "Invitation is no longer authorized.");
      throw error;
    }
    if (joined.state === "removed") throw new TeamAccessError("invitation-used", 409, "This invitation cannot restore removed membership.");
    await this.auth.options.storage.updateInvitation(admitted.id, { completedAt: admitted.completedAt ?? new Date(this.auth.now()).toISOString() });
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId: admitted.workspaceId, action: "read" });
    const workspace = (await this.auth.options.publicStorage.getWorkspace(admitted.workspaceId))!;
    return { workspace: { id: workspace.id, name: workspace.name, role: access.role }, alreadyAccepted: joined.state === "already-joined" };
  }
  async remove(headers: Headers, workspaceId: string, identityId: string, admit?: () => void): Promise<{ removed: true }> {
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    const target = await this.auth.options.publicStorage.getWorkspaceMember(workspaceId, identityId);
    if (!target || target.accessRole === "owner" || (access.role === "admin" && target.accessRole !== "member")) throw new TeamAccessError("forbidden", 403, "You cannot remove this member.");
    const current = async () => {
      const target = await this.auth.options.publicStorage.getWorkspaceMember(workspaceId, identityId), issuer = await this.currentIssuer(headers, workspaceId, access);
      if (!target || target.accessRole === "owner" || (issuer.role === "admin" && target.accessRole !== "member")) throw new TeamAccessError("forbidden", 403, "You cannot remove this member.");
      admit?.();
    };
    await current();
    if (target.status === "active") await new ConversationService(this.auth.options.publicStorage).updateWorkspaceMember(workspaceId, identityId, { actorIdentityId: access.principal.identityId, status: "disabled" }, true, current);
    return { removed: true };
  }
}
