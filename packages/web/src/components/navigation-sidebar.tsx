import {hostedPage} from "../lib/hosted-scope";
import { DeleteConversationDialog } from "./delete-conversation-dialog";
import type { ConversationFolder, ConversationLifecycleState, ConversationMetadata, Workspace } from "@minu/channels-core/types";
import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Popover from "@radix-ui/react-popover";
import { lazy, Suspense, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Archive, Bell, Bot, CalendarClock, ChevronDown, ChevronRight, CircleCheck, Clock3, EllipsisVertical, Folder as FolderIcon, FolderInput, Hash, LoaderCircle, MessageSquare, Pencil, RefreshCw, RotateCcw, Settings, SquareArrowOutUpRight, SquarePen, Trash2, X } from "lucide-react";
import { folderCollapseKey, folderUnread, groupConversationFolders, readFolderCollapsed, type ConversationFolderGroup } from "../lib/conversation-folders";
import { ConversationFolderDialog, MoveConversationFolderDialog } from "./conversation-folder-dialog";
import type { NotificationSound } from "../lib/conversation-notifications";
import { CreateConversationDialog, EditConversationParticipantsDialog } from "./conversation-administration-dialog";
import { WorkspaceSettingsDialog } from "./workspace-settings-dialog";
import { navigationUnreadLabel, type NavigationUnread } from "../lib/conversation-discovery";
import { SidebarHeader, type DesktopSidebar } from "./sidebar-header";
import { ConversationLayoutsContext } from "./use-conversation-layouts";
import { conversationDestination } from "../lib/conversation-layouts";
import { optionalLocalStorage } from "../lib/browser-storage";
import { isRoutineTarget } from "../lib/routine-targets";

const ConversationRoutineEditor = lazy(() => import("./routine-editor").then(module => ({ default: module.ConversationRoutineEditor })));

function snoozeAt(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function upcomingEvening(): { label: string; snoozedUntil: string } {
  const date = new Date();
  date.setHours(18, 0, 0, 0);
  if (date.getTime() > Date.now()) return { label: "This evening", snoozedUntil: date.toISOString() };
  date.setDate(date.getDate() + 1);
  return { label: "Tomorrow evening", snoozedUntil: date.toISOString() };
}

function tomorrowMorning(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.toISOString();
}

function nextMondayMorning(): string {
  const date = new Date();
  const daysUntilMonday = (8 - date.getDay()) % 7 || 7;
  date.setDate(date.getDate() + daysUntilMonday);
  date.setHours(9, 0, 0, 0);
  return date.toISOString();
}

function datetimeLocalValue(value: string): string {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export interface WorkspaceNavigationItem {
  workspace: Workspace;
  conversations: ConversationMetadata[];
  folders?: ConversationFolder[];
  loading: boolean;
  lifecycle?: ReadonlyMap<string, ConversationLifecycleState>;
  unread?: ReadonlyMap<string, NavigationUnread>;
  workingConversations?: ReadonlySet<string>;
  routineConversations?: ReadonlySet<string>;
}

const conversationAction = "flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left hover:bg-[var(--hover)] [&>svg]:size-3.5 [&>svg]:shrink-0";

function ConversationNavigationLink({
  conversation,
  workspaceId,
  activeConversationId,
  unread,
  working = false,
  hasRoutine = false,
  lifecycleState,
  onLifecycleChange,
  pendingLifecycle,
  selectConversation,
  onMove,
  onCreateRoutine,
}: {
  conversation: ConversationMetadata;
  workspaceId: string;
  activeConversationId?: string;
  unread?: ReadonlyMap<string, NavigationUnread>;
  working?: boolean;
  hasRoutine?: boolean;
  lifecycleState: ConversationLifecycleState;
  onLifecycleChange?(
    conversationId: string,
    input: { state: ConversationLifecycleState; snoozedUntil?: string },
  ): void;
  pendingLifecycle?: boolean;
  selectConversation(conversation: ConversationMetadata, additional: boolean): void;
  onMove?(conversation: ConversationMetadata): void;
  onCreateRoutine?(trigger: HTMLButtonElement | null): void;
}) {
  const active = conversation.id === activeConversationId;
  const unreadState = unread?.get(conversation.id);
  const activityDescriptionId = useId();
  const activityDescription = [hasRoutine && "Routine attached", working && "Agents working in this conversation or its threads"].filter(Boolean).join(". ");
  const [customSnoozeUntil, setCustomSnoozeUntil] = useState(() => datetimeLocalValue(snoozeAt(60)));
  const [menuOpen, setMenuOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const evening = upcomingEvening();
  const snoozePresets: ReadonlyArray<readonly [string, string]> = [
    ["In 1 hour", snoozeAt(60)],
    ["In 3 hours", snoozeAt(180)],
    [evening.label, evening.snoozedUntil],
    ["Tomorrow", tomorrowMorning()],
    ["Next week", nextMondayMorning()],
  ];
  return (
    <li className="sidebar-row relative">
      {/* The current sidebar layout can differ from the focused tab's URL. */}
      <a
        href={conversationBrowserPath(workspaceId, conversation.id)}
        onClick={event => {
          if (event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          selectConversation(conversation, event.metaKey || event.ctrlKey);
        }}
        className={`flex min-h-9 items-center gap-2 rounded-md py-1 pl-2.5 text-[13px] font-normal transition-colors ${onLifecycleChange ? "pr-10" : "pr-2.5"} ${
          active
            ? "bg-[var(--selected)] text-[var(--text)]"
            : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
        }`}
        aria-current={active ? "page" : undefined}
        aria-describedby={activityDescription ? activityDescriptionId : undefined}
      >
        <Hash className="h-3.5 w-3.5 shrink-0" />
        <span title={conversation.name} className={`min-w-0 flex-1 truncate ${unreadState?.count ? "font-medium text-[var(--text)]" : ""}`}>{conversation.name}</span>
        {hasRoutine && <span className="inline-flex shrink-0 text-[var(--muted)]" aria-hidden="true" title="Routine attached">
          <CalendarClock className="size-3.5" />
        </span>}
        {working ? <span data-working-indicator className="inline-flex shrink-0 text-[var(--muted)]" aria-hidden="true" title="Agents working in this conversation or its threads">
          <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
        </span> : null}
        {unreadState?.count ? (
          <span
            className="sidebar-count" data-highlight={!!unreadState.mentionCount || undefined}
            aria-label={navigationUnreadLabel(unreadState)}
            title={navigationUnreadLabel(unreadState)}
          >
            {unreadState.count}
          </span>
        ) : null}
      </a>
      {activityDescription && <span id={activityDescriptionId} className="sr-only">{activityDescription}</span>}
      {onLifecycleChange ? (
        <Popover.Root open={menuOpen} onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open) setSnoozeOpen(false);
        }}>
          <Popover.Trigger asChild>
            <button
              className="sidebar-actions header-icon-button absolute inset-y-0 right-1 my-auto"
              title="Conversation actions"
              type="button"
              aria-label={`Conversation actions for ${conversation.name}`}
              data-conversation-actions={conversation.id}
              ref={actionsRef}
            >
              <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="right" align="start" sideOffset={4} collisionPadding={12} className="z-[60] w-48 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-1 text-[13px] leading-5 shadow-lg outline-none">
              {activeConversationId && !active ? <button type="button" className={conversationAction}
                onClick={() => { setMenuOpen(false); selectConversation(conversation, true); }}><SquareArrowOutUpRight aria-hidden="true" /> Open in new tab</button> : null}
              {lifecycleState === "active" ? <>
                <Popover.Root open={snoozeOpen} onOpenChange={setSnoozeOpen}>
                  <Popover.Trigger asChild>
                    <button className={conversationAction} type="button"><Clock3 aria-hidden="true" /> Snooze <ChevronRight className="ml-auto text-[var(--muted)]" aria-hidden="true" /></button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content side="right" align="start" sideOffset={4} collisionPadding={12} className="z-[61] w-56 rounded-md border border-[var(--border)] bg-[var(--panel)] p-1 text-[13px] leading-5 shadow-lg outline-none">
                      {snoozePresets.map(([label, snoozedUntil]) => (
                        <button key={label as string} className={conversationAction} type="button" disabled={pendingLifecycle} onClick={() => onLifecycleChange(conversation.id, { state: "snoozed", snoozedUntil: snoozedUntil as string })}>{label as string}</button>
                      ))}
                      <form className="mt-1 border-t border-[var(--border)] px-2 pt-2" onSubmit={(event) => {
                        event.preventDefault();
                        onLifecycleChange(conversation.id, { state: "snoozed", snoozedUntil: new Date(customSnoozeUntil).toISOString() });
                      }}>
                        <label className="block text-[10px] text-[var(--muted)]" htmlFor={`snooze-${conversation.id}`}>Custom…</label>
                        <input id={`snooze-${conversation.id}`} aria-label={`Snooze ${conversation.name} until`} className="mt-1 w-full rounded border border-[var(--border)] bg-transparent px-1 py-1 text-[11px]" type="datetime-local" min={datetimeLocalValue(new Date().toISOString())} value={customSnoozeUntil} onChange={(event) => setCustomSnoozeUntil(event.target.value)} required />
                        <button className="my-1 w-full rounded px-1 py-1 text-left text-xs hover:bg-[var(--hover)]" type="submit" disabled={pendingLifecycle}>Snooze until this time</button>
                      </form>
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
                <button className={conversationAction} type="button" disabled={pendingLifecycle} onClick={() => onLifecycleChange(conversation.id, { state: "settled" })}><CircleCheck aria-hidden="true" /> Settled</button>
              </> : (
                <button className={conversationAction} type="button" disabled={pendingLifecycle} onClick={() => onLifecycleChange(conversation.id, { state: "active" })}><RotateCcw aria-hidden="true" /> Reopen Conversation</button>
              )}
              {lifecycleState !== "settled" ? (
                <div className="mt-1 border-t border-[var(--border)] pt-1">
                  {onCreateRoutine && <button type="button" className={conversationAction}
                    disabled={pendingLifecycle} onClick={() => { setMenuOpen(false); onCreateRoutine(actionsRef.current); }}>
                    <CalendarClock aria-hidden="true" /> Create routine…
                  </button>}
                  {onMove ? <button className={conversationAction} type="button" disabled={pendingLifecycle} onClick={() => { setMenuOpen(false); onMove(conversation); }}><FolderInput aria-hidden="true" /> Move</button> : null}
                  <button
                    className={conversationAction}
                    type="button"
                    disabled={pendingLifecycle}
                    onClick={() => {
                      setMenuOpen(false);
                      setSettingsOpen(true);
                    }}
                  >
                    <Settings aria-hidden="true" /> Settings
                  </button>
                </div>
              ) : null}
              {!hostedPage() ? <div className="mt-1 border-t border-[var(--border)] pt-1 text-[var(--danger)]"><button type="button" className={conversationAction} disabled={pendingLifecycle} onClick={() => { setMenuOpen(false); setDeleteOpen(true); }}><Trash2 aria-hidden="true" /> Delete</button></div> : null}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
      {deleteOpen ? <DeleteConversationDialog conversation={conversation} onClose={() => setDeleteOpen(false)} onCloseAutoFocus={event => { event.preventDefault(); actionsRef.current?.focus(); }} /> : null}
      {onLifecycleChange && lifecycleState !== "settled" ? (
        <EditConversationParticipantsDialog
          conversation={conversation}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          trigger={null}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            actionsRef.current?.focus();
          }}
        />
      ) : null}
    </li>
  );
}

function FolderConversationGroup({ group, workspace, identityId, actorIdentityId, activeConversationId, unread, collapsedFolders, onFolderCollapseChange, onNavigate, children }: {
  group: ConversationFolderGroup;
  workspace: Workspace;
  identityId?: string;
  actorIdentityId?: string;
  activeConversationId?: string;
  unread?: ReadonlyMap<string, NavigationUnread>;
  collapsedFolders: Readonly<Record<string, boolean>>;
  onFolderCollapseChange(key: string, collapsed: boolean): void;
  onNavigate?(): void;
  children: ReactNode;
}) {
  const key = identityId ? folderCollapseKey(identityId, workspace.id, group.folder?.id) : undefined;
  const collapsed = key ? collapsedFolders[key] ?? readFolderCollapsed(optionalLocalStorage, key) : false;
  const selected = group.conversations.some(conversation => conversation.id === activeConversationId);
  const listId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = (event: Event) => { event.preventDefault(); actionsRef.current?.focus(); };
  useEffect(() => {
    if (key && selected) onFolderCollapseChange(key, false);
  }, [key, selected, activeConversationId, onFolderCollapseChange]);
  const name = group.folder?.name ?? "Unfiled";
  const aggregate = folderUnread(group.conversations, unread);
  return (
    <section aria-label={group.folder ? `Folder ${name}` : "Unfiled Conversations"} className="mt-0.5">
      <div className="sidebar-row relative flex items-center gap-0.5 rounded-md hover:bg-[var(--hover)]">
        <button type="button" className={`flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pl-2 text-[13px] font-medium text-[var(--text)] ${actorIdentityId ? "pr-10" : "pr-2.5"}`} aria-label={group.folder ? `Toggle folder ${name}` : "Toggle Unfiled"} aria-expanded={!collapsed} aria-controls={listId} disabled={!key} onClick={() => { if (key) onFolderCollapseChange(key, !collapsed); }}>
          <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-[var(--muted)] transition-transform ${collapsed ? "" : "rotate-90"}`} aria-hidden="true" />
          <span title={name} className="min-w-0 flex-1 truncate text-left">{name}</span>
          {collapsed && aggregate.count > 0 ? <span className="sidebar-count" data-highlight={!!aggregate.mentionCount || undefined} aria-label={`${aggregate.count} unread messages, ${aggregate.mentionCount} direct mentions`}>{aggregate.count}</span> : null}
        </button>
        {actorIdentityId ? <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <Popover.Trigger asChild>
            <button ref={actionsRef} className="sidebar-actions header-icon-button absolute inset-y-0 right-1 my-auto" type="button" aria-label={`Folder actions for ${name}`} title="Folder actions"><EllipsisVertical className="h-4 w-4" aria-hidden="true" /></button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="right" align="start" sideOffset={4} collisionPadding={12} className="z-[60] w-44 rounded-md border border-[var(--border)] bg-[var(--panel)] p-1 shadow-xl outline-none">
              <button className="w-full rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--hover)]" type="button" onClick={() => { setMenuOpen(false); setCreateOpen(true); }}>Create Conversation</button>
              {group.folder ? <button className="w-full rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--hover)]" type="button" onClick={() => { setMenuOpen(false); setRenameOpen(true); }}>Rename</button> : null}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root> : null}
      </div>
      <ul id={listId} className="ml-5 space-y-0.5" hidden={collapsed}>{children}</ul>
      {actorIdentityId ? <CreateConversationDialog workspace={workspace} open={createOpen} onOpenChange={setCreateOpen} initialFolderId={group.folder?.id ?? null} trigger={null} onNavigate={onNavigate} onCloseAutoFocus={restoreFocus} /> : null}
      {group.folder && actorIdentityId ? <ConversationFolderDialog workspaceId={workspace.id} actorIdentityId={actorIdentityId} folder={group.folder} open={renameOpen} onOpenChange={setRenameOpen} onCloseAutoFocus={restoreFocus} /> : null}
    </section>
  );
}

function WorkspaceHeaderActions({ workspace, activeAgents, onNavigate, sound, onSoundChange, actorIdentityId }: {
  workspace: Workspace;
  activeAgents: boolean;
  onNavigate?(): void;
  sound: NotificationSound;
  onSoundChange?(sound: NotificationSound): void;
  actorIdentityId?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [focusName, setFocusName] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const createFromMenuRef = useRef(false);

  return (
    <>
      <CreateConversationDialog workspace={workspace} open={createOpen} onOpenChange={setCreateOpen} trigger={actorIdentityId ? (
        <button ref={createTriggerRef} className="header-icon-button" type="button" aria-label={`Quick create Conversation in ${workspace.name}`} title="Create Conversation" onClick={() => { createFromMenuRef.current = false; }}>
          <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null} onNavigate={onNavigate} onCloseAutoFocus={event => { event.preventDefault(); (createFromMenuRef.current ? menuTriggerRef : createTriggerRef).current?.focus(); }} />
      <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <Popover.Trigger asChild>
          <button
            ref={menuTriggerRef}
            className="header-icon-button"
            type="button"
            aria-label={`Workspace actions for ${workspace.name}`}
            title="Workspace settings and actions"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side="bottom" align="end" sideOffset={4} collisionPadding={12} className="z-[60] w-48 rounded-md border border-[var(--border)] bg-[var(--panel)] p-1 shadow-xl outline-none">
            {actorIdentityId ? <button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--hover)]" type="button" aria-label={`Create Conversation in ${workspace.name}`} onClick={() => { createFromMenuRef.current = true; setMenuOpen(false); setCreateOpen(true); }}><MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />Create Conversation</button> : null}
            {actorIdentityId && !hostedPage() ? <button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--hover)]" type="button" onClick={() => { setMenuOpen(false); setFocusName(true); setSettingsOpen(true); }}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Rename</button> : null}
            {actorIdentityId ? <button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--hover)]" type="button" onClick={() => { setMenuOpen(false); setFolderOpen(true); }}><FolderIcon className="h-3.5 w-3.5" aria-hidden="true" />Create folder</button> : null}
            <button
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--hover)]"
              type="button"
              onClick={() => {
                setMenuOpen(false);
                if(hostedPage()){window.location.assign("/team");return;}
                setFocusName(false);
                setSettingsOpen(true);
              }}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" /> Settings
            </button>
            {hostedPage() ? <a href="/team" className="block rounded px-2 py-1.5 text-sm hover:bg-[var(--hover)]">Workspace agents & team</a> : <Popover.Close asChild>
              <Link
                to="/app/workspaces/$workspaceId/agents"
                params={{ workspaceId: workspace.id }}
                preload="intent"
                onClick={onNavigate}
                className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${activeAgents ? "bg-[var(--selected)] text-[var(--text)]" : "text-[var(--text)] hover:bg-[var(--hover)]"}`}
                aria-current={activeAgents ? "page" : undefined}
              >
                <Bot className="h-3.5 w-3.5" aria-hidden="true" /> Agents
              </Link>
            </Popover.Close>}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {actorIdentityId ? <ConversationFolderDialog workspaceId={workspace.id} actorIdentityId={actorIdentityId} open={folderOpen} onOpenChange={setFolderOpen} onCloseAutoFocus={event => { event.preventDefault(); menuTriggerRef.current?.focus(); }} /> : null}
      <WorkspaceSettingsDialog
        workspace={workspace}
        sound={sound}
        onSoundChange={onSoundChange}
        focusName={focusName}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        trigger={null}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          menuTriggerRef.current?.focus({ preventScroll: true });
        }}
      />
    </>
  );
}

export function NavigationSidebar({
  desktop,
  items,
  identityId,
  actorIdentityId,
  collapsedFolders,
  onFolderCollapseChange,
  activeConversationId,
  activeAgentsWorkspaceId,
  workspaces,
  selectedWorkspaceId,
  onSelectWorkspace,
  onNavigate,
  onClose,
  sound = "off",
  onSoundChange,
  workspaceUnread = new Map(),
  activityUnread = 0,
  unreadStatus,
  onRetryUnread,
  unreadRefreshing = false,
  onLifecycleChange,
  pendingLifecycleConversationId,
}: {
  desktop?: DesktopSidebar;
  items: WorkspaceNavigationItem[];
  identityId?: string;
  actorIdentityId?: string;
  collapsedFolders: Readonly<Record<string, boolean>>;
  onFolderCollapseChange(key: string, collapsed: boolean): void;
  activeConversationId?: string;
  activeAgentsWorkspaceId?: string;
  workspaces: Workspace[];
  selectedWorkspaceId?: string;
  onSelectWorkspace(workspaceId: string): void;
  onNavigate?(): void;
  onClose?(): void;
  sound?: NotificationSound;
  onSoundChange?(sound: NotificationSound): void;
  workspaceUnread?: ReadonlyMap<string, number>;
  activityUnread?: number;
  unreadStatus?: "loading" | "unavailable" | "stale";
  onRetryUnread?(): void;
  unreadRefreshing?: boolean;
  onLifecycleChange?(
    conversationId: string,
    input: { state: ConversationLifecycleState; snoozedUntil?: string },
  ): void;
  pendingLifecycleConversationId?: string;
}) {
  const collapsed = desktop?.collapsed;
  const navigate = useNavigate();
  const layouts = useContext(ConversationLayoutsContext);
  function selectConversation(conversation: ConversationMetadata, additional: boolean) {
    const { workspaceId, id } = conversation;
    const home = additional && activeConversationId ? activeConversationId : id;
    const target = additional || activeConversationId === id ? id : undefined;
    onNavigate?.();
    void navigate({ ...conversationDestination(workspaceId, identityId, home, layouts, target), resetScroll: false });
  }
  const unreadMessage = unreadStatus === "loading" ? "Loading unread counts…"
    : unreadStatus === "stale" ? "Unread counts may be outdated." : "Unread counts unavailable.";
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [movingConversation, setMovingConversation] = useState<ConversationMetadata>();
  const [routine, setRoutine] = useState<{ conversation: ConversationMetadata; trigger: HTMLButtonElement | null }>();
  const routineOwner = !hostedPage() ? actorIdentityId : undefined;
  const routineWorkspace = routine && items.find(item => item.workspace.id === routine.conversation.workspaceId);
  const shortcut = `relative flex min-h-9 shrink-0 items-center gap-2 rounded-md p-2 text-sm hover:bg-[var(--hover)] ${collapsed ? "justify-center" : ""}`;
  return (
    <aside className={`flex h-full min-h-0 flex-col border-r border-[var(--border)] bg-[var(--panel-muted)] ${collapsed ? "w-12" : "w-full md:w-72"}`}>
      <SidebarHeader desktop={desktop} workspaceName={workspaces.find(workspace => workspace.id === selectedWorkspaceId)?.name ?? "Workspace"} onClose={onClose}
        closeButton={onClose ? <button className="icon-button inline-flex" type="button" onClick={onClose} aria-label="Close navigation">
          <X className="h-4 w-4" />
        </button> : null}>
          <label className="sr-only" htmlFor="workspace-switcher">Selected Workspace</label>
          <select
            id="workspace-switcher"
            value={selectedWorkspaceId ?? ""}
            onChange={(event) => onSelectWorkspace(event.target.value)}
            className="w-full min-w-0 truncate rounded bg-transparent text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}{workspaceUnread.get(workspace.id) ? ` (${workspaceUnread.get(workspace.id)} unread)` : ""}
              </option>
            ))}
          </select>
      </SidebarHeader>
      <nav className={`flex min-h-0 flex-1 flex-col ${collapsed ? "p-1.5" : "pt-3"}`} aria-label="Workspaces and Conversations">
        <div className={collapsed ? "shrink-0" : "shrink-0 border-b border-[var(--border)] px-3 pb-2"}>
          {unreadStatus ? <div role="status" aria-label="Unread synchronization" className={collapsed ? "mb-1" : "mb-3 px-2 text-xs text-[var(--muted)]"}>
            <span className={collapsed ? "sr-only" : undefined}>{unreadMessage}</span>
            {unreadStatus !== "loading" && onRetryUnread ? <button type="button"
              className={collapsed ? "header-icon-button" : "ml-2 underline underline-offset-2 disabled:opacity-50"}
              title={`${unreadMessage} Retry unread counts`} aria-label="Retry unread counts" disabled={unreadRefreshing} onClick={onRetryUnread}>
              {collapsed ? <RefreshCw aria-hidden="true" className="text-[var(--warning)]" /> : "Retry unread counts"}
            </button> : null}
          </div> : null}
          {selectedWorkspaceId ? <Link to="/app/workspaces/$workspaceId/activity" params={{ workspaceId: selectedWorkspaceId }} onClick={onNavigate} title={collapsed ? "Activity" : undefined} className={shortcut} activeProps={{ className: "bg-[var(--hover)] font-medium" }}>
            <Bell className="h-4 w-4" aria-hidden="true" /><span className={collapsed ? "sr-only" : undefined}>Activity</span>
            {activityUnread > 0 ? <span
              className={`sidebar-count ${collapsed ? "absolute -right-1 -top-1" : "ml-auto"}`} data-highlight
              aria-label={`${activityUnread} unread Activity notification${activityUnread === 1 ? "" : "s"}`}
            >{collapsed && activityUnread > 99 ? "99+" : activityUnread}</span> : null}
          </Link> : null}
          {selectedWorkspaceId && routineOwner && <Link to="/app/workspaces/$workspaceId/settings/routines" params={{ workspaceId: selectedWorkspaceId }}
            search={{}} onClick={onNavigate} title={collapsed ? "Routines" : undefined} className={shortcut}>
            <CalendarClock className="size-4" aria-hidden="true" /><span className={collapsed ? "sr-only" : undefined}>Routines</span>
          </Link>}
        </div>
        {!collapsed && items.length === 0 ? (
          <p className="px-2 py-6 text-sm text-[var(--muted)]">No Workspaces yet.</p>
        ) : null}
        <div className={collapsed ? "hidden" : "minu-scroll flex min-h-0 flex-1 flex-col overflow-y-auto p-3"}>
          <div className="shrink-0 space-y-5">
            {items.map(({ workspace, conversations, folders = [], loading, lifecycle, unread, workingConversations, routineConversations }) => {
              const groups = groupConversationFolders(folders, conversations, lifecycle);
              return (
                <section key={workspace.id}>
                  <div className="mb-1 flex items-center justify-between gap-2 px-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-medium text-[var(--text)]" title="Conversations">
                        Conversations
                      </h2>
                    </div>
                    <div className="-mr-1 flex items-center gap-1">
                      <WorkspaceHeaderActions workspace={workspace} activeAgents={activeAgentsWorkspaceId === workspace.id} onNavigate={onNavigate} sound={sound} onSoundChange={onSoundChange} actorIdentityId={actorIdentityId} />
                    </div>
                  </div>
                  {loading ? <p className="px-2 py-2 text-xs text-[var(--muted)]">Loading Conversations…</p> : null}
                  {groups.map(group => (
                    <FolderConversationGroup key={group.folder?.id ?? "unfiled"} group={group} workspace={workspace} identityId={identityId} actorIdentityId={actorIdentityId} activeConversationId={activeConversationId} unread={unread} collapsedFolders={collapsedFolders} onFolderCollapseChange={onFolderCollapseChange} onNavigate={onNavigate}>
                      {group.conversations.map(conversation => (
                        <ConversationNavigationLink selectConversation={selectConversation} key={conversation.id} conversation={conversation} workspaceId={workspace.id} activeConversationId={activeConversationId} unread={unread} working={workingConversations?.has(conversation.id)} lifecycleState="active" onLifecycleChange={onLifecycleChange} pendingLifecycle={pendingLifecycleConversationId === conversation.id} onMove={actorIdentityId ? setMovingConversation : undefined}
                          hasRoutine={!!routineOwner && routineConversations?.has(conversation.id)}
                          onCreateRoutine={routineOwner && isRoutineTarget(conversation, routineOwner) ? trigger => setRoutine({ conversation, trigger }) : undefined} />
                      ))}
                    </FolderConversationGroup>
                  ))}
                </section>
              );
            })}
          </div>
          <div className="mt-auto shrink-0 space-y-5 pt-4">
            {items.map(({ workspace, conversations, lifecycle, unread, workingConversations, routineConversations }) => {
              const snoozed = conversations.filter((conversation) => lifecycle?.get(conversation.id) === "snoozed");
              const settled = conversations.filter((conversation) => lifecycle?.get(conversation.id) === "settled");
              if (snoozed.length === 0 && settled.length === 0) return null;
              const link = (conversation: ConversationMetadata) => (
                <ConversationNavigationLink
                  selectConversation={selectConversation}
                  key={conversation.id}
                  conversation={conversation}
                  workspaceId={workspace.id}
                  activeConversationId={activeConversationId}
                  unread={unread}
                  working={workingConversations?.has(conversation.id)}
                  hasRoutine={!!routineOwner && routineConversations?.has(conversation.id)}
                  lifecycleState={lifecycle?.get(conversation.id) ?? "active"}
                  onLifecycleChange={onLifecycleChange}
                  pendingLifecycle={pendingLifecycleConversationId === conversation.id}
                  onMove={actorIdentityId ? setMovingConversation : undefined}
                />
              );
              return <section key={workspace.id} className="border-t border-[var(--border)] pt-2">
                {snoozed.length > 0 ? <>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--hover)]"
                    aria-expanded={snoozedOpen}
                    onClick={() => setSnoozedOpen((open) => !open)}
                  >
                    <Clock3 className="h-3.5 w-3.5" /> Snoozed
                    <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform ${snoozedOpen ? "rotate-180" : ""}`} />
                  </button>
                  {snoozedOpen ? <ul className="space-y-1">{snoozed.map(link)}</ul> : null}
                </> : null}
                {settled.length > 0 ? <>
                  <button
                    type="button"
                    className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-[var(--muted)] hover:bg-[var(--hover)]"
                    aria-expanded={archiveOpen}
                    onClick={() => setArchiveOpen((open) => !open)}
                  >
                    <Archive className="h-3.5 w-3.5" /> Settled
                    <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform ${archiveOpen ? "rotate-180" : ""}`} />
                  </button>
                  {archiveOpen ? <ul className="space-y-1">{settled.map(link)}</ul> : null}
                </> : null}
              </section>;
            })}
          </div>
        </div>
      </nav>
      {routine && routineWorkspace && routineOwner && <Suspense fallback={<span role="status">Loading routine…</span>}>
        <ConversationRoutineEditor key={`${routineOwner}:${routine.conversation.id}`} workspaceId={routineWorkspace.workspace.id} identityId={routineOwner}
          conversations={routineWorkspace.conversations} initialConversationId={routine.conversation.id} close={() => setRoutine(undefined)}
          onCloseAutoFocus={event => { event.preventDefault(); routine.trigger?.focus(); }} />
      </Suspense>}
      {hostedPage() || identityId ? <div className={`flex min-h-12 items-center border-t border-[var(--border)] text-sm text-[var(--muted)] hover:bg-[var(--hover)] ${collapsed ? "justify-center" : ""}`}>
        {hostedPage() ? <a href="/team" title="Team & sign out" className="flex min-w-0 items-center gap-2 px-4 py-3">
          <Settings className="h-4 w-4 shrink-0" aria-hidden="true" /><span className={collapsed ? "sr-only" : "truncate"}>@{hostedPage()!.session.account.accountName} · Team & sign out</span>
        </a> : <Link to="/app/account/settings" title="Account settings" onClick={onNavigate} className={`flex items-center gap-2 py-3 ${collapsed ? "justify-center" : "px-5"} w-full`}>
          <Settings className="h-4 w-4" aria-hidden="true" /><span className={collapsed ? "sr-only" : undefined}>Account settings</span>
        </Link>}
      </div> : null}
      {movingConversation && actorIdentityId ? <MoveConversationFolderDialog conversation={movingConversation} actorIdentityId={actorIdentityId} onClose={() => setMovingConversation(undefined)} onMoved={updated => {
        if (identityId) onFolderCollapseChange(folderCollapseKey(identityId, updated.workspaceId, updated.folderId), false);
      }} onCloseAutoFocus={event => {
        event.preventDefault();
        const id = movingConversation.id;
        requestAnimationFrame(() => {
          Array.from(document.querySelectorAll<HTMLElement>("[data-conversation-actions]"))
            .find(element => element.dataset.conversationActions === id && element.getClientRects().length > 0)?.focus();
        });
      }} /> : null}
    </aside>
  );
}
