import type {
  AccountBinding, AccountPrincipalStorage, AccountResourceReader, AccountSessionVerifier,
  AccountWorkspaceAccess, AccountWorkspaceAction, ResolvedAccountSession,
} from "@minu/channels-core";

export class AccountAccessError extends Error {
  constructor(readonly code: "unauthenticated" | "forbidden" | "unavailable") {
    super(code === "unauthenticated" ? "Authenticated account required" : code === "forbidden" ? "Account access denied" : "Account verification unavailable");
    this.name = "AccountAccessError";
  }
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
}

/** Server-only principal boundary, to be composed with closed hosted ingress in MC-06/MC-07. */
export class AccountPrincipalResolver {
  private readonly now: () => number;

  constructor(private readonly options: {
    storage: AccountPrincipalStorage;
    sessions: AccountSessionVerifier;
    resources: AccountResourceReader;
    now?: () => number;
  }) { this.now = options.now ?? Date.now; }

  /** Trusted provisioning after owner/bootstrap or invitation acceptance; never a public signup route. */
  async bindAccount(input: { providerId: string; subject: string; identityId: string }): Promise<AccountBinding> {
    const identity = await this.options.resources.getIdentity(input.identityId);
    if (!identity || identity.id !== input.identityId || identity.type !== "human" || identity.status !== "active") {
      throw new AccountAccessError("forbidden");
    }
    return this.options.storage.bindAccount(input);
  }

  async authenticate(headers: Headers): Promise<ResolvedAccountSession> {
    return this.guard(async () => {
      const session = await this.options.sessions.verifySession(headers);
      if (!session || !validIdentifier(session.providerId) || !validIdentifier(session.subject)
        || !validIdentifier(session.sessionId) || !Number.isFinite(Date.parse(session.expiresAt))
        || Date.parse(session.expiresAt) <= this.now()) throw new AccountAccessError("unauthenticated");
      const account = await this.options.storage.getAccount(session.providerId, session.subject);
      if (!account || !validIdentifier(account.accountId) || !validIdentifier(account.identityId) || account.status !== "active" || account.providerId !== session.providerId || account.subject !== session.subject) {
        throw new AccountAccessError("unauthenticated");
      }
      const identity = await this.options.resources.getIdentity(account.identityId);
      if (!identity || identity.id !== account.identityId || identity.type !== "human" || identity.status !== "active") {
        throw new AccountAccessError("unauthenticated");
      }
      const authority = await this.options.storage.getServiceIdentity();
      if (!validIdentifier(authority.serviceId)) throw new AccountAccessError("unavailable");
      this.requireUnexpired(session.expiresAt);
      return {
        principal: { kind: "account", serviceId: authority.serviceId, accountId: account.accountId, identityId: identity.id },
        sessionId: session.sessionId, expiresAt: session.expiresAt,
      };
    });
  }

  /** Revalidate session, account, human and current membership for every operation, including stream checks. */
  async requireWorkspaceAccess(input: {
    headers: Headers;
    workspaceId: string;
    action: AccountWorkspaceAction;
    /** Optional request claims may agree with server authority, never replace it. */
    serviceId?: string;
    actorIdentityId?: string;
  }): Promise<AccountWorkspaceAccess> {
    return this.guard(async () => {
      const session = await this.authenticate(input.headers);
      const principal = session.principal;
      if (!validIdentifier(input.workspaceId)
        || (input.serviceId !== undefined && input.serviceId !== principal.serviceId)
        || (input.actorIdentityId !== undefined && input.actorIdentityId !== principal.identityId)) {
        throw new AccountAccessError("forbidden");
      }
      const [workspace, member] = await Promise.all([
        this.options.resources.getWorkspace(input.workspaceId),
        this.options.resources.getWorkspaceMember(input.workspaceId, principal.identityId),
      ]);
      if (!workspace || workspace.id !== input.workspaceId || workspace.status !== "active"
        || !member || member.workspaceId !== input.workspaceId || member.identityId !== principal.identityId || member.status !== "active"
        || !["owner", "admin", "member"].includes(member.accessRole)
        || !["read", "participate", "manage-members"].includes(input.action)
        || (input.action === "manage-members" && member.accessRole === "member")) {
        throw new AccountAccessError("forbidden");
      }
      this.requireUnexpired(session.expiresAt);
      return { ...session, workspaceId: workspace.id, role: member.accessRole };
    });
  }

  private requireUnexpired(expiresAt: string): void {
    const now = this.now();
    if (!Number.isFinite(now) || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= now) {
      throw new AccountAccessError("unauthenticated");
    }
  }

  private async guard<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      if (error instanceof AccountAccessError) throw error;
      // Provider/storage errors may contain transport or credential details. Fail closed with a safe error.
      throw new AccountAccessError("unavailable");
    }
  }
}
