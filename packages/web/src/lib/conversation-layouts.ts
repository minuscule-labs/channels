import type { HistoryState } from "@tanstack/react-router";
import { optionalSessionStorage as storage } from "./browser-storage";
import { hostedPage } from "./hosted-scope";
import { readThreadSelection, threadSelectionStorageKey } from "./thread-selection";
import { decodeThreadWorkTab, restoreWorkTabs } from "./work-surfaces";
import { addTabs, ownerId, restoreWorkspaceTabs, workspaceTabsKey, type WorkspaceTab, type WorkspaceTabs } from "./workspace-tabs";

// A cross-conversation tab keeps its real, shareable URL. Only this history
// entry needs to know which conversation's strip contains it.
interface LayoutLocation {
  workspaceId: string;
  identityId: string;
  home: string;
}
export function layoutState(workspaceId: string, identityId: string, home: string): HistoryState {
  return { crewLayout: { workspaceId, identityId, home } } as HistoryState;
}

export function layoutHome(state: HistoryState, workspaceId?: string, identityId?: string) {
  const location = (state as { crewLayout?: LayoutLocation }).crewLayout;
  return location && location.workspaceId === workspaceId && location.identityId === identityId
    && typeof location.home === "string" && /^[\w-]{1,160}$/.test(location.home) ? location.home : undefined;
}

export const layoutKey = (workspaceId: string, identityId: string, home: string) =>
  `minu.conversation-tabs.v1.${workspaceId}.${identityId}.${home}`;

// Split the old workspace-wide strip on demand. Tools created from a thread
// follow the thread's parent. Never synthesize a cross-conversation split.
export function importConversationTabs(previous: WorkspaceTabs, home: string): WorkspaceTabs {
  const owners = new Set([home]);
  for (const tab of previous.tabs) if (tab.kind === "thread" && tab.parentConversationId === home) owners.add(tab.threadId);
  const tabs = previous.tabs.filter(tab => owners.has(ownerId(tab)));
  const ids = new Set(tabs.map(tab => tab.id));
  const split = previous.split?.every(id => ids.has(id)) ? previous.split : undefined;
  const recentIds = previous.recentIds?.filter(id => ids.has(id));
  return {
    tabs, recentIds, split,
    activeId: previous.activeId && ids.has(previous.activeId) ? previous.activeId : undefined,
    rightIds: split && previous.rightIds?.filter(id => ids.has(id)),
    zoomed: split && previous.zoomed,
  };
}

export function readConversationLayout(workspaceId: string, identityId: string, home: string, native: boolean): WorkspaceTabs {
  const hostname = window.location.hostname;
  const raw = storage.getItem(layoutKey(workspaceId, identityId, home));
  if (raw !== null) return restoreWorkspaceTabs(raw, hostname, native);
  const previous = storage.getItem(workspaceTabsKey(workspaceId, identityId));
  if (previous) return importConversationTabs(restoreWorkspaceTabs(previous, hostname, native), home);

  const threadId = readThreadSelection(threadSelectionStorageKey(workspaceId, home, identityId));
  const remembered = decodeThreadWorkTab({ kind: "thread", threadId, parentConversationId: home });
  const legacy = restoreWorkTabs(storage.getItem(`minu.work-tabs.v2.${workspaceId}.${identityId}.${home}`), hostname);
  const state: WorkspaceTabs = { tabs: [] };
  for (const tab of legacy.tabs) {
    if (tab.kind === "thread") state.tabs.push(tab);
    else if (native && tab.id.startsWith(`${tab.kind}:`)) state.tabs.push({ ...tab, conversationId: home });
  }
  return remembered ? addTabs(state, [remembered]) : state;
}

// A sidebar selection resumes the last tab. Direct links, search results and
// history navigation instead select the precise target encoded in the URL.
export function tabLocation(tab: WorkspaceTab) {
  return {
    conversationId: tab.kind === "thread" ? tab.parentConversationId : ownerId(tab),
    search: tab.kind === "thread" ? { threadId: tab.threadId } : tab.kind === "conversation" ? {} : { workTab: tab.id },
  };
}

export function conversationDestination(workspaceId: string, identityId: string | undefined,
  home: string, cache: ReadonlyMap<string, WorkspaceTabs> | null, targetId?: string) {
  const saved = identityId && !targetId
    ? cache?.get(layoutKey(workspaceId, identityId, home)) ?? readConversationLayout(workspaceId, identityId, home, !hostedPage())
    : undefined;
  const selected = saved?.tabs.find(tab => tab.id === saved.activeId);
  const { conversationId, search } = selected ? tabLocation(selected) : { conversationId: targetId ?? home, search: {} };
  return {
    to: "/app/workspaces/$workspaceId/conversations/$conversationId" as const,
    params: { workspaceId, conversationId }, search,
    state: identityId ? layoutState(workspaceId, identityId, home) : undefined,
  };
}
