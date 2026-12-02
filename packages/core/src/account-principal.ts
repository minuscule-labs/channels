import type { Identity, Workspace, WorkspaceAccessRole, WorkspaceMember } from "./types.ts";

/** An installation's durable authority. Endpoint URLs may change without changing this ID. */
export interface ServiceIdentity {
  serviceId: string;
  createdAt: string;
}

/** Private mapping. Provider subjects are opaque identifiers, never an email-based identity join. */
export interface AccountBinding {
  accountId: string;
  providerId: string;
  subject: string;
  identityId: string;
  status: "active" | "disabled";
  createdAt: string;
  updatedAt: string;
}

export interface AccountPrincipalStorage {
  getServiceIdentity(): Promise<ServiceIdentity>;
  getAccount(providerId: string, subject: string): Promise<AccountBinding | undefined>;
  /** Trusted provisioning only. Existing subjects and humans must never be reassigned. */
  bindAccount(input: { providerId: string; subject: string; identityId: string }): Promise<AccountBinding>;
  setAccountStatus(accountId: string, status: AccountBinding["status"]): Promise<boolean>;
}

export class AccountBindingConflictError extends Error {
  constructor() { super("Account binding conflicts with an existing account or human"); this.name = "AccountBindingConflictError"; }
}

/** Produced only by a trusted session verifier; must not be populated from request claims. */
export interface VerifiedAccountSession {
  providerId: string;
  subject: string;
  sessionId: string;
  expiresAt: string;
}

export interface AccountSessionVerifier {
  /** Verify credentials and current revocation state on every call. No identity/role from the client. */
  verifySession(headers: Headers): Promise<VerifiedAccountSession | undefined>;
}

/** Server-side account principal, distinct from integrations, internal services and agents. */
export interface AccountPrincipal {
  kind: "account";
  serviceId: string;
  accountId: string;
  identityId: string;
}

export interface ResolvedAccountSession {
  principal: AccountPrincipal;
  /** A server-side record identifier, not a cookie or bearer credential. */
  sessionId: string;
  expiresAt: string;
}

export interface AccountResourceReader {
  getIdentity(identityId: string): Promise<Identity | undefined>;
  getWorkspace(workspaceId: string): Promise<Workspace | undefined>;
  getWorkspaceMember(workspaceId: string, identityId: string): Promise<WorkspaceMember | undefined>;
}

/** Workspace administration here grants no native execution or host administration rights. */
export type AccountWorkspaceAction = "read" | "participate" | "manage-members";
export interface AccountWorkspaceAccess extends ResolvedAccountSession {
  workspaceId: string;
  role: WorkspaceAccessRole;
}
