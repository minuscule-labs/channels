import { PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { optionalLocalStorage } from "../lib/browser-storage";
import { useSearchLauncher } from "../lib/search";

export function useDesktopSidebar(identityId?: string, workspaceId?: string) {
  const key = identityId && workspaceId ? `minu-channels:sidebar:${identityId}:${workspaceId}` : undefined;
  const saved = useMemo(() => key ? optionalLocalStorage.getItem(key) === "collapsed" : false, [key]);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const collapsed = choices[key ?? ""] ?? saved;
  return {
    collapsed,
    toggle() {
      setChoices(previous => ({ ...previous, [key ?? ""]: !collapsed }));
      if (key) optionalLocalStorage.setItem(key, collapsed ? "expanded" : "collapsed");
    },
  };
}

export type DesktopSidebar = ReturnType<typeof useDesktopSidebar>;

export function SidebarHeader({ desktop, workspaceName, onClose, closeButton, children }: {
  desktop?: DesktopSidebar;
  workspaceName: string;
  onClose?(): void;
  closeButton?: ReactNode;
  children: ReactNode;
}) {
  const search = useSearchLauncher();
  const collapsed = desktop?.collapsed;
  const label = collapsed ? "Expand sidebar" : "Minimize sidebar";
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const searchButton = search ? <button type="button" className={`header-icon-button ${collapsed ? "mx-auto mt-2" : ""}`}
      data-workspace-search={desktop ? "desktop" : "mobile"} aria-label={`Search ${workspaceName}`} title="Search messages (⌘K / Ctrl+K)"
      onClick={event => {
        const returnFocus = event.currentTarget;
        onClose?.();
        requestAnimationFrame(() => search.open({ returnFocus }));
      }}><Search aria-hidden="true" /></button> : null;
  return <>
    <div className={`pane-header flex items-center gap-1 border-b border-[var(--border)] ${desktop ? "px-1.5" : "px-3"}`}>
      {desktop ? <button type="button" className="header-icon-button" title={label} aria-label={label}
        aria-expanded={!collapsed} onClick={desktop.toggle}><Icon aria-hidden="true" /></button> : null}
      {!collapsed ? <div className="min-w-0 flex-1">{children}</div> : null}
      {!collapsed ? searchButton : null}
      {closeButton}
    </div>
    {collapsed ? searchButton : null}
  </>;
}
