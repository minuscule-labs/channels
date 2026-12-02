import { createHmac, randomUUID } from "node:crypto";
import { ConversationService, TeamJoinError } from "@minu/channels-core";
import type { TeamInvitationRecord } from "@minu/channels-relay-storage-drizzle";
import { TeamAuth, TeamAccessError, proofHash, teamHandle, validProof, TEAM_AUTH_PROVIDER } from "./team-auth.ts";
import type { TeamAcceptResult, TeamInvitation, TeamInvitationCreated, TeamInvitationList, TeamInvitationPreview, TeamInvitationCreateInput, TeamMemberList, TeamWorkspaceList } from "./team-access-contracts.ts";

export class TeamMembership {
  constructor(readonly auth: TeamAuth) {}
  private state(invite: TeamInvitationRecord): TeamInvitation["status"] {
    if (invite.completedAt) return "accepted";
    if (invite.revokedAt) return "revoked";
    if (invite.claimedUserId) return Date.parse(invite.recoveryExpiresAt!) > this.auth.now() ? "joining" : "expired";
    return Date.parse(invite.expiresAt) > this.auth.now() ? "available" : "expired";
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
      if (identity?.type === "human") result.push({ identityId: member.identityId, displayName: identity.displayName ?? "Team member", role: member.accessRole, status: member.status, isCurrentAccount: member.identityId === access.principal.identityId });
    }
    return { members: result, role: access.role };
  }
  async create(headers: Headers, workspaceId: string, input: TeamInvitationCreateInput): Promise<TeamInvitationCreated> {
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
        return existing;
      }
      const now = this.auth.now(), id = randomUUID();
      const record: TeamInvitationRecord = { id, workspaceId, issuerIdentityId: access.principal.identityId, requestId: input.requestId, expiresInHours: hours, role: input.role, tokenHash: proofHash(derive(id)), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + hours * 60 * 60_000).toISOString(), revokedAt: null, claimedUserId: null, claimedIdentityId: null, claimedAt: null, recoveryExpiresAt: null, completedAt: null };
      await store.createInvitation(record); return record;
    });
    return { invitation: this.view(record), invitationUrl: `${this.auth.origin}/team/invite#invite=${derive(record.id)}` };
  }

  async list(headers: Headers, workspaceId: string): Promise<TeamInvitationList> {
    await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    return { invitations: (await this.auth.options.storage.invitations(workspaceId)).map(invite => this.view(invite)) };
  }
  async revoke(headers: Headers, workspaceId: string, invitationId: string): Promise<{ revoked: true }> {
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    await this.auth.options.storage.transaction(async store => {
      const invite = await store.invitation(invitationId);
      if (!invite || invite.workspaceId !== workspaceId) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
      if (invite.role === "admin" && access.role !== "owner") throw new TeamAccessError("forbidden", 403, "Only an owner may revoke administrator invitations.");
      if (invite.claimedUserId) throw new TeamAccessError("conflict", 409, "Invitation has already been admitted. Remove membership after joining completes.");
      await store.updateInvitation(invitationId, { revokedAt: new Date(this.auth.now()).toISOString() });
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
    const state = this.state(invite);
    if (state === "expired") throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
    return { invitation: { workspace: { id: workspace.id, name: workspace.name }, role: invite.role, expiresAt: invite.expiresAt, status: state === "accepted" ? "accepted" : state === "joining" ? "joining" : "available" } };
  }
  /** Private continuation preview. Its expiry is the admitted operation's recovery deadline. */
  async resumePreview(headers: Headers, token: string): Promise<{ invitation: TeamInvitationPreview }> {
    const session = await this.auth.requireSession(headers);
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
    if (deadline <= this.auth.now() || Date.parse(session.expiresAt) <= Date.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation recovery window has expired.");
    return { invitation: { workspace: { id: workspace.id, name: workspace.name }, role: invite.role, expiresAt: invite.recoveryExpiresAt!, status: "joining" } };
  }

  async accept(headers: Headers, token: string): Promise<TeamAcceptResult> {
    if (!validProof(token)) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    const session = await this.auth.requireSession(headers);
    const raw = await this.auth.library(this.auth.options.storage).api.getSession({ headers: this.auth.headers(headers.get("cookie") ?? undefined) });
    if (!raw) throw new TeamAccessError("unauthorized", 401, "Sign in to continue.");
    const admitted = await this.auth.options.storage.transaction(async store => {
      const invite = await store.invitationByHash(proofHash(token)); this.requireAvailable(invite);
      if (invite.claimedUserId && invite.claimedUserId !== raw.user.id) throw new TeamAccessError("invitation-used", 409, "Invitation has already been used by another account.");
      if (invite.claimedUserId) {
        if (!invite.completedAt && Date.parse(invite.recoveryExpiresAt!) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation recovery window has expired.");
        return invite;
      }
      await this.issuerAllowed(invite);
      const claim = { claimedUserId: raw.user.id, claimedIdentityId: session.principal.identityId, claimedAt: new Date(this.auth.now()).toISOString(), recoveryExpiresAt: new Date(this.auth.now() + 10 * 60_000).toISOString() };
      if (Date.parse(invite.expiresAt) <= this.auth.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
      await store.updateInvitation(invite.id, claim);
      return { ...invite, ...claim };
    });
    let joined;
    try {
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
  async remove(headers: Headers, workspaceId: string, identityId: string): Promise<{ removed: true }> {
    const access = await this.auth.resolver.requireWorkspaceAccess({ headers, workspaceId, action: "manage-members" });
    const target = await this.auth.options.publicStorage.getWorkspaceMember(workspaceId, identityId);
    if (!target || target.accessRole === "owner" || (access.role === "admin" && target.accessRole !== "member")) throw new TeamAccessError("forbidden", 403, "You cannot remove this member.");
    if (target.status === "active") await new ConversationService(this.auth.options.publicStorage).updateWorkspaceMember(workspaceId, identityId, { actorIdentityId: access.principal.identityId, status: "disabled" }, true);
    return { removed: true };
  }
}
