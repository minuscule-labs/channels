import type { HostManagementInput, HostManagementResult, OwnedDevices, WorkspaceAssignments } from "@minu/channels-control/host-enrollment-contracts";
import type { HostedPageScope } from "./hosted-scope";
import type { CreateServerAgentInput, ServerHarnessStatus, WorkspaceAgentAvailability, WorkspaceAgentCatalog, WorkspaceAgentAvailabilityInput } from "@minu/channels-control/shared-execution-contracts";
import type { TeamRoleChangeInput, TeamOwnerTransferInput, TeamAccount, TeamAcceptResult, TeamInvitationCreated, TeamInvitationList, TeamInvitationPreview, TeamMemberList, TeamRegisterInput, TeamRegistrationResult, TeamRecoveryInput, TeamRecoveryResult, TeamSetupInput, TeamSetupPreview, TeamSetupResult, TeamSignInResult, TeamStatus, TeamSignInInput, TeamWorkspaceList, TeamPrincipal, TeamInvitationCreateInput, TeamSession } from "@minu/channels-control/team-access-contracts";

/** Proofs stay in this page's memory, never query parameters or persistent browser storage. */
export type TeamAccessProof = { kind: "setup" | "invite" | "reset"; token: string };
const proofPattern = /^[A-Za-z0-9_-]{32,128}$/;

export function teamAccessProof(url: URL): TeamAccessProof | undefined {
  if (url.search || url.username || url.password) return undefined;
  const path = url.pathname.replace(/\/+$/, "");
  const kind = path === "/team/setup" ? "setup" : path === "/team/invite" ? "invite" : path === "/team/reset" ? "reset" : undefined;
  if (!kind) return undefined;
  const values = new URLSearchParams(url.hash.slice(1));
  const token = values.get(kind);
  if (values.size !== 1 || !token || !proofPattern.test(token)) return undefined;
  return { kind, token };
}

export function consumeTeamAccessProof(location: Pick<Location, "href" | "pathname">, history: Pick<History, "replaceState">): TeamAccessProof | undefined {
  const url = new URL(location.href);
  const proof = teamAccessProof(url);
  if (url.hash || url.search) history.replaceState(null, "", location.pathname);
  return proof;
}

export function isSameTeamInvitation(value: string, origin: string): boolean {
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.origin === origin && teamAccessProof(url)?.kind === "invite";
  } catch { return false; }
}

export class TeamAccessError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = "TeamAccessError"; }
}

/** No redirects or request URL/body reflection: credentials and invitation grants belong only in bounded JSON. */
export async function teamAccessRequest<T>(path: string, options: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> } = {}, root = "/team/api"): Promise<T> {
  const response = await fetch(`${root}/${path}`, {
    method: options.method ?? "GET", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    signal: options.signal,
    headers: { ...options.headers, ...(options.body === undefined ? {} : { "content-type": "application/json" }) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  if (!response.ok) {
    let code: unknown;
    try { const value = await response.json() as { code?: unknown }; code = value?.code; } catch { /* Use the bounded status message below. */ }
    const message = code === "invitation-expired" ? "This invitation has expired. Ask for a new link."
      : code === "invitation-revoked" ? "This invitation has been revoked. Ask for a new link."
      : code === "invitation-used" ? "This invitation has already been used. Ask for a new link."
      : response.status === 401 ? path === "sign-in" ? "Email, username or password is incorrect." : "Sign in to continue."
      : response.status === 429 ? "Too many attempts. Please wait a moment and try again."
      : response.status === 404 || response.status === 410 ? path.startsWith("workspaces/") ? "This workspace is unavailable." : "This link is unavailable. It may have expired, been revoked, or already been used."
      : response.status === 403 ? path === "setup" ? "Unable to use this setup link. Open the latest setup link from the person running MinuCrew." : "You don’t have permission to do that."
      : response.status === 409 && path === "register" ? "This email or username is unavailable. Try another or sign in to your existing account."
      : response.status === 409 ? path === "setup" ? "Couldn’t finish setup with these details. Keep the original account and workspace name, then try again." : "This action conflicts with a newer change. Check your access and try again."
      : response.status === 400 && path === "account/recover" ? "Check your email or username and your recovery code."
      : response.status === 400 && path === "account/recovery-code" ? "Check your current password."
      : response.status === 400 ? "Check your details and try again."
      : "Unable to complete this request. Please try again.";
    throw new TeamAccessError(response.status, message);
  }
  return response.json() as Promise<T>;
}


export const teamAccessApi = {
  recover: (body: TeamRecoveryInput) => teamAccessRequest<TeamRecoveryResult>("account/recover", { method: "POST", body }),
  reset: (token: string, newPassword: string) => teamAccessRequest<{ reset: true }>("account/reset", { method: "POST", body: { token, newPassword } }),
  status: (signal?: AbortSignal) => teamAccessRequest<TeamStatus>("status", { signal }),
  previewSetup: (proof: string, signal: AbortSignal) => teamAccessRequest<TeamSetupPreview>("setup/preview", { method: "POST", body: { proof }, signal }),
  setup: (body: TeamSetupInput) => teamAccessRequest<TeamSetupResult>("setup", { method: "POST", body }),
  register: (body: TeamRegisterInput) => teamAccessRequest<TeamRegistrationResult>("register", { method: "POST", body }),
  signIn: (body: TeamSignInInput) => teamAccessRequest<TeamSignInResult>("sign-in", { method: "POST", body }),
  preview: (token: string, signal?: AbortSignal) => teamAccessRequest<{ invitation: TeamInvitationPreview }>("invitations/preview", { method: "POST", body: { token }, signal }),
};

/** These are denial-only expectations, never authentication. A concurrent cookie switch must fail closed. */
export function scopedTeamAccess(principal: Pick<TeamPrincipal, "serviceId" | "accountId">, scope?: HostedPageScope) {
  const headers = { "X-Minu-Team-Account": principal.accountId, "X-Minu-Team-Service": principal.serviceId };
  const id = encodeURIComponent;
  const request = async <T>(path: string, options: Parameters<typeof teamAccessRequest>[1] = {}, root = "/team/api") => {
    const ensureActive = () => {
      if (scope && (!scope.active || scope.signal?.aborted || scope.session.principal.accountId !== headers["X-Minu-Team-Account"]
        || scope.session.principal.serviceId !== headers["X-Minu-Team-Service"])) throw new TeamAccessError(401, "Account changed.");
    };
    ensureActive();
    const signal = scope?.signal && options.signal ? AbortSignal.any([scope.signal, options.signal]) : scope?.signal ?? options.signal;
    const result = await teamAccessRequest<T>(path, { ...options, signal }, (scope?.origin ?? "") + root);
    ensureActive();
    return result;
  };
  return {
    devices: (signal?: AbortSignal) => request<OwnedDevices>("execution-hosts", { signal, headers }, "/api/crew"),
    workspaceAssignments: (workspaceId: string, signal?: AbortSignal) => request<WorkspaceAssignments>(`workspaces/${id(workspaceId)}/execution-hosts`, { signal, headers }, "/api/crew"),
    manageDevice: (body: HostManagementInput) => request<HostManagementResult>("execution-hosts", { method: "POST", body, headers }, "/api/crew"),
    workspaceAgents: (workspaceId: string, signal?: AbortSignal) => request<WorkspaceAgentCatalog>(`workspaces/${id(workspaceId)}/workspace-agents`, { signal, headers }, "/api/crew"),
    serverHarnesses: (workspaceId: string, signal: AbortSignal) => request<{ harnesses: ServerHarnessStatus[] }>(`workspaces/${id(workspaceId)}/workspace-agents/harnesses`, { signal, headers }, "/api/crew"),
    createServerAgent: (workspaceId: string, body: CreateServerAgentInput) => request<{ created: true }>(`workspaces/${id(workspaceId)}/workspace-agents`, { method: "POST", body, headers }, "/api/crew"),
    changeWorkspaceAgent: (workspaceId: string, configId: string, body: WorkspaceAgentAvailabilityInput) => request<{ changed: true }>(`workspaces/${id(workspaceId)}/workspace-agents/${id(configId)}/availability`, { method:"POST", body, headers }, "/api/crew"),
    account: (signal?: AbortSignal) => request<{ account: TeamAccount }>("account", { signal, headers }),
    saveProfile: (displayName: string) => request<{ account: TeamAccount }>("account/profile", { method: "POST", body: { displayName }, headers }),
    generateRecoveryCode: (currentPassword: string) => request<TeamRecoveryResult>("account/recovery-code", { method: "POST", body: { currentPassword }, headers }),
    changePassword: (currentPassword: string, newPassword: string) => request<{ signedOut: true }>("account/password", { method: "POST", body: { currentPassword, newPassword }, headers }),
    signOutOthers: () => request<{ revoked: true }>("account/sign-out-others", { method: "POST", body: {}, headers }),
    signOut: () => request<{ signedOut: true }>("sign-out", { method: "POST", body: {}, headers }),
    resumePreview: (token: string, signal?: AbortSignal) => request<{ invitation: TeamInvitationPreview }>("invitations/resume-preview", { method: "POST", body: { token }, signal, headers }),
    accept: (token: string) => request<TeamAcceptResult>("invitations/accept", { method: "POST", body: { token }, headers }),
    workspaces: (signal?: AbortSignal) => request<TeamWorkspaceList>("workspaces", { signal, headers }),
    members: (workspaceId: string, signal?: AbortSignal) => request<TeamMemberList>(`workspaces/${id(workspaceId)}/members`, { signal, headers }),
    invitations: (workspaceId: string, signal?: AbortSignal) => request<TeamInvitationList>(`workspaces/${id(workspaceId)}/invitations`, { signal, headers }),
    createInvitation: (workspaceId: string, body: TeamInvitationCreateInput) => request<TeamInvitationCreated>(`workspaces/${id(workspaceId)}/invitations`, { method: "POST", body, headers }),
    revokeInvitation: (workspaceId: string, invitationId: string) => request<{ revoked: true }>(`workspaces/${id(workspaceId)}/invitations/${id(invitationId)}/revoke`, { method: "POST", body: {}, headers }),
    changeRole: (workspaceId: string, identityId: string, body: TeamRoleChangeInput) => request<{ changed: true }>(`workspaces/${id(workspaceId)}/members/${id(identityId)}/role`, { method: "POST", body, headers }),
    transferOwnership: (workspaceId: string, identityId: string, body: TeamOwnerTransferInput) => request<{ changed: true }>(`workspaces/${id(workspaceId)}/members/${id(identityId)}/transfer-ownership`, { method: "POST", body, headers }),
    removeMember: (workspaceId: string, identityId: string) => request<{ removed: true }>(`workspaces/${id(workspaceId)}/members/${id(identityId)}/remove`, { method: "POST", body: {}, headers }),
  };
}
export type ScopedTeamAccess = ReturnType<typeof scopedTeamAccess>;


/** A link creation with a lost acknowledgement retries one frozen intent, never a new grant. */
export class TeamInvitationCreation {
  private intent?: Readonly<TeamInvitationCreateInput>;
  constructor(private readonly workspaceId: string, private readonly client: Pick<ScopedTeamAccess, "createInvitation">,
    private readonly origin: string, private readonly requestId = () => crypto.randomUUID()) {}
  get pending(): Readonly<TeamInvitationCreateInput> | undefined { return this.intent; }

  async create(role: "admin" | "member"): Promise<TeamInvitationCreated> {
    const intent = this.intent ??= Object.freeze({ requestId: this.requestId(), role, expiresInHours: 24 });
    try {
      const result = await this.client.createInvitation(this.workspaceId, intent);
      if (!isSameTeamInvitation(result.invitationUrl, this.origin)) throw new TeamAccessError(503, "Unable to confirm the invitation link.");
      this.intent = undefined;
      return result;
    } catch (error) {
      if (error instanceof TeamAccessError && error.status >= 400 && error.status < 500 && error.status !== 408) this.intent = undefined;
      throw error;
    }
  }
}


/** Public expiry remains strict; only the already-claimed account may recover a pending join. */
export async function loadTeamInvitation(token: string, session: TeamSession | null, signal?: AbortSignal): Promise<{ invitation: TeamInvitationPreview }> {
  try { return await teamAccessApi.preview(token, signal); }
  catch (error) {
    if (error instanceof TeamAccessError && error.status === 410 && session) return scopedTeamAccess(session.principal).resumePreview(token, signal);
    throw error;
  }
}

/** A lost acknowledgement retains one frozen revision/intent until authoritative read. */
export class WorkspaceAgentAvailabilityChange {
  private intent?: Readonly<{ configId: string; input: Readonly<WorkspaceAgentAvailabilityInput> }>;
  constructor(private readonly workspaceId: string, private readonly client: Pick<ScopedTeamAccess,"changeWorkspaceAgent">) {}
  get pending() { return this.intent; }
  async change(agent: WorkspaceAgentAvailability, enabled: boolean) {
    if (this.intent) throw new TeamAccessError(409,"Check the pending availability change first.");
    this.intent = Object.freeze({ configId:agent.configId,input:Object.freeze({expectedRevision:agent.revision,enabled}) });
    return this.retry();
  }
  async retry() {
    if (!this.intent) throw new TeamAccessError(409,"No pending availability change.");
    await this.client.changeWorkspaceAgent(this.workspaceId,this.intent.configId,this.intent.input);
  }
  reconcile(catalog: WorkspaceAgentCatalog): "confirmed" | "unchanged" | "changed" | undefined {
    if (!this.intent) return undefined;
    const {configId,input} = this.intent, current = catalog.agents.find(agent=>agent.configId===configId);
    if (current && current.revision===input.expectedRevision && (!input.enabled || current.available)) return "unchanged";
    const confirmed = current && current.revision===input.expectedRevision+1 && current.enabled===input.enabled;
    this.intent = undefined;
    return confirmed ? "confirmed" : "changed";
  }
}
