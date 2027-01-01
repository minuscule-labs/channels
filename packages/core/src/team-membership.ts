import { isReservedMentionHandle } from "./mentions.ts";
import type { Identity, Workspace, WorkspaceMember } from "./types.ts";

/** Private admitted request. The receipt commits in the same transaction as membership. */
export type TeamJoinRequest = { id: string; member: WorkspaceMember } & (
  | { bootstrapWorkspace: Workspace; issuerIdentityId?: never; expiresAt?: never }
  | { bootstrapWorkspace?: never; issuerIdentityId: string; expiresAt: string }
);
export interface TeamJoinResult { state: "joined" | "already-joined" | "removed"; member?: WorkspaceMember }
export interface TeamJoinStorage { commitTeamJoin(request: TeamJoinRequest): Promise<TeamJoinResult> }
export class TeamJoinError extends Error {
  constructor(readonly code: "expired" | "forbidden" | "conflict") { super("Team membership admission failed"); this.name = "TeamJoinError"; }
}
export function teamJoinFingerprint(request: TeamJoinRequest): string { const { expiresAt: _deadline, ...effect } = request; return JSON.stringify(effect); }
export function validateTeamJoin(request: TeamJoinRequest, snapshot: {
  identity?: Identity; workspace?: Workspace; issuer?: Identity; issuerMember?: WorkspaceMember; member?: WorkspaceMember;
}): void {
  const { member, bootstrapWorkspace } = request;
  // Only the operator's first-owner setup may proceed without an invitation deadline.
  if (!request.bootstrapWorkspace) {
    const deadline = Date.parse(request.expiresAt);
    if (!Number.isFinite(deadline) || deadline <= Date.now()) throw new TeamJoinError("expired");
  }
  if (!snapshot.identity || snapshot.identity.id !== member.identityId || snapshot.identity.type !== "human" || snapshot.identity.status !== "active"
    || member.status !== "active" || isReservedMentionHandle(member.mentionHandle) || !/^[a-z][a-z0-9_]{2,62}$/.test(member.mentionHandle)) throw new TeamJoinError("forbidden");
  if (bootstrapWorkspace) {
    if (snapshot.workspace || bootstrapWorkspace.id !== member.workspaceId || bootstrapWorkspace.status !== "active" || member.accessRole !== "owner" || request.issuerIdentityId) throw new TeamJoinError("conflict");
  } else {
    if (!snapshot.workspace || snapshot.workspace.id !== member.workspaceId || snapshot.workspace.status !== "active"
      || !snapshot.issuer || snapshot.issuer.type !== "human" || snapshot.issuer.status !== "active"
      || !snapshot.issuerMember || snapshot.issuerMember.identityId !== request.issuerIdentityId
      || snapshot.issuerMember.workspaceId !== member.workspaceId || snapshot.issuerMember.status !== "active"
      || !["owner", "admin"].includes(snapshot.issuerMember.accessRole)
      || !["admin", "member"].includes(member.accessRole)
      || (member.accessRole === "admin" && snapshot.issuerMember.accessRole !== "owner")) throw new TeamJoinError("forbidden");
  }
  if (snapshot.member?.status === "disabled") throw new TeamJoinError("forbidden");
}
