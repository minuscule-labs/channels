import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bot, MessageSquarePlus, Users } from "lucide-react";
import type { Workspace } from "@minu/channels-core/types";
import type { HostedPageScope } from "../lib/hosted-scope";
import { scopedTeamAccess, TeamAccessError } from "../lib/team-access";

export type HostedSection = "account" | "members" | "agents" | "devices";
export const HostedSettingsContext = createContext<(section: HostedSection) => void>(() => {});

export function HostedWelcome({ scope, workspace, canManage, refresh }: {
  scope: HostedPageScope; workspace: Workspace; canManage: boolean; refresh(): void;
}) {
  const open = useContext(HostedSettingsContext);
  const catalog = useQuery({
    queryKey: ["hosted-agent-catalog", workspace.id],
    queryFn: async ({ signal }) => {
      try { return await scopedTeamAccess(scope.session.principal, scope).workspaceAgents(workspace.id, signal); }
      catch (error) {
        if (error instanceof TeamAccessError && error.status === 404) return null;
        if (error instanceof TeamAccessError && error.status === 401) scope.expire();
        throw error;
      }
    },
    retry: false, refetchInterval: 30_000,
  });
  const agents = catalog.data?.agents ?? [];
  const enabled = agents.filter(agent => agent.state === "enabled" && agent.device !== "unavailable");
  const first = enabled[0];
  return <main className="minu-scroll min-h-0 flex-1 overflow-y-auto p-5 sm:p-10">
    <div className="mx-auto max-w-xl space-y-6 pt-4 sm:pt-[8vh]">
      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Conversations</div>
        <h1 className="break-words text-2xl font-semibold tracking-tight">Welcome to {workspace.name}</h1>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{canManage
          ? "Start with a conversation for a project or task. Choose who should take part, then send your first message."
          : "There are no conversations here yet. An owner or admin can create the first one and add you."}</p>
      </div>
      <div className="flex flex-wrap gap-3">
        {canManage ? <>
          <Link className="button-primary h-10 text-sm! text-[var(--panel)]!" to="/app/workspaces/$workspaceId/conversations/new" params={{ workspaceId: workspace.id }}>
            <MessageSquarePlus size={16} aria-hidden="true" />Create first conversation
          </Link>
          <button className="button-secondary h-10 text-sm!" onClick={() => open("members")}><Users size={16} aria-hidden="true" />Invite teammates</button>
        </> : <>
          <button className="button-secondary" onClick={refresh}>Refresh conversations</button>
          <button className="button-secondary" onClick={() => open("members")}>View members</button>
        </>}
      </div>
      <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
        <div className="flex items-center gap-2"><Bot size={19} className="text-[var(--accent)]" aria-hidden="true" />
          <h2 className="text-base font-semibold">{first ? "Work with an agent" : "Workspace agents"}</h2>
        </div>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
          {catalog.isPending ? "Checking which agents are available…" : catalog.isError ? "Couldn’t check agent availability."
            : first ? <>{canManage ? "Select " : "Ask an admin to include "}<strong className="text-[var(--text)]">{first.label}</strong>{enabled.length > 1 ? " or another enabled agent" : ""}{canManage ? " when creating a conversation." : " in your conversation."} In Participants, choose <strong>Start agent</strong>, then type <strong>@</strong> to mention it.</>
            : agents.some(agent => agent.device === "unavailable" && agent.enabled) ? <>Open <button className="font-medium text-[var(--accent)]" onClick={() => open("devices")}>Devices</button> to pair a computer and request an agent.</>
            : agents.some(agent => agent.state === "disabled") ? (canManage ? "Enable an agent before using it in a conversation." : "Ask a workspace admin to enable an agent.")
            : agents.length ? "The configured agents are unavailable. Ask the server operator to check them."
            : catalog.data?.canCreateServerAgent ? "Add a server agent whenever you’re ready. You can start a conversation without one."
            : "An operator can configure agents on the server. You can work with teammates in the meantime."}
        </p>
        {catalog.isError ? <button className="button-secondary mt-3" onClick={() => void catalog.refetch()}>Retry</button>
          : (agents.length > 0 || catalog.data?.canCreateServerAgent) && <button className="mt-3 text-sm font-medium text-[var(--accent)] hover:underline" onClick={() => open("agents")}>{canManage ? "Manage workspace agents" : "View workspace agents"}</button>}
      </section>
    </div>
  </main>;
}
