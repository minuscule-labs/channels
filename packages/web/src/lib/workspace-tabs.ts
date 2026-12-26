import type { ConversationMetadata } from "@minu/channels-core/types";
import { threadDisplayName } from "./thread-display-name";
import { decodeThreadWorkTab, decodeWorkTab, MAX_WORK_TABS, workTabTitle, type ThreadWorkTab, type WorkTab } from "./work-surfaces";

export type ConversationTab = { kind: "conversation"; id: string; conversationId: string; title: string };
export type ChatTab = ConversationTab | ThreadWorkTab;
export type ToolTab = Exclude<WorkTab, ThreadWorkTab> & { conversationId: string };
export type WorkspaceTab = ChatTab | ToolTab;
export interface WorkspaceTabs {
  tabs: WorkspaceTab[];
  activeId?: string;
  recentIds?: string[];
  split?: [string, string];
  // The two selections live in split. Unassigned tabs stay in the left group,
  // so a saved two-view layout from before tab groups needs no migration.
  rightIds?: string[];
  zoomed?: boolean;
}
export type Pane = 0 | 1;

export const workspaceTabsKey = (workspaceId: string, identityId: string) => `minu.workspace-tabs.v1.${workspaceId}.${identityId}`;
export const ownerId = (tab: WorkspaceTab) => tab.kind === "thread" ? tab.threadId : tab.conversationId;
export const tabTitle = (tab: WorkspaceTab) => tab.kind === "conversation" ? tab.title : workTabTitle(tab);

export function chatTab(value: ConversationMetadata): ChatTab {
  return value.thread
    ? { kind: "thread", id: `thread:${value.id}`, threadId: value.id, parentConversationId: value.thread.parentConversationId, title: threadDisplayName(value) }
    : { kind: "conversation", id: `conversation:${value.id}`, conversationId: value.id, title: value.name };
}

// A saved reference is never proof that its owner belongs to this workspace.
export function matchesOwner(tab: WorkspaceTab, workspaceId: string, value?: ConversationMetadata) {
  if (!value || value.id !== ownerId(tab) || value.workspaceId !== workspaceId) return false;
  if (tab.kind === "thread") return value.thread?.parentConversationId === tab.parentConversationId;
  return tab.kind !== "conversation" || !value.thread;
}

export function addTabs(state: WorkspaceTabs, additions: WorkspaceTab[]): WorkspaceTabs {
  const tabs = new Map(state.tabs.map(tab => [tab.id, tab]));
  for (const tab of additions) if (!tabs.has(tab.id)) tabs.set(tab.id, tab);
  return { ...state, tabs: [...tabs.values()] };
}

// Only focusing a tab changes recency. Background updates, pins and the
// strip's keyboard order are independent of this list.
function focusHistory(activeId?: string, previous: string[] = []) {
  return activeId ? [activeId, ...previous.filter(id => id !== activeId)] : previous;
}

export function recentTabs(state: WorkspaceTabs): WorkspaceTab[] {
  const remaining = new Map(state.tabs.map(tab => [tab.id, tab]));
  const ordered: WorkspaceTab[] = [];
  for (const id of state.recentIds ?? []) {
    const tab = remaining.get(id);
    if (tab) {
      ordered.push(tab);
      remaining.delete(id);
    }
  }
  return [...ordered, ...remaining.values()];
}

export function paneOf(state: WorkspaceTabs, id?: string): Pane {
  return state.split && id && (id === state.split[1] || state.rightIds?.includes(id)) ? 1 : 0;
}

export function paneTabs(state: WorkspaceTabs, side: Pane) {
  return state.tabs.filter(tab => paneOf(state, tab.id) === side);
}

export function combinePanes(state: WorkspaceTabs): WorkspaceTabs {
  return { ...state, tabs: [...paneTabs(state, 0), ...paneTabs(state, 1)], split: undefined, rightIds: undefined, zoomed: undefined };
}

// A URL or tab pick follows an existing tab to its group. An explicit "beside"
// takes precedence, including for a thread already open in the same group.
export function showTab(state: WorkspaceTabs, tab: WorkspaceTab, beside?: string, destination?: Pane): WorkspaceTabs {
  const next = addTabs(state, [tab]);
  // A newly resolved thread link can correct a stale parent from storage.
  // Background pin updates use addTabs and cannot override the live reference.
  if (tab.kind === "thread") {
    const index = next.tabs.findIndex(item => item.id === tab.id);
    next.tabs[index] = tab;
  }
  const split = state.split;
  const right = new Set(state.rightIds ?? (split ? [split[1]] : []));
  const focused = paneOf(state, state.activeId);
  if (beside && beside !== tab.id && state.tabs.some(item => item.id === beside)) {
    next.split = paneOf(state, beside) === 1 ? [tab.id, beside] : [beside, tab.id];
    next.zoomed = undefined;
  } else if (split) {
    const side = state.tabs.some(item => item.id === tab.id) ? paneOf(state, tab.id) : destination ?? focused;
    next.split = side === 1 ? [split[0], tab.id] : [tab.id, split[1]];
    if (side !== focused) next.zoomed = undefined;
  }
  if (next.split) {
    right.delete(next.split[0]);
    right.add(next.split[1]);
    next.rightIds = [...right];
  }
  return { ...next, activeId: tab.id, recentIds: focusHistory(tab.id, state.recentIds) };
}

// Move a tab before a neighbour, or append it. Reordering alone never changes
// focus, history or the selection. Moving across groups follows the moved tab.
export function moveTab(state: WorkspaceTabs, id: string, side: Pane, before?: string): WorkspaceTabs {
  const tab = state.tabs.find(item => item.id === id);
  if (!tab || before === id) return state;
  const tabs = state.tabs.filter(item => item !== tab);
  const index = tabs.findIndex(item => item.id === before);
  tabs.splice(index < 0 ? tabs.length : index, 0, tab);
  if (!state.split || paneOf(state, id) === side) return { ...state, tabs };
  const source = dismissTab(state, id);
  return { ...showTab(source, tab, undefined, side), tabs, recentIds: focusHistory(id, state.recentIds) };
}

export function dismissTab(state: WorkspaceTabs, id: string): WorkspaceTabs {
  const index = state.tabs.findIndex(item => item.id === id);
  if (index < 0) return state;
  const closed = state.tabs[index];
  const tabs = state.tabs.filter(item => item.id !== id);
  let split = state.split;
  let replacement: string | undefined;
  if (split?.includes(id)) {
    const side = paneOf(state, id);
    const sibling = recentTabs(state).find(tab => tab.id !== id && paneOf(state, tab.id) === side);
    replacement = sibling?.id ?? split[1 - side];
    split = sibling ? side === 0 ? [sibling.id, split[1]] : [split[0], sibling.id] : undefined;
  }
  const parent = closed.kind === "thread" ? tabs.find(tab => tab.kind === "conversation" && tab.conversationId === closed.parentConversationId) : undefined;
  const activeId = state.activeId === id ? replacement ?? parent?.id ?? (tabs[index] ?? tabs[index - 1])?.id : state.activeId;
  const recentIds = focusHistory(activeId, state.recentIds?.filter(item => item !== id));
  return { tabs, activeId, recentIds, split, rightIds: split && state.rightIds?.filter(item => item !== id), zoomed: split && state.zoomed };
}

// Bound startup requests without dropping the current split or any tools.
const restoreLimit = MAX_WORK_TABS * 2;

export function saveWorkspaceTabs(state: WorkspaceTabs): string {
  const keep = new Set(state.split ?? (state.activeId ? [state.activeId] : []));
  for (const tab of state.tabs) if (tab.kind !== "thread" && tab.kind !== "conversation") keep.add(tab.id);
  for (const tab of recentTabs(state)) {
    if (keep.size >= restoreLimit) break;
    keep.add(tab.id);
  }
  const recentIds = state.recentIds?.filter(id => keep.has(id));
  return JSON.stringify({ ...state, recentIds, rightIds: state.rightIds?.filter(id => keep.has(id)), tabs: state.tabs.filter(tab => keep.has(tab.id)).map(tab => {
    if (tab.kind === "conversation") return { kind: tab.kind, conversationId: tab.conversationId };
    if (tab.kind === "thread") return decodeThreadWorkTab(tab);
    return tab.kind === "browser" ? { ...tab, title: "Browser" } : tab;
  }) });
}

export function restoreWorkspaceTabs(raw: string | null, hostname: string, native: boolean): WorkspaceTabs {
  const empty: WorkspaceTabs = { tabs: [] };
  if (!raw || raw.length > 256 * 1024) return empty;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.tabs)) return empty;
    const tabs = new Map<string, WorkspaceTab>();
    let tools = 0;
    for (const item of parsed.tabs.slice(0, restoreLimit)) {
      if (!item || typeof item !== "object") continue;
      if (item.kind === "thread") {
        const thread = decodeThreadWorkTab(item);
        if (thread) tabs.set(thread.id, thread);
        continue;
      }
      const conversationId = item.conversationId;
      if (typeof conversationId !== "string" || !/^[\w-]{1,160}$/.test(conversationId)) continue;
      if (item.kind === "conversation") {
        const id = `conversation:${conversationId}`;
        tabs.set(id, { kind: "conversation", id, conversationId, title: "Conversation" });
      } else if (native && tools < MAX_WORK_TABS) {
        const tool = decodeWorkTab(item, hostname);
        if (!tool || tool.kind === "thread" || tabs.has(tool.id)) continue;
        if (tool.kind === "preview" ? !/^preview:[\w-]+$/.test(tool.id) : tool.id !== `${tool.kind}:${tool.sessionId}`) continue;
        tabs.set(tool.id, { ...tool, conversationId });
        tools++;
      }
    }
    const activeId = tabs.has(parsed.activeId) ? parsed.activeId : undefined;
    const history: unknown[] = Array.isArray(parsed.recentIds) ? parsed.recentIds.slice(0, restoreLimit) : [];
    const recentIds = focusHistory(activeId, [...new Set(history.filter((id): id is string => typeof id === "string" && tabs.has(id)))]);
    const pair = parsed.split;
    const split = Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1] && pair.every(id => tabs.has(id))
      && pair.includes(activeId) ? pair as [string, string] : undefined;
    const right = new Set<unknown>(Array.isArray(parsed.rightIds) ? parsed.rightIds.slice(0, restoreLimit) : []);
    const rightIds = split && [...tabs.keys()].filter(id => id === split[1] || (id !== split[0] && right.has(id)));
    return { tabs: [...tabs.values()], activeId, recentIds, split, rightIds, zoomed: split && parsed.zoomed === true ? true : undefined };
  } catch { return empty; }
}
