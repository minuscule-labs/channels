import * as Dialog from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import type { TeamWorkspace } from "@minu/channels-control/team-access-contracts";
import type { HostedPageScope } from "../lib/hosted-scope";
import { queryKeys } from "../lib/query-keys";
import { scopedTeamAccess, TeamAccessError } from "../lib/team-access";
import { AccountSettings } from "./team-account-settings";
import { WorkspacePanel } from "./team-access-app";
import { DeviceSettings } from "./device-settings";
import { WorkspaceAgentAccess } from "./shared-agent-access";
import type { HostedSection } from "./hosted-workspace";

const sections = { members: "Members & invitations", agents: "Workspace agents", devices: "Devices", account: "Account settings" } as const;

export default function HostedSettingsDialog({ scope, workspace, section, select, close, onDisplayName }: {
  onDisplayName(displayName: string): void;
  scope: HostedPageScope; workspace: TeamWorkspace; section: HostedSection; select(section: HostedSection): void; close(): void;
}) {
  const query = useQueryClient();
  const client = useMemo(() => scopedTeamAccess(scope.session.principal, scope), [scope]);
  const [error, setError] = useState(false), [signingOut, setSigningOut] = useState(false);
  const refreshMembers = () => {
    void query.invalidateQueries({ queryKey: queryKeys.workspaceMembers(workspace.id) });
    void query.invalidateQueries({ queryKey: queryKeys.identities() });
    void query.invalidateQueries({ queryKey: queryKeys.workspaces() });
  };
  const refreshAgents = () => { void query.invalidateQueries({ queryKey: ["hosted-agent-catalog", workspace.id] }); };
  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try { await client.signOut(); }
    catch (reason) {
      if (!(reason instanceof TeamAccessError && reason.status === 401)) { setError(true); setSigningOut(false); return; }
    }
    try {
      const channel = new BroadcastChannel("minucrew-team-auth");
      channel.postMessage("changed"); channel.close();
    } catch { /* Session checks also run on focus and periodically. */ }
    scope.expire();
  };

  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[92dvh] w-[min(42rem,95vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] shadow-2xl">
        <header className="border-b border-[var(--border)] bg-[var(--panel)] px-5 pt-4">
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="truncate text-lg font-semibold">{section === "account" ? "Account settings" : "Workspace settings"}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Close settings"><X size={17} /></Dialog.Close>
          </div>
          <Dialog.Description className="truncate text-sm text-[var(--muted)]">{workspace.name} · @{scope.session.account.accountName}</Dialog.Description>
          <nav className="mt-3 flex flex-wrap gap-x-4" aria-label="Settings">
            {(Object.keys(sections) as HostedSection[]).map(key => <button key={key} aria-current={key === section ? "page" : undefined}
              className="border-b-2 border-transparent py-2 text-sm text-[var(--muted)] hover:text-[var(--text)] aria-[current=page]:border-[var(--accent)] aria-[current=page]:text-[var(--text)]"
              onClick={() => select(key)}>{sections[key]}</button>)}
          </nav>
        </header>
        <div key={workspace.id + "/" + section} className="minu-scroll min-h-0 space-y-4 overflow-auto p-4 sm:p-5 [&_.button-primary]:text-[var(--panel)]!">
          {section === "account" ? <>
            <AccountSettings expanded client={client} onUnauthorized={scope.expire} onChanged={refreshMembers} onDisplayName={onDisplayName} />
            {error && <p role="alert">Sign-out could not be confirmed. Try again.</p>}
            <button className="button-secondary" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? "Signing out…" : "Sign out"}</button>
          </> : section === "members"
            ? <WorkspacePanel workspace={workspace} client={client} refreshRevision={0} onUnauthorized={scope.expire} onMembershipChanged={refreshMembers} includeAgents={false} />
            : section === "devices" ? <DeviceSettings workspace={workspace} client={client} onUnauthorized={scope.expire} onChanged={refreshAgents} />
            : <WorkspaceAgentAccess workspaceId={workspace.id} client={client} onUnauthorized={scope.expire} onAccessChanged={refreshMembers} onAvailabilityChanged={refreshAgents} />}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
