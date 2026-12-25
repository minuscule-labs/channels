import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import type { ConversationMetadata, ConversationThread } from "@minu/channels-core/types";
import { Columns2, Globe, Hash, Maximize2, MessageSquare, Minimize2, Pin, PinOff, Terminal } from "lucide-react";
import { conversations } from "../lib/api";
import { optionalSessionStorage as storage } from "../lib/browser-storage";
import { conversationSplitKey } from "../lib/conversation-split";
import { hostedPage } from "../lib/hosted-scope";
import { useInboxQuery } from "../lib/inbox";
import { queryKeys } from "../lib/query-keys";
import { readThreadSelection, threadSelectionStorageKey } from "../lib/thread-selection";
import { MAX_PINNED_THREADS, readThreadPins, subscribeThreadPins, threadPinsKey, writeThreadPin } from "../lib/thread-tab-pins";
import { decodeThreadWorkTab, MAX_WORK_TABS, restoreWorkTabs, type ThreadWorkTab } from "../lib/work-surfaces";
import { addTabs, chatTab, combinePanes, dismissTab, matchesOwner, moveTab, ownerId, paneOf, paneTabs, recentTabs, restoreWorkspaceTabs, saveWorkspaceTabs, showTab, tabTitle,
  workspaceTabsKey, type Pane, type ToolTab, type WorkspaceTab, type WorkspaceTabs } from "../lib/workspace-tabs";
import { ConversationParticipants, type ParticipantPanel } from "./conversation-participants";
import { ConversationSplit } from "./conversation-split";
import { ConversationTools } from "./conversation-tools";
import { WorkspaceHeaderContext } from "./search-top-bar";
import { ThreadTabStatus } from "./thread-work-tab";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { WorkspaceTabStrip, type TabItem } from "./workspace-tab-strip";
import { ErrorNotice } from "./ui/error-notice";

const route = "/app/workspaces/$workspaceId/conversations/$conversationId";
export interface ChatViewProps {
  workspaceId: string;
  conversationId: string;
  visible: boolean;
  participantPanel?: RefObject<ParticipantPanel | null>;
  titleInTab: boolean;
  threadMenuHost?: HTMLDivElement | null;
  readActive: boolean;
  viewHash: string;
  selectedThreadId?: string;
  parentName?: string;
  threadTabActions?: ReactNode;
  onReadInteraction(): void;
  onOpenThread(thread: ConversationThread, trigger: HTMLButtonElement | null): void;
  onOpenSingle?(thread: ConversationThread, trigger: HTMLButtonElement): void;
  onCloseThread?(): void;
  onParent(sequence?: number): void;
  onReady(pane: HTMLElement): void;
}

function TabIcon({ tab }: { tab: WorkspaceTab }) {
  const Icon = tab.kind === "thread" ? MessageSquare : tab.kind === "conversation" ? Hash : tab.kind === "terminal" ? Terminal : Globe;
  return <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />;
}

// Defer restored tabs until first shown. Keep visited composers, uploads and
// scroll containers mounted when switching tabs or changing split positions.
function RetainedView({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(visible);
  useLayoutEffect(() => { if (visible) setVisited(true); }, [visible]);
  return visible || visited ? children : null;
}

export function ConversationWorkPane({ workspaceId, identityId, renderChat }: {
  workspaceId: string; identityId: string; renderChat(props: ChatViewProps): ReactNode;
}) {
  const { conversationId } = useParams({ from: route });
  const { threadId, threadTabId, threadMessage, workTab } = useSearch({ from: route });
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const native = !hostedPage();
  const pinKey = threadPinsKey(workspaceId, identityId);
  const storageKey = workspaceTabsKey(workspaceId, identityId);
  const [pins, setPins] = useState(() => readThreadPins(pinKey));
  const [work, setWork] = useState<WorkspaceTabs>(() => {
    const raw = storage.getItem(storageKey);
    const state = restoreWorkspaceTabs(raw, window.location.hostname, native);
    if (!raw) {
      // Import the previous one-conversation layout as background tabs. An
      // old selection must never take focus from the requested URL.
      const previous = readThreadSelection(threadSelectionStorageKey(workspaceId, conversationId, identityId));
      const remembered = decodeThreadWorkTab({ kind: "thread", threadId: previous, parentConversationId: conversationId });
      if (remembered) state.tabs.push(remembered);
      const legacy = restoreWorkTabs(storage.getItem(`minu.work-tabs.v2.${workspaceId}.${identityId}.${conversationId}`), window.location.hostname);
      for (const tab of legacy.tabs) {
        if (tab.kind === "thread") state.tabs.push(tab);
        else if (native && tab.id.startsWith(`${tab.kind}:`)) state.tabs.push({ ...tab, conversationId });
      }
    }
    return addTabs(state, pins);
  });
  const [available, setAvailable] = useState(false);
  const setWorkspaceHeader = useContext(WorkspaceHeaderContext);
  const [dragging, setDragging] = useState<string>();
  const participantPanel = useRef<ParticipantPanel>(null);
  const [threadMenuHost, setThreadMenuHost] = useState<HTMLDivElement | null>(null);
  const [desktop, setDesktop] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useLayoutEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktop(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [leftLauncher, setLeftLauncher] = useState<HTMLDivElement | null>(null);
  const [rightLauncher, setRightLauncher] = useState<HTMLDivElement | null>(null);
  const [error, setError] = useState<string>();
  const prefix = useId();
  const focusTarget = useRef<string | undefined>(undefined);
  const focusThread = useRef<string | undefined>(undefined);
  const returnTriggers = useRef(new Map<string, HTMLButtonElement>());
  const returnTo = useRef<{ id: string; trigger?: HTMLButtonElement; sequence?: number } | undefined>(undefined);
  const inbox = useInboxQuery(identityId);
  const unread = new Map((inbox.isError ? [] : inbox.data ?? []).map(item => [item.conversationId, item.count]));
  const list = useQuery({ queryKey: queryKeys.workspaceConversations(workspaceId), queryFn: () => conversations.listWorkspaceConversations(workspaceId) });
  const workspaceChats = (list.data ?? []).filter(item => item.workspaceId === workspaceId && !item.thread);
  const ids = [...new Set([conversationId, ...work.tabs.map(ownerId)])];
  const queries = useQueries({ queries: ids.map(id => ({
    queryKey: queryKeys.conversation(id), queryFn: () => conversations.getConversation(id), retry: false,
  })) });
  const metadata = new Map(ids.map((id, index) => [id, queries[index]]));
  const direct = queries[0];
  const validRoute = direct.isSuccess && direct.data.id === conversationId && direct.data.workspaceId === workspaceId;
  const linkedId = threadId || threadTabId;
  const threads = useQuery({
    queryKey: queryKeys.conversationThreads(conversationId),
    queryFn: () => conversations.listThreads(conversationId),
    enabled: validRoute && !direct.data?.thread && (!workTab || Boolean(linkedId)),
  });
  const linked = linkedId && !direct.data?.thread && threads.isSuccess ? threads.data.find(thread =>
    thread.id === linkedId && thread.workspaceId === workspaceId && thread.thread.parentConversationId === conversationId) : undefined;
  const directTab = validRoute ? chatTab(direct.data!) : undefined;
  const tool = native && workTab ? work.tabs.find(tab => tab.id === workTab && ownerId(tab) === conversationId) : undefined;
  const target = linkedId ? (linked ? chatTab(linked) : undefined) : tool ?? directTab;
  const applied = useRef<string | undefined>(undefined);
  // Params and search commit together. The pending history key can change earlier.
  const navigation = JSON.stringify([conversationId, threadId, threadTabId, threadMessage, workTab]);
  // The URL owns navigation, including Back, search and notification links.
  // Never activate the parent while a linked reply is resolving.
  useLayoutEffect(() => {
    if (applied.current === navigation || !directTab || !target) return;
    applied.current = navigation;
    setWork(current => {
      const withParent = linked && !current.tabs.some(tab => tab.id === target.id) ? addTabs(current, [directTab]) : current;
      return showTab(withParent, target);
    });
  }, [navigation, directTab, target, linked]);
  useEffect(() => subscribeThreadPins(pinKey, next => {
    setPins(next);
    setWork(current => addTabs(current, next));
  }), [pinKey]);
  useEffect(() => { storage.setItem(storageKey, saveWorkspaceTabs(work)); }, [storageKey, work]);
  function focusTab(id: string) {
    const button = document.getElementById(`${prefix}-tab-${id}`);
    (button?.offsetWidth ? button : button?.closest(".work-tab-area")?.querySelector<HTMLButtonElement>(".work-tab-list"))?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (work.activeId && focusTarget.current === work.activeId) {
      focusTarget.current = undefined;
      focusTab(work.activeId);
    }
  }, [work]);

  const ready = validRoute && Boolean(target);
  // Resolving a thread link can temporarily hide panel content. Keep the tab
  // strips mounted so a right-pane selection retains keyboard focus.
  const grouped = available && Boolean(work.split);
  const split = grouped && !work.zoomed ? work.split : undefined;
  const visible = (id: string) => ready && (split ? split.includes(id) : work.activeId === id);
  const active = work.tabs.find(tab => tab.id === work.activeId);
  function valid(tab: WorkspaceTab) {
    const query = metadata.get(ownerId(tab));
    return !!query?.isSuccess && matchesOwner(tab, workspaceId, query.data);
  }
  function title(tab: WorkspaceTab) {
    const query = metadata.get(ownerId(tab));
    if (!valid(tab)) {
      const type = tab.kind === "thread" ? "Thread" : tab.kind === "conversation" ? "Conversation" : "Tool";
      return query?.isPending ? type : `${type} unavailable`;
    }
    return tab.kind === "thread" || tab.kind === "conversation" ? chatTab(query!.data!).title : tabTitle(tab);
  }
  function ownerName(tab: WorkspaceTab) {
    if (tab.kind === "conversation" || !valid(tab)) return;
    if (tab.kind === "thread") return workspaceChats.find(item => item.id === tab.parentConversationId)?.name;
    return chatTab(metadata.get(tab.conversationId)!.data!).title;
  }
  function unreadCount(tab: WorkspaceTab) {
    return (tab.kind === "thread" || tab.kind === "conversation") && valid(tab) ? unread.get(ownerId(tab)) : undefined;
  }
  function menuLabel(tab: WorkspaceTab) {
    const owner = ownerName(tab);
    const count = unreadCount(tab);
    return <><TabIcon tab={tab} /><span className="min-w-0 flex-1">
      <span className="block [overflow-wrap:anywhere]">{opened.has(tab.id) ? title(tab) : tab.title}</span>
      {owner ? <span aria-hidden="true" className="block truncate text-xs text-[var(--muted)]">{owner}</span> : null}
    </span>
    {pins.some(pin => pin.id === tab.id) ? <Pin aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--muted)]" /> : null}
    {count ? <span className="tab-unread" aria-hidden="true">{count}</span> : null}</>;
  }
  function description(tab: WorkspaceTab) {
    const count = unreadCount(tab);
    return [ownerName(tab), pins.some(pin => pin.id === tab.id) && "Pinned", count && `${count} unread`].filter(Boolean).join(", ") || undefined;
  }
  function go(tab: WorkspaceTab, replace = false, hash = "") {
    const isThread = tab.kind === "thread";
    void navigate({ to: route, params: { workspaceId, conversationId: isThread ? tab.parentConversationId : ownerId(tab) },
      search: isThread ? { threadId: tab.threadId } : tab.kind === "conversation" ? {} : { workTab: tab.id },
      hash, replace, resetScroll: false });
  }
  function open(tab: WorkspaceTab, { beside, focus = true, sequence, destination, fullWidth }: {
    beside?: string; focus?: boolean; sequence?: number; destination?: Pane; fullWidth?: boolean;
  } = {}) {
    if (!beside && !sequence && tab.id === work.activeId && tab.id === target?.id) return;
    if (focus) focusTarget.current = tab.id;
    setWork(current => {
      const next = showTab(current, tab, beside, destination);
      return fullWidth && next.split ? { ...next, zoomed: true } : next;
    });
    const thread = tab.kind === "thread" ? metadata.get(tab.threadId)?.data?.thread : undefined;
    const root = thread?.context.find(message => message.id === thread.rootMessageId);
    go(tab, false, sequence || root ? `message-${sequence ?? root?.sequence}` : "");
  }
  function interact(tab: WorkspaceTab) {
    if (tab.id === work.activeId || !visible(tab.id)) return;
    setWork(current => showTab(current, tab));
    go(tab, true);
  }
  function close(tab: WorkspaceTab, restoreFocus = false) {
    if (tab.kind === "thread" && pins.some(pin => pin.id === tab.id)) writeThreadPin(pinKey, tab, false);
    const next = dismissTab(work, tab.id);
    const selected = next.tabs.find(item => item.id === next.activeId);
    const trigger = returnTriggers.current.get(tab.id);
    returnTriggers.current.delete(tab.id);
    if (restoreFocus && tab.kind === "thread" && selected?.kind === "conversation" && selected.conversationId === tab.parentConversationId) {
      const thread = metadata.get(tab.threadId)?.data?.thread;
      returnTo.current = { id: selected.id, trigger, sequence: thread?.context.find(message => message.id === thread.rootMessageId)?.sequence };
    } else focusTarget.current = next.activeId;
    setWork(next);
    if (selected && selected.id !== work.activeId) {
      // On a cold link there is no parent scroll position yet. Restore its
      // anchor before the timeline can acknowledge an unseen end.
      const anchor = tab.kind === "thread" && selected.kind === "conversation"
        && selected.conversationId === tab.parentConversationId && !trigger && linkedId === tab.threadId ? location.hash : "";
      go(selected, true, anchor);
    }
    if (!selected) void navigate({ to: "/app/workspaces/$workspaceId/activity", params: { workspaceId }, replace: true });
  }
  function pinButton(tab: ThreadWorkTab) {
    const pinned = pins.some(item => item.id === tab.id);
    const label = pinned ? "Unpin thread across conversations" : "Pin thread across conversations";
    return <button data-thread-navigation type="button" className="work-chrome-button" aria-pressed={pinned}
      aria-label={label} title={label} onClick={() => {
        if (!pinned && pins.length >= MAX_PINNED_THREADS) { setError(`Up to ${MAX_PINNED_THREADS} pinned threads.`); return; }
        if (!writeThreadPin(pinKey, tab, !pinned)) setError("Pinned tabs work for this session, but browser storage is unavailable for saving them.");
      }}>{pinned ? <PinOff /> : <Pin />}</button>;
  }

  const tools = work.tabs.filter((tab): tab is ToolTab => tab.kind !== "thread" && tab.kind !== "conversation" && valid(tab));
  const sides: Pane[] = split ? [0, 1] : [grouped ? paneOf(work, work.activeId) : 0];
  const launchers = sides.flatMap(side => {
    const element = side === 0 ? leftLauncher : rightLauncher;
    const tab = split ? work.tabs.find(item => item.id === split[side]) : active;
    return element && ready && tab && valid(tab) ? [{ element, side: paneOf(work, tab.id), owner: ownerId(tab) }] : [];
  });
  // Keep live tool nodes in stable DOM order, even when their labels are reordered.
  tools.sort((a, b) => a.id.localeCompare(b.id));
  const toolOwners = new Set([...tools.map(ownerId), ...launchers.map(item => item.owner)]);
  function panel(tab: WorkspaceTab, content: ReactNode) {
    const shown = visible(tab.id);
    const side = split ? (tab.id === split[1] ? "right" : "left") : undefined;
    const tool = tab.kind !== "conversation" && tab.kind !== "thread";
    return <section key={tab.id} role="tabpanel" id={`${prefix}-panel-${tab.id}`} aria-labelledby={`${prefix}-tab-${tab.id}`}
      hidden={!shown} className="work-tab-panel" data-side={side} data-tool={tool || undefined} data-active={work.activeId === tab.id}
      onPointerDownCapture={tool ? () => interact(tab) : undefined} onFocusCapture={tool ? () => interact(tab) : undefined}>
      <RetainedView visible={shown}>{content}</RetainedView>
    </section>;
  }
  const chatIds = (split ?? [work.activeId]).flatMap(id => {
    const tab = work.tabs.find(item => item.id === id);
    return tab && visible(tab.id) && valid(tab) && (tab.kind === "conversation" || tab.kind === "thread") ? [ownerId(tab)] : [];
  });
  const opened = new Set(work.tabs.map(tab => tab.id));
  const menuTabs = recentTabs(work);
  const items = new Map<string, TabItem>(work.tabs.map(tab => {
    const name = title(tab);
    const count = unreadCount(tab);
    return [tab.id, {
      tab, name, owner: ownerName(tab), description: description(tab), menuLabel: menuLabel(tab),
      label: <><TabIcon tab={tab} /><span>{name}</span>
        {tab.kind === "thread" && valid(tab) ? <ThreadTabStatus thread={metadata.get(tab.threadId)!.data!} /> : null}
        {count ? <span className="tab-unread" aria-label={`${count} unread`}>{count}</span> : null}
        {pins.some(pin => pin.id === tab.id) ? <Pin aria-label="Pinned thread" className="!h-3 !w-3" /> : null}
      </>,
    }];
  }));
  const choices = [
    { label: "Open tabs", tabs: menuTabs.filter(tab => tab.id !== work.activeId && valid(tab)) },
    { label: "Threads", tabs: (threads.data ?? []).filter(thread => thread.workspaceId === workspaceId
      && thread.thread.parentConversationId === conversationId).map(chatTab).filter(tab => !opened.has(tab.id)) },
    { label: "Conversations", tabs: workspaceChats.map(chatTab).filter(tab => !opened.has(tab.id)) },
  ].filter(group => group.tabs.length);
  function arrange(next: WorkspaceTabs) {
    setDragging(undefined);
    if (next === work) return;
    focusTarget.current = next.activeId;
    setWork(next);
    if (next.activeId !== work.activeId) go(next.tabs.find(tab => tab.id === next.activeId)!, true);
  }
  function move(id: string, side: Pane, before?: string) {
    // A narrow screen flattens the strips while retaining desktop membership.
    const destination = grouped ? side : paneOf(work, id);
    arrange(moveTab(work, id, destination, before));
  }
  function drop(side: Pane) {
    if (!dragging) return;
    if (split) {
      if (paneOf(work, dragging) !== side) move(dragging, side);
      else setDragging(undefined);
      return;
    }
    const tab = work.tabs.find(item => item.id === dragging);
    const peer = menuTabs.find(item => item.id !== dragging);
    if (!tab || !peer) return;
    const pair = side === 1 ? showTab(work, tab, peer.id) : showTab(work, peer, tab.id);
    arrange(showTab(pair, tab));
  }
  const unavailable = validRoute && linkedId && !linked && (direct.data?.thread || (threads.isSuccess && !threads.isFetching));
  return <main className="work-pane" aria-label="Conversation work pane">
    <ConversationSplit storageKey={conversationSplitKey(workspaceId, identityId)} enabled={ready && Boolean(split)} onAvailable={setAvailable}>
      <header ref={setWorkspaceHeader} className="work-tabs-header pane-header">
        {sides.map(side => {
          const current = split ? work.tabs.find(tab => tab.id === split[side]) : active;
          const name = side === 0 ? "left" : "right";
          const expand = work.zoomed ? "Restore split view" : `Expand ${name} pane`;
          const Icon = work.zoomed ? Minimize2 : Maximize2;
          return <div className="work-tab-group" key={side} data-side={split ? name : undefined}>
            <WorkspaceTabStrip prefix={prefix} selectedId={current?.id} activeId={work.activeId} side={grouped ? side : undefined}
              items={(grouped ? paneTabs(work, side) : work.tabs).map(tab => items.get(tab.id)!)}
              recent={menuTabs.map(tab => items.get(tab.id)!)} focusTab={focusTab}
              onOpen={open} onClose={close} dragging={dragging} onDrag={setDragging} onMove={move}
              onCombine={tab => arrange(combinePanes(showTab(work, tab)))} />
            {!split ? <div ref={setThreadMenuHost} className="flex shrink-0 empty:hidden" /> : null}
            {native ? <div ref={side === 0 ? setLeftLauncher : setRightLauncher} className="flex shrink-0 empty:hidden" /> : null}
            {grouped && current ? <button type="button" className="work-chrome-button" aria-label={expand} title={expand}
              onClick={() => arrange({ ...showTab(work, current), zoomed: !work.zoomed || undefined })}>
              <Icon aria-hidden="true" />
            </button> : available && active ? <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="work-chrome-button" aria-label="Split view" disabled={!choices.length}
                  title={choices.length ? "Split view" : "Open another tab to split this view"}>
                  <Columns2 aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label="Open beside" className="w-80">
                {choices.map(group => <div key={group.label} role="group" aria-label={group.label}>
                  <p className="px-3 py-1.5 text-xs text-[var(--muted)]">{group.label}</p>
                  {group.tabs.map(tab => <DropdownMenuItem key={tab.id} aria-description={description(tab)} onSelect={() => open(tab, { beside: active.id })}>
                    {menuLabel(tab)}
                  </DropdownMenuItem>)}
                </div>)}
              </DropdownMenuContent>
            </DropdownMenu> : null}
          </div>;
        })}
      </header>
      {error ? <ErrorNotice className="border-b border-[var(--border)] px-3 py-2" onDismiss={() => setError(undefined)}>{error}</ErrorNotice> : null}
      {direct.isPending && !linkedId ? <p role="status" className="p-4 text-sm text-[var(--muted)]">Loading Conversation…</p> : null}
      {linkedId && !linked && !unavailable && !threads.isError && !direct.isError ? <p role="status" className="p-4 text-sm text-[var(--muted)]">Loading thread…</p> : null}
      {directTab && (unavailable || (linkedId && threads.isError)) ? <ErrorNotice className="p-4" dismissLabel="Close thread" onDismiss={() => go(directTab, true)}>
        {threads.isError ? <button onClick={() => void threads.refetch()}>Retry threads</button> : "Thread is unavailable."}
      </ErrorNotice> : null}
      {!validRoute && !direct.isPending ? <ErrorNotice className="p-4" dismissLabel="Retry Conversation" onDismiss={() => void direct.refetch()}>Unable to open Conversation</ErrorNotice> : null}
      {chatIds.length ? <ConversationParticipants ref={participantPanel} ids={chatIds} desktop={desktop} /> : null}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {work.tabs.map(tab => {
          const query = metadata.get(ownerId(tab))!;
          if (!valid(tab)) return panel(tab, query.isPending ? <p className="p-4 text-sm">Loading…</p> :
            <ErrorNotice className="p-4" dismissLabel="Retry tab" onDismiss={() => void query.refetch()}>{title(tab)}. It may have been deleted or access may have changed.</ErrorNotice>);
          if (tab.kind !== "thread" && tab.kind !== "conversation") return null;
          const focused = target?.id === tab.id && work.activeId === tab.id && ready;
          const peer = work.tabs.find(item => item.id !== tab.id && visible(item.id));
          const openThread = (thread: ConversationThread, trigger: HTMLButtonElement | null, single = false) => {
            if (!visible(tab.id) || thread.workspaceId !== workspaceId || thread.thread.parentConversationId !== ownerId(tab)) return;
            const item = chatTab(thread);
            if (trigger) returnTriggers.current.set(item.id, trigger);
            client.setQueryData<ConversationThread[]>(queryKeys.conversationThreads(ownerId(tab)), previous =>
              previous?.some(value => value.id === thread.id) ? previous : [...previous ?? [], thread]);
            // Reuse a sibling thread pane, but keep an unrelated conversation or tool in place.
            const keep = !peer || (peer.kind === "thread" && peer.parentConversationId === ownerId(tab)) ? tab : peer;
            focusThread.current = item.id;
            open(item, {
              beside: available && (!single || work.split) ? keep.id : undefined,
              focus: false, fullWidth: single,
              sequence: thread.thread.context.find(message => message.id === thread.thread.rootMessageId)?.sequence,
            });
          };
          return panel(tab, renderChat({
            workspaceId, conversationId: ownerId(tab), visible: visible(tab.id), readActive: focused,
            participantPanel: visible(tab.id) ? participantPanel : undefined,
            titleInTab: desktop || grouped,
            threadMenuHost: desktop && !split && visible(tab.id) && tab.kind === "conversation" ? threadMenuHost : null,
            viewHash: !focused ? "" : linkedId ? (threadMessage ? `message-${threadMessage}` : "") : location.hash,
            onReadInteraction: () => interact(tab),
            onOpenThread: openThread,
            onOpenSingle: available ? (thread, trigger) => openThread(thread, trigger, true) : undefined,
            selectedThreadId: peer?.kind === "thread" ? peer.threadId : undefined,
            onCloseThread: tab.kind === "thread" ? () => close(tab, true) : undefined,
            threadTabActions: tab.kind === "thread" ? pinButton(tab) : undefined,
            parentName: ownerName(tab),
            onParent: sequence => {
              if (tab.kind === "thread") void navigate({ to: route, params: { workspaceId, conversationId: tab.parentConversationId },
                search: { threadId: null }, hash: sequence ? `message-${sequence}` : "", resetScroll: false });
            },
            onReady: pane => {
              if (focusThread.current === tab.id) {
                focusThread.current = undefined;
                pane.focus({ preventScroll: true });
              }
              const restore = returnTo.current;
              if (restore?.id !== tab.id) return;
              returnTo.current = undefined;
              // The Threads trigger moves between the toolbar and the split header.
              const trigger = restore.trigger?.isConnected ? restore.trigger
                : restore.trigger?.hasAttribute("data-thread-menu")
                  ? (desktop && !split ? threadMenuHost : pane)?.querySelector<HTMLButtonElement>("[data-thread-menu]")
                  : pane.querySelector<HTMLButtonElement>(`button[aria-label="Open actions for message ${restore.sequence}"]`);
              if (trigger) trigger.focus();
              else focusTab(tab.id);
            },
          }));
        })}
        {native ? [...toolOwners].sort().map(id => <ConversationTools key={id} conversationId={id} tabs={tools.filter(tab => tab.conversationId === id)}
          ownerName={chatTab(metadata.get(id)!.data!).title} launchers={launchers.filter(item => item.owner === id)} full={tools.length >= MAX_WORK_TABS}
          openTool={(tab, side) => open(tab, { destination: side })} visible={visible} renderPanel={panel}
          update={next => setWork(current => ({ ...current, tabs: current.tabs.map(tab => tab.id === next.id ? next : tab) }))} />) : null}
        {dragging && available && !work.zoomed && work.tabs.length > 1 ? <div className="work-drop-zones" aria-hidden="true">
          {([0, 1] as const).map(side => <div key={side} className="work-drop-zone" data-side={split && side === 1 ? "right" : undefined}
            onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; event.currentTarget.dataset.over = "true"; }}
            onDragLeave={event => { delete event.currentTarget.dataset.over; }}
            onDrop={event => { event.preventDefault(); drop(side); }}>
            {split ? "Move to" : "Split"} {side === 0 ? "left" : "right"}
          </div>)}
        </div> : null}
      </div>
    </ConversationSplit>
  </main>;
}
