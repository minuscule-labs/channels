import { Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, Bot, CalendarClock, Clock, KeyRound, Library, MessagesSquare, Settings, Users } from "lucide-react";
import { useState } from "react";
import { DrawerCloseButton } from "./ui/drawer";
import { ErrorNotice } from "./ui/error-notice";
import { hostedPage } from "../lib/hosted-scope";
import { SidebarHeader, type DesktopSidebar } from "./sidebar-header";

export const workspaceSettingsSections = [
  { label: "General", icon: Settings, to: "/app/workspaces/$workspaceId/settings", suffix: "" },
  { label: "Agents", icon: Bot, to: "/app/workspaces/$workspaceId/agents", suffix: "/agents" },
  { label: "People & permissions", icon: Users, to: "/app/workspaces/$workspaceId/settings/people", suffix: "/people", hidden: true },
  { label: "Conversation presets", icon: MessagesSquare, to: "/app/workspaces/$workspaceId/settings/presets", suffix: "/presets" },
  { label: "Routines", icon: CalendarClock, to: "/app/workspaces/$workspaceId/settings/routines", suffix: "/routines", localOnly: true },
  { label: "Defaults & timeouts", icon: Clock, to: "/app/workspaces/$workspaceId/settings/defaults", suffix: "/defaults" },
  { label: "Instructions", icon: BookOpen, to: "/app/workspaces/$workspaceId/settings/instructions", suffix: "/instructions" },
  { label: "Skills", icon: Library, to: "/app/workspaces/$workspaceId/settings/skills", suffix: "/skills" },
  { label: "Integrations", icon: KeyRound, to: "/app/workspaces/$workspaceId/settings/integrations", suffix: "/integrations" },
] as const;

export function WorkspaceSettingsSidebar({ desktop, workspaceId, pathname, onBack, mobile = false, onNavigate }: {
  desktop?: DesktopSidebar;
  workspaceId: string;
  pathname: string;
  onBack(): Promise<void>;
  mobile?: boolean;
  onNavigate?(): void;
}) {
  const [returning, setReturning] = useState(false);
  const collapsed = desktop?.collapsed;
  const [error, setError] = useState<string>();
  const path = pathname.replace(/\/$/, "");
  const back = async () => {
    setReturning(true);
    setError(undefined);
    try { await onBack(); onNavigate?.(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not return to workspace"); }
    finally { setReturning(false); }
  };
  const backButton = <button type="button" title="Back to workspace" disabled={returning} onClick={() => void back()}
    className={collapsed ? "header-icon-button mx-auto mt-1" : "flex min-h-9 items-center gap-2 rounded-md px-1 text-sm hover:bg-[var(--hover)] disabled:opacity-50"}>
    <ArrowLeft className="h-4 w-4" aria-hidden="true" /><span className={collapsed ? "sr-only" : undefined}>Back to workspace</span>
  </button>;
  return <aside className={`flex h-full min-h-0 flex-col border-r border-[var(--border)] bg-[var(--panel-muted)] ${collapsed ? "w-12" : "w-full md:w-72"}`}>
    <SidebarHeader desktop={desktop} workspaceName="Workspace" onClose={onNavigate}
      closeButton={mobile ? <DrawerCloseButton label="Close navigation" /> : null}>{backButton}</SidebarHeader>
    {collapsed ? backButton : null}
    {error ? <ErrorNotice className={collapsed ? "fixed left-12 top-12 z-50 max-w-xs bg-[var(--panel)] p-3 shadow-lg" : "border-b border-[var(--border)] px-3 py-2"} onDismiss={() => setError(undefined)}>{error}</ErrorNotice> : null}
    <nav aria-label="Workspace settings" className={`minu-scroll min-h-0 flex-1 space-y-1 overflow-y-auto ${collapsed ? "p-1.5" : "p-3"}`}>
      {workspaceSettingsSections.filter(entry => !("hidden" in entry && entry.hidden) && !("localOnly" in entry && hostedPage())).map(({ label, icon: Icon, to, suffix }) => {
        const target = to.replace("$workspaceId", encodeURIComponent(workspaceId));
        const active = path === target || (suffix !== "" && path.startsWith(`${target}/`));
        return <Link key={to} to={to} params={{ workspaceId }} activeOptions={{ exact: true }} aria-current={active ? "page" : undefined} onClick={onNavigate}
          title={label} className={`flex min-h-10 items-center gap-2 rounded-md ${collapsed ? "justify-center" : "px-3"} py-2 text-sm ${active ? "bg-[var(--selected)] font-semibold text-[var(--text)]" : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"}`}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className={collapsed ? "sr-only" : undefined}>{label}</span>
        </Link>;
      })}
    </nav>
  </aside>;
}
