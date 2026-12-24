/** Browser-safe access-only DTOs. Responses never expose provider users, email, cookies or session IDs. */
export type TeamRole = "owner" | "admin" | "member";
export interface TeamAccount { accountName: string; displayName: string }
export interface TeamPrincipal { kind: "account"; serviceId: string; accountId: string; identityId: string }
export interface TeamSession { principal: TeamPrincipal; account: TeamAccount; expiresAt: string }
export interface TeamWorkspace { id: string; name: string; role: TeamRole }
export interface TeamMember { identityId: string; displayName: string; accountName?: string; role: TeamRole; status: "active" | "disabled"; isCurrentAccount: boolean; updatedAt: string }
export interface TeamRoleChangeInput { expectedRole: "member" | "admin"; expectedUpdatedAt: string; role: "member" | "admin" }
export interface TeamOwnerTransferInput { expectedRole: "member" | "admin"; expectedUpdatedAt: string }
export interface TeamInvitation { id: string; role: "admin" | "member"; expiresAt: string; createdAt: string; status: "available" | "joining" | "accepted" | "revoked" | "expired" }
export interface TeamInvitationPreview { workspace: { id: string; name: string }; role: "admin" | "member"; expiresAt: string; status: "available" | "joining" | "accepted" }
export interface TeamStatus { setupRequired: boolean; session: TeamSession | null }
export interface TeamCredentials { accountName: string; password: string }
export type TeamSignInInput = TeamCredentials | { email: string; password: string };
/** Older setup clients omit email and continue to use username sign-in. */
export interface TeamAccountInput extends TeamCredentials { email?: string; displayName: string; requestRecoveryCode?: boolean }
export interface TeamSetupPreview { remainingMs: number }
export interface TeamSetupInput extends TeamAccountInput { proof: string; workspaceName: string }
export interface TeamRegisterInput extends TeamAccountInput { token: string }
export interface TeamSignInResult { session: TeamSession }
/** Only a new registration can return a code. Session and sign-in responses never contain one. */
export interface TeamRegistrationResult extends TeamSignInResult { recoveryCode?: string }
export interface TeamRecoveryInput { login: string; recoveryCode: string; newPassword: string }
export interface TeamRecoveryResult { recoveryCode: string }
export interface TeamSetupResult extends TeamRegistrationResult { workspace: TeamWorkspace }
export interface TeamWorkspaceList { workspaces: TeamWorkspace[] }
export interface TeamMemberList { members: TeamMember[]; role: TeamRole }
export interface TeamInvitationList { invitations: TeamInvitation[] }
/** Only link creation returns the new bearer grant, once, inside its fragment URL. */
export interface TeamInvitationCreateInput { requestId: string; role: "admin" | "member"; expiresInHours?: number }
export interface TeamInvitationCreated { invitation: TeamInvitation; invitationUrl: string }
export interface TeamAcceptResult { workspace: TeamWorkspace; alreadyAccepted: boolean }
export interface TeamAccessErrorBody { error: string; code: "unauthorized" | "forbidden" | "invalid-input" | "conflict" | "invitation-expired" | "invitation-revoked" | "invitation-used" | "unavailable" | "rate-limited" | "not-found" }

/** Paths use encoded opaque IDs. All mutations are bounded JSON POSTs with exact approved Origin. */
export const TEAM_ACCESS_PATHS = {
  status: "/team/api/status",
  setup: "/team/api/setup",
  setupPreview: "/team/api/setup/preview",
  register: "/team/api/register",
  signIn: "/team/api/sign-in",
  signOut: "/team/api/sign-out",
  account: "/team/api/account",
  accountProfile: "/team/api/account/profile",
  accountPassword: "/team/api/account/password",
  accountSignOutOthers: "/team/api/account/sign-out-others",
  accountRecoveryCode: "/team/api/account/recovery-code",
  accountRecover: "/team/api/account/recover",
  accountReset: "/team/api/account/reset",
  invitationPreview: "/team/api/invitations/preview",
  invitationAccept: "/team/api/invitations/accept",
  invitationResumePreview: "/team/api/invitations/resume-preview",
  workspaces: "/team/api/workspaces",
} as const;
