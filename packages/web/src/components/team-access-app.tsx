import { destinationHash, type HostedDestination } from "../lib/hosted-navigation";
import { RecoverAccount, SaveRecoveryCode } from "./team-recovery";
import { AccountForm, OwnerSetup, SetupLinkHelp, type AccountSubmission } from "./team-account-form";
import { AccountSettings, ResetAccount } from "./team-account-settings";
import { WorkspaceAgentAccess } from "./shared-agent-access";
import { ServerAgentForm } from "./server-agent-form";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TeamInvitation, TeamInvitationCreated, TeamInvitationPreview, TeamMember, TeamSession, TeamStatus, TeamWorkspace } from "@minu/channels-control/team-access-contracts";
import { loadTeamInvitation, scopedTeamAccess, TeamInvitationCreation, teamAccessApi as api, TeamAccessError, type ScopedTeamAccess, type TeamAccessProof } from "../lib/team-access";

const roleLabel = { owner: "Owner", admin: "Admin", member: "Member" };
const accountKey = (session: TeamSession | null | undefined) => session ? `${session.principal.serviceId}:${session.principal.accountId}` : "";
const errorMessage = (error: unknown) => error instanceof TeamAccessError ? error.message : "Unable to connect. Please try again.";
const expires = (value: string) => new Date(value).toLocaleString();

function Card({ children }: { children: ReactNode }) {
  return <section className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--panel)] p-6 shadow-sm">{children}</section>;
}
function ErrorNotice({ children }: { children: ReactNode }) { return <p role="alert" className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/5 px-3 py-2 text-sm text-[var(--danger)]">{children}</p>; }

export function TeamAccessApp({ initialProof, initialIntent, destination }: { destination?: HostedDestination; initialProof?: TeamAccessProof; initialIntent?: "invite" | "reset" }) {
  const [proof, setProof] = useState(initialProof);
  const [intent, setIntent] = useState(initialIntent);
  const [current, setCurrent] = useState<TeamStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [recoveryCode, setRecoveryCode] = useState<string>();
  const [entering, setEntering] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>();
  const [firstAgent, setFirstAgent] = useState<"checking" | ScopedTeamAccess>();
  const generation = useRef(0), statusRequest = useRef(0), actionRequest = useRef(0);
  const scope = useRef("");
  const actionBusy = useRef(false);
  const statusAbort = useRef<AbortController | undefined>(undefined);
  const channel = useRef<BroadcastChannel | undefined>(undefined);
  const alive = useRef(true);

  const applyStatus = useCallback((next: TeamStatus | undefined) => {
    const nextScope = accountKey(next?.session);
    if (scope.current !== nextScope) { generation.current++; scope.current = nextScope; setSelectedWorkspace(undefined); setRecoveryCode(undefined); setRecovering(false); setFirstAgent(undefined); }
    setCurrent(next);
  }, []);

  const refresh = useCallback(async (clear = false) => {
    const requestId = ++statusRequest.current;
    statusAbort.current?.abort();
    const controller = new AbortController(); statusAbort.current = controller;
    if (clear) applyStatus(undefined);
    try {
      const next = await api.status(controller.signal);
      if (!alive.current || requestId !== statusRequest.current) return;
      applyStatus(next); setError("");
    } catch (reason) {
      if (!alive.current || controller.signal.aborted || requestId !== statusRequest.current) return;
      applyStatus(undefined); setError(errorMessage(reason));
    }
  }, [applyStatus]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const focus = () => { void refresh(); };
    const timer = window.setInterval(focus, 15_000);
    window.addEventListener("focus", focus);
    try {
      channel.current = new BroadcastChannel("minucrew-team-auth");
      channel.current.onmessage = () => { void refresh(true); };
    } catch { /* Focus and periodic checks also observe account changes. */ }
    return () => { alive.current = false; statusAbort.current?.abort(); clearInterval(timer); window.removeEventListener("focus", focus); channel.current?.close(); };
  }, [refresh]);

  useEffect(() => {
    if (!current?.session) return;
    const delay = Date.parse(current.session.expiresAt) - Date.now();
    const timer = window.setTimeout(() => { void refresh(true); }, Math.max(1, Math.min(delay, 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [current?.session, refresh]);

  async function action<T>(name: string, operation: () => Promise<T>, success: (result: T) => void): Promise<boolean> {
    if (actionBusy.current) return false;
    actionBusy.current = true;
    const requestId = ++actionRequest.current, startGeneration = generation.current;
    setBusy(name); setError("");
    try {
      const result = await operation();
      if (!alive.current || requestId !== actionRequest.current || startGeneration !== generation.current) return false;
      success(result); return true;
    } catch (reason) {
      if (alive.current && startGeneration === generation.current) {
        setError(errorMessage(reason));
        if (name === "authenticate" && proof?.kind === "setup" && reason instanceof TeamAccessError && reason.status === 403) setProof(undefined);
        if (name !== "authenticate" && reason instanceof TeamAccessError && reason.status === 401) void refresh(true);
      }
      return false;
    } finally { if (requestId === actionRequest.current) { actionBusy.current = false; if (alive.current) setBusy(""); } }
  }

  function enterCrew(target?: HostedDestination) {
    setEntering(true);
    window.location.replace("/" + destinationHash(target));
  }

  // Only a newly bootstrapped owner goes through this step. Existing accounts
  // and invitations have their own destinations, even in an empty workspace.
  async function finishOwnerSetup(session: TeamSession, workspaceId: string) {
    const start = generation.current;
    setFirstAgent("checking");
    try {
      const client = scopedTeamAccess(session.principal);
      const catalog = await client.workspaceAgents(workspaceId, AbortSignal.timeout(5000));
      if (!alive.current || generation.current !== start) return;
      if (catalog.role === "owner" && catalog.canCreateServerAgent && !catalog.agents.length) {
        setFirstAgent(client);
        return;
      }
    } catch { /* Optional setup must never block access to an existing workspace. */ }
    if (alive.current && generation.current === start) enterCrew({ workspaceId });
  }

  function authenticated(session: TeamSession, code?: string) {
    statusAbort.current?.abort(); statusRequest.current++;
    applyStatus({ setupRequired: false, session });
    setRecoveryCode(code);
    channel.current?.postMessage("changed");
  }

  async function signOut() {
    if (!current?.session) return;
    const client = scopedTeamAccess(current.session.principal);
    await action("sign-out", () => client.signOut(), () => {
      statusAbort.current?.abort(); statusRequest.current++;
      applyStatus({ setupRequired: false, session: null });
      channel.current?.postMessage("changed");
    });
  }

  const authenticate = async (submission: AccountSubmission) => {
    if (submission.mode === "sign-in") return action("authenticate", () => api.signIn(submission.input), result => {
      authenticated(result.session);
      if (!proof && !intent) enterCrew(destination);
    });
    if (submission.mode === "setup" && proof?.kind === "setup") return action("authenticate", () => api.setup({ ...submission.input, proof: proof.token }), result => {
      authenticated(result.session, result.recoveryCode); setProof(undefined); setIntent(undefined); setSelectedWorkspace(result.workspace.id);
      if (!result.recoveryCode) void finishOwnerSetup(result.session, result.workspace.id);
      else window.history.replaceState(null, "", "/team");
    });
    if (submission.mode === "register" && proof?.kind === "invite") return action("authenticate", () => api.register({ ...submission.input, token: proof.token }), result => authenticated(result.session, result.recoveryCode));
    return false;
  };

  const forgotPassword = () => { setError(""); setRecovering(true); };
  const unauthorized = () => { void refresh(true); };
  let content: ReactNode;
  if (entering) content = <p role="status">Opening Conversations…</p>;
  else if (!current) content = <Card><h1 className="text-xl font-semibold">MinuCrew</h1>{error ? <div className="mt-4 space-y-4"><ErrorNotice>{error}</ErrorNotice><button className="button-secondary" onClick={() => void refresh(true)}>Retry</button></div> : <p role="status" className="mt-3 text-[var(--muted)]">Checking your account…</p>}</Card>;
  else if (current.setupRequired) content = <Card>{proof?.kind === "setup"
    ? <OwnerSetup proof={proof.token} busy={Boolean(busy)} error={error && <ErrorNotice>{error}</ErrorNotice>} onSubmit={authenticate} />
    : initialProof?.kind === "setup" ? <SetupLinkHelp /> : <><h1 className="text-xl font-semibold">Set up your team</h1><p className="mt-3 text-[var(--muted)]">Open the latest private setup link from the person running MinuCrew.</p></>}</Card>;
  else if (current.session && recoveryCode) content = <Card><SaveRecoveryCode code={recoveryCode} onHide={() => setRecoveryCode(undefined)} onDone={() => {
    if (selectedWorkspace && !proof) void finishOwnerSetup(current.session!, selectedWorkspace);
    setRecoveryCode(undefined);
  }} /></Card>;
  else if (firstAgent && selectedWorkspace && current.session) content = <Card>{firstAgent === "checking"
    ? <p role="status">Checking workspace agents…</p>
    : <ServerAgentForm first workspaceId={selectedWorkspace} client={firstAgent}
        onUnauthorized={unauthorized} onCancel={() => enterCrew({ workspaceId: selectedWorkspace })}
        onCreated={() => enterCrew({ workspaceId: selectedWorkspace })} />}</Card>;
  else if (!current.session && recovering) content = <Card><RecoverAccount onBack={() => setRecovering(false)} /></Card>;
  else if (intent === "reset" || proof?.kind === "reset") content = <Card><ResetAccount token={proof?.kind === "reset" ? proof.token : undefined} accountName={current.session?.account.accountName} onReset={() => { setProof(undefined); void refresh(); channel.current?.postMessage("changed"); }} onSignOut={signOut} onComplete={() => {
    setProof(undefined); setIntent(undefined); window.history.replaceState(null, "", "/team/sign-in");
    void refresh(true);
  }} /></Card>;
  else if (proof?.kind === "invite") content = <InvitationGate token={proof.token} session={current.session} busy={Boolean(busy)} error={error} onAuthenticate={authenticate} onForgotPassword={forgotPassword} onSignOut={signOut} onUnauthorized={unauthorized} onAccept={() => current.session ? action("accept", () => scopedTeamAccess(current.session!.principal).accept(proof.token), result => {
    enterCrew({ workspaceId: result.workspace.id });
  }) : Promise.resolve(false)} />;
  else if (intent === "invite" && !proof) content = <Card><h1 className="text-xl font-semibold">Invitation unavailable</h1><p className="mt-3 text-sm text-[var(--muted)]">Reopen the complete invitation link shared with you to continue.</p><button className="button-secondary mt-4" onClick={() => { setIntent(undefined); window.history.replaceState(null, "", "/team"); }}>Go to sign in</button></Card>;
  else if (!current.session) content = <Card><AccountForm mode="sign-in" onForgotPassword={forgotPassword} busy={Boolean(busy)} error={error && <ErrorNotice>{error}</ErrorNotice>} onSubmit={authenticate} /></Card>;
  else content = <TeamDashboard key={accountKey(current.session)} session={current.session} selectedWorkspace={selectedWorkspace} onSelect={setSelectedWorkspace} onSignOut={signOut} signOutBusy={Boolean(busy)} rootError={error} onUnauthorized={unauthorized} onAccountChanged={() => { void refresh(); channel.current?.postMessage("changed"); }} />;

  return <main className="flex h-full min-h-0 flex-col overflow-auto bg-[var(--bg)]" aria-label="MinuCrew team access"><div className="m-auto flex w-full justify-center p-4 sm:p-8">{content}</div></main>;
}

function InvitationGate({ token, session, busy, error, onAuthenticate, onForgotPassword, onSignOut, onUnauthorized, onAccept }: {
  token: string; session: TeamSession | null; busy: boolean; error: string;
  onAuthenticate: Parameters<typeof AccountForm>[0]["onSubmit"]; onForgotPassword(): void; onSignOut(): Promise<void>; onUnauthorized(): void; onAccept(): Promise<boolean>;
}) {
  const [invitation, setInvitation] = useState<TeamInvitationPreview>();
  const [previewError, setPreviewError] = useState("");
  const [attempt, setAttempt] = useState(0), [register, setRegister] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    setInvitation(undefined); setPreviewError(""); setRegister(false);
    void loadTeamInvitation(token, session, controller.signal).then(result => { if (active) setInvitation(result.invitation); }).catch(reason => {
      if (active && !controller.signal.aborted) {
        setPreviewError(errorMessage(reason));
        if (session && reason instanceof TeamAccessError && reason.status === 401) onUnauthorized();
      }
    });
    return () => { active = false; controller.abort(); };
  }, [token, attempt, session?.principal.serviceId, session?.principal.accountId]);
  return <Card><h1 className="text-xl font-semibold">{previewError ? "Invitation unavailable" : invitation?.status === "accepted" ? "Invitation already accepted" : invitation?.status === "joining" ? "Finish joining" : "You’re invited"}</h1>
    {previewError ? <div className="mt-4 space-y-4"><ErrorNotice>{previewError}</ErrorNotice><button className="button-secondary" disabled={busy} onClick={() => setAttempt(value => value + 1)}>Check again</button>{session ? <div className="space-y-3 border-t border-[var(--border)] pt-4"><p className="text-sm">Signed in as <strong>@{session.account.accountName}</strong></p><button className="button-secondary" disabled={busy} onClick={() => void onSignOut()}>Use another account</button></div> : <div className="border-t border-[var(--border)] pt-4"><p className="mb-4 text-sm text-[var(--muted)]">Already started joining? Sign in to check your access.</p><AccountForm mode="sign-in" embedded busy={busy} error={error && <ErrorNotice>{error}</ErrorNotice>} onSubmit={onAuthenticate} onForgotPassword={onForgotPassword} /></div>}</div> : !invitation ? <p role="status" className="mt-3 text-[var(--muted)]">Checking invitation…</p> : <>
      <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4"><p className="font-medium">{invitation.workspace.name}</p><p className="mt-1 text-sm text-[var(--muted)]">Join as {roleLabel[invitation.role]}</p><p className="mt-1 text-xs text-[var(--muted)]">Expires {expires(invitation.expiresAt)}</p></div>
      {session ? <div className="mt-5 space-y-3"><p className="text-sm">Signed in as <strong>@{session.account.accountName}</strong></p>{error && <ErrorNotice>{error}</ErrorNotice>}<div className="flex flex-wrap gap-2"><button className="button-primary" disabled={busy} onClick={() => void onAccept()}>{busy ? "Please wait…" : invitation.status === "accepted" ? "Open team" : invitation.status === "joining" ? "Finish joining" : "Accept invitation"}</button><button className="button-secondary" disabled={busy} onClick={() => void onSignOut()}>Use another account</button></div></div> : <div className="mt-5 border-t border-[var(--border)] pt-5"><AccountForm key={register ? "register" : "sign-in"} mode={register ? "register" : "sign-in"} embedded busy={busy} error={error && <ErrorNotice>{error}</ErrorNotice>} onSubmit={onAuthenticate} onForgotPassword={onForgotPassword} />
        {invitation.status === "available" && <button className="mt-4 text-sm text-[var(--accent)] underline" disabled={busy} onClick={() => setRegister(value => !value)}>{register ? "Already have an account? Sign in" : "New here? Create account"}</button>}
        {invitation.status !== "available" && <p className="mt-4 text-sm text-[var(--muted)]">{invitation.status === "accepted" ? "Sign in with the account that accepted this invitation." : "Sign in with the account that started joining this workspace."}</p>}
      </div>}
    </>}
  </Card>;
}

function TeamDashboard({ session, selectedWorkspace, onSelect, onSignOut, signOutBusy, rootError, onUnauthorized, onAccountChanged }: {
  session: TeamSession; selectedWorkspace?: string; onSelect(id: string): void; onSignOut(): Promise<void>; signOutBusy: boolean; rootError: string; onUnauthorized(): void; onAccountChanged(): void;
}) {
  const client = useMemo(() => scopedTeamAccess(session.principal), [session.principal.serviceId, session.principal.accountId]);
  const [workspaces, setWorkspaces] = useState<TeamWorkspace[]>();
  const [error, setError] = useState(""); const [revision, setRevision] = useState(0);
  const [profileRevision, setProfileRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    void client.workspaces(controller.signal).then(result => { if (active) { setWorkspaces(result.workspaces); setError(""); } }).catch(reason => {
      if (!active || controller.signal.aborted) return;
      setWorkspaces(undefined); setError(errorMessage(reason));
      if (reason instanceof TeamAccessError && reason.status === 401) onUnauthorized();
    });
    return () => { active = false; controller.abort(); };
  }, [revision]);
  useEffect(() => {
    const reload = () => setRevision(value => value + 1);
    window.addEventListener("focus", reload);
    const timer = window.setInterval(reload, 15_000);
    return () => { window.removeEventListener("focus", reload); clearInterval(timer); };
  }, []);
  const workspace = workspaces?.find(item => item.id === selectedWorkspace) ?? workspaces?.[0];
  return <section className="w-full max-w-4xl space-y-6"><header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-medium text-[var(--accent)]">MinuCrew</p><h1 className="mt-1 text-2xl font-semibold">Your team</h1><p className="mt-2 text-sm text-[var(--muted)]">{session.account.displayName} · @{session.account.accountName}</p></div><button className="button-secondary" disabled={signOutBusy} onClick={() => void onSignOut()}>{signOutBusy ? "Signing out…" : "Sign out"}</button></header>
    {workspace && <a href={"/" + destinationHash({ workspaceId: workspace.id })} className="button-primary">Open Conversations</a>}
    <AccountSettings client={client} onUnauthorized={onUnauthorized} onChanged={() => { setProfileRevision(value => value + 1); onAccountChanged(); }} />
    {rootError && <ErrorNotice>{rootError}</ErrorNotice>}
    {error ? <div className="space-y-3"><ErrorNotice>{error}</ErrorNotice><button className="button-secondary" onClick={() => setRevision(value => value + 1)}>Retry</button></div> : !workspaces ? <p role="status">Loading workspaces…</p> : workspaces.length === 0 ? <Card><h2 className="font-semibold">No workspace access</h2><p className="mt-2 text-sm text-[var(--muted)]">Open an invitation link to join a workspace.</p></Card> : <>
      {workspaces.length > 1 && <label className="grid max-w-sm gap-1 text-sm">Workspace<select className="settings-input" value={workspace!.id} onChange={event => onSelect(event.target.value)}>{workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {workspace && <WorkspacePanel key={`${workspace.id}:${workspace.role}`} workspace={workspace} client={client} refreshRevision={profileRevision} onUnauthorized={onUnauthorized} onMembershipChanged={() => setRevision(value => value + 1)} />}
    </>}
  </section>;
}

export function WorkspacePanel({ workspace, client, refreshRevision, onUnauthorized, onMembershipChanged, includeAgents = true }: { includeAgents?: boolean; workspace: TeamWorkspace; client: ScopedTeamAccess; refreshRevision: number; onUnauthorized(): void; onMembershipChanged(): void }) {
  const [members, setMembers] = useState<TeamMember[]>();
  const [role, setRole] = useState(workspace.role);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [freshLink, setFreshLink] = useState<TeamInvitationCreated>();
  const [invitationRole, setInvitationRole] = useState<"admin" | "member">("member");
  const [confirmRemoval, setConfirmRemoval] = useState<string>();
  const [confirmTransfer, setConfirmTransfer] = useState<string>();
  const [roleUncertain, setRoleUncertain] = useState(false);
  const [copiedLink, setCopiedLink] = useState(""), [copyError, setCopyError] = useState("");
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const alive = useRef(true), mutationBusy = useRef(false);
  const canManage = role === "owner" || role === "admin";
  const creation = useMemo(() => new TeamInvitationCreation(workspace.id, client, window.location.origin), [workspace.id, client]);
  useEffect(() => {
    alive.current = true;
    const reload = () => setRevision(value => value + 1);
    window.addEventListener("focus", reload);
    const timer = window.setInterval(reload, 15_000);
    return () => { alive.current = false; window.removeEventListener("focus", reload); clearInterval(timer); };
  }, []);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    void client.members(workspace.id, controller.signal).then(async result => {
      if (!active) return;
      setMembers(result.members); setRole(result.role); setError(""); setRoleUncertain(false); setConfirmTransfer(undefined);
      if (result.role === "owner" || result.role === "admin") {
        const links = await client.invitations(workspace.id, controller.signal);
        if (active) {
          setInvitations(links.invitations);
          setFreshLink(previous => previous && links.invitations.some(invitation => invitation.id === previous.invitation.id && invitation.status === "available") ? previous : undefined);
        }
      } else { setInvitations([]); setFreshLink(undefined); }
    }).catch(reason => {
      if (!active || controller.signal.aborted) return;
      setMembers(undefined); setInvitations([]); setFreshLink(undefined); setError(errorMessage(reason));
      if (reason instanceof TeamAccessError && reason.status === 401) onUnauthorized();
      if (reason instanceof TeamAccessError && reason.status === 403) onMembershipChanged();
    });
    return () => { active = false; controller.abort(); };
  }, [workspace.id, revision, refreshRevision]);

  async function mutation<T>(name: string, operation: () => Promise<T>, success?: (result: T) => void) {
    if (mutationBusy.current) return;
    mutationBusy.current = true;
    setBusy(name); setError("");
    try { const result = await operation(); if (alive.current) { success?.(result); setRevision(value => value + 1); } }
    catch (reason) {
      if (!alive.current) return;
      setError(errorMessage(reason));
      if (reason instanceof TeamAccessError && reason.status === 401) onUnauthorized();
      if (reason instanceof TeamAccessError && reason.status === 403) { setFreshLink(undefined); setInvitations([]); onMembershipChanged(); }
    } finally { mutationBusy.current = false; if (alive.current) setBusy(""); }
  }
  async function changeRole(member: TeamMember, transfer: boolean) {
    if (member.role === "owner" || mutationBusy.current || roleUncertain) return;
    setRoleUncertain(true);
    const expected = { expectedRole: member.role, expectedUpdatedAt: member.updatedAt };
    await mutation("role", () => transfer ? client.transferOwnership(workspace.id, member.identityId, expected)
      : client.changeRole(workspace.id, member.identityId, { ...expected, role: member.role === "member" ? "admin" : "member" }), () => {
      setConfirmTransfer(undefined); onMembershipChanged();
    });
  }
  async function copyLink() {
    if (!freshLink) return;
    const link = freshLink.invitationUrl;
    setCopyError("");
    try { await navigator.clipboard.writeText(link); if (alive.current) setCopiedLink(link); }
    catch { if (alive.current) setCopyError("Couldn’t copy the link. Select and copy it below."); }
  }
  return <div className="space-y-6"><section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5"><div className="flex items-baseline justify-between gap-4"><h2 className="text-lg font-semibold">{workspace.name}</h2><span className="text-sm text-[var(--muted)]">{roleLabel[role]}</span></div>
    <h3 className="mt-5 font-medium">Members</h3>{error && <div className="mt-3"><ErrorNotice>{error}</ErrorNotice>{roleUncertain && <p className="mt-2 text-sm">Role change not confirmed. Refresh access before choosing another action.</p>}<button className="button-secondary mt-3" disabled={Boolean(busy)} onClick={() => setRevision(value => value + 1)}>Refresh access</button></div>}
    {!members ? !error && <p role="status" className="mt-3 text-sm text-[var(--muted)]">Loading members…</p> : <ul className="mt-3 divide-y divide-[var(--border)]">{members.map(member => <li key={member.identityId} className="py-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium">{member.displayName}{member.isCurrentAccount ? " (you)" : ""}</p>{member.accountName && <p className="mt-1 text-xs text-[var(--muted)]">@{member.accountName}</p>}<p className="mt-1 text-xs text-[var(--muted)]">{roleLabel[member.role]}{member.status === "disabled" ? " · Removed" : ""}</p></div>{canManage && member.status === "active" && (member.role === "member" || role === "owner" && member.role === "admin") && <button className="button-secondary" disabled={Boolean(busy)} onClick={() => setConfirmRemoval(member.identityId)}>Remove {member.displayName}</button>}</div>
      {role === "owner" && member.status === "active" && member.role !== "owner" && !member.isCurrentAccount && member.accountName && <div className="mt-2 flex flex-wrap gap-2">
        <button className="button-secondary" disabled={Boolean(busy) || roleUncertain} onClick={() => void changeRole(member, false)}>{member.role === "member" ? "Make admin" : "Make member"} {member.displayName}</button>
        <button className="button-secondary" disabled={Boolean(busy) || roleUncertain} onClick={() => setConfirmTransfer(member.identityId)}>Transfer ownership to {member.displayName} (@{member.accountName})</button>
      </div>}
      {confirmTransfer === member.identityId && <div className="mt-3 space-y-3 rounded-lg border border-[var(--border)] p-3"><p className="text-sm">Make {member.displayName} (@{member.accountName}) an owner of {workspace.name}? You will become an admin and lose owner-only role controls.</p><div className="flex gap-2"><button className="button-primary" disabled={Boolean(busy) || roleUncertain} onClick={() => void changeRole(member, true)}>Confirm ownership transfer</button><button className="button-secondary" disabled={Boolean(busy)} onClick={() => setConfirmTransfer(undefined)}>Cancel transfer</button></div></div>}
      {confirmRemoval === member.identityId && <div className="mt-3 space-y-3 rounded-lg border border-[var(--border)] p-3"><p className="text-sm">Remove {member.displayName} from {workspace.name}?</p><div className="flex gap-2"><button className="button-secondary text-[var(--danger)]" disabled={Boolean(busy)} onClick={() => void mutation("remove", () => client.removeMember(workspace.id, member.identityId), () => { setConfirmRemoval(undefined); onMembershipChanged(); })}>{busy === "remove" ? "Removing…" : "Remove member"}</button><button className="button-secondary" disabled={Boolean(busy)} onClick={() => setConfirmRemoval(undefined)}>Cancel</button></div></div>}
    </li>)}</ul>}
  </section>
    {canManage && members && <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5"><h2 className="text-lg font-semibold">Invitation links</h2><p className="mt-2 text-sm text-[var(--muted)]">Share a link with one teammate. Each link can be accepted once.</p><div className="mt-4 flex flex-wrap items-end gap-3"><label className="grid gap-1 text-sm">Invite as<select className="settings-input" value={invitationRole} disabled={Boolean(busy) || Boolean(creation.pending)} onChange={event => setInvitationRole(event.target.value as "admin" | "member")}><option value="member">Member</option>{role === "owner" && <option value="admin">Admin</option>}</select></label><button className="button-primary" disabled={Boolean(busy)} onClick={() => {
      if (!creation.pending) setFreshLink(undefined);
      void mutation("create", () => creation.create(invitationRole), result => { setFreshLink(result); setCopiedLink(""); setCopyError(""); });
    }}>{busy === "create" ? "Creating…" : creation.pending ? "Retry invitation link" : "Create invitation link"}</button></div>
      {creation.pending && !busy && error && <p role="status" className="mt-3 text-sm text-[var(--muted)]">Couldn’t confirm the {roleLabel[creation.pending.role].toLowerCase()} link. Retry to recover it.</p>}
      {freshLink && <div className="mt-4 space-y-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4"><label className="grid gap-1 text-sm">Invitation link<input className="settings-input" readOnly value={freshLink.invitationUrl} onFocus={event => event.target.select()} /></label><p className="text-xs text-[var(--muted)]">{roleLabel[freshLink.invitation.role]} · Expires {expires(freshLink.invitation.expiresAt)}</p><button className="button-secondary" onClick={() => void copyLink()}>Copy link</button>{copiedLink === freshLink.invitationUrl && <p role="status" className="text-sm text-[var(--success)]">Link copied</p>}{copyError && <ErrorNotice>{copyError}</ErrorNotice>}</div>}
      {invitations.length > 0 && <ul aria-label="Invitations" className="mt-4 divide-y divide-[var(--border)]">{invitations.map(invitation => <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm">{roleLabel[invitation.role]} · {invitation.status === "available" ? "Available" : invitation.status[0]!.toUpperCase() + invitation.status.slice(1)}</p><p className="mt-1 text-xs text-[var(--muted)]">Expires {expires(invitation.expiresAt)}</p></div>{invitation.status === "available" && (role === "owner" || invitation.role === "member") && <button className="button-secondary" disabled={Boolean(busy)} onClick={() => void mutation("revoke", () => client.revokeInvitation(workspace.id, invitation.id), () => { if (freshLink?.invitation.id === invitation.id) setFreshLink(undefined); })}>Revoke link</button>}</li>)}</ul>}
    </section>}
    {includeAgents && <WorkspaceAgentAccess workspaceId={workspace.id} client={client} onUnauthorized={onUnauthorized} onAccessChanged={onMembershipChanged} />}
  </div>;
}
