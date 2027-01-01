import type { LocalTerminalSession } from "@minu/channels-control/contracts";

export function sharedTerminalTab(conversationId: string, agentName: string, sessionId: string) {
  return { kind: "terminal" as const, id: `terminal:${sessionId}`, conversationId, sessionId, title: `Terminal · ${agentName}` };
}

export function attachedTerminalCursor(previous: { epoch: string; after: number }, epoch: string) {
  return { epoch, after: previous.epoch === epoch ? previous.after : 0 };
}

export function validatePreviewUrl(value: string, crewHostname?: string): { url?: string; error?: string } {
  let parsed: URL;
  try { parsed = new URL(value.trim()); } catch { return { error: "Enter a valid preview URL." }; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { error: "Preview URLs must use HTTP or HTTPS." };
  if (parsed.username || parsed.password) return { error: "Preview URLs cannot include credentials." };
  const hostname = parsed.hostname.toLowerCase();
  const local = isLoopbackPreviewHost(hostname);
  if (!local && parsed.protocol !== "https:") return { error: "Remote previews must use HTTPS." };
  if (crewHostname && hostname === crewHostname.toLowerCase()) return { error: "Preview must use a different local hostname from Crew." };
  if (local) parsed.hash = "";
  return { url: parsed.href };
}

function isLoopbackPreviewHost(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

/** Remote origin storage is safe only with Crew's response-level anti-embedding boundary. */
export function previewSandbox(value: string, crewHostname: string): string | undefined {
  const admitted = validatePreviewUrl(value, crewHostname).url;
  if (!admitted) return undefined;
  const base = "allow-forms allow-modals allow-scripts";
  return isLoopbackPreviewHost(new URL(admitted).hostname) ? base : `${base} allow-same-origin`;
}

export function preferredTerminalSession(sessions: readonly LocalTerminalSession[]): LocalTerminalSession | undefined {
  return [...sessions].sort((left, right) => {
    const running = Number(right.state === "running") - Number(left.state === "running");
    return running || right.createdAt.localeCompare(left.createdAt);
  })[0];
}

export const MAX_WORK_TABS = 12;
export interface TerminalWorkTab { kind: "terminal"; id: string; sessionId: string; title: string }
export interface PreviewWorkTab { kind: "preview"; id: string; title: string; input: string; url?: string; reload: number }
export interface BrowserWorkTab { kind: "browser"; id: string; sessionId: string; title: string }
export interface ThreadWorkTab { kind: "thread"; id: string; threadId: string; parentConversationId: string; title: string }
export type WorkTab = TerminalWorkTab | PreviewWorkTab | BrowserWorkTab | ThreadWorkTab;
export interface WorkTabsState { tabs: WorkTab[]; activeId?: string }

export function openWorkTab(state: WorkTabsState, tab: WorkTab): WorkTabsState {
  const existing = state.tabs.find(item => item.id === tab.id
    || (item.kind === "thread" && tab.kind === "thread" && item.threadId === tab.threadId)
    || ((item.kind === "terminal" || item.kind === "browser") && tab.kind === item.kind && item.sessionId === tab.sessionId));
  if (existing) return { ...state, activeId: existing.id };
  if (state.tabs.length >= MAX_WORK_TABS) return state;
  return { tabs: [...state.tabs, tab], activeId: tab.id };
}

export function selectWorkTab(state: WorkTabsState, id: string): WorkTabsState {
  return state.tabs.some(tab => tab.id === id) ? { ...state, activeId: id } : state;
}

export function mergePinnedThreadTabs(state: WorkTabsState, pins: readonly ThreadWorkTab[], conversationId: string): WorkTabsState {
  const allowed = pins.filter(tab => tab.threadId !== conversationId);
  const ids = new Set(allowed.map(tab => tab.id));
  const tabs = [...allowed.map(pin => state.tabs.find(tab => tab.id === pin.id) ?? pin),
    ...state.tabs.filter(tab => !ids.has(tab.id) && !(tab.kind === "thread" && tab.threadId === conversationId))].slice(0, MAX_WORK_TABS);
  return { tabs, activeId: tabs.some(tab => tab.id === state.activeId) ? state.activeId : tabs[0]?.id };
}

/** Closing only removes a frontend attachment; this model never sends Stop. */
export function closeWorkTab(state: WorkTabsState, id: string): WorkTabsState {
  const index = state.tabs.findIndex(tab => tab.id === id);
  if (index < 0) return state;
  const tabs = state.tabs.filter(tab => tab.id !== id);
  return { tabs, activeId: state.activeId === id ? (tabs[index] ?? tabs[index - 1])?.id : state.activeId };
}

/** Reconnect removes stale attachments but never resurrects deliberately closed tabs. */
export function reconcileWorkTabs(state: WorkTabsState, sessions: readonly LocalTerminalSession[]): WorkTabsState {
  return state.tabs.reduce((current, tab) => tab.kind === "terminal" && !sessions.some(session => session.id === tab.sessionId)
    ? closeWorkTab(current, tab.id) : current, state);
}

export function workTabTitle(tab: WorkTab): string {
  if (tab.kind === "preview" && tab.url) {
    const url = new URL(tab.url);
    if (!isLoopbackPreviewHost(url.hostname)) return url.host;
    const page = url.pathname.split("/").filter(Boolean).at(-1);
    return page ? `${page} · ${url.host}` : url.host;
  }
  return tab.title;
}

export function adjacentWorkTab(state: { tabs: { id: string }[]; activeId?: string }, key: string): string | undefined {
  if (!state.tabs.length) return undefined;
  const index = Math.max(0, state.tabs.findIndex(tab => tab.id === state.activeId));
  if (key === "Home") return state.tabs[0]?.id;
  if (key === "End") return state.tabs.at(-1)?.id;
  if (key === "ArrowRight") return state.tabs[(index + 1) % state.tabs.length]?.id;
  if (key === "ArrowLeft") return state.tabs[(index + state.tabs.length - 1) % state.tabs.length]?.id;
  return undefined;
}

/** Session storage is untrusted; re-admit every committed preview URL on restore. */
export function restoreWorkTabs(raw: string | null, crewHostname: string): WorkTabsState {
  const empty: WorkTabsState = { tabs: [] };
  if (!raw || raw.length > 128 * 1024) return empty;
  try {
    const parsed = JSON.parse(raw) as { tabs?: unknown; activeId?: unknown };
    if (!parsed || !Array.isArray(parsed.tabs)) return empty;
    let state = empty;
    for (const value of parsed.tabs.slice(0, MAX_WORK_TABS)) {
      const tab = decodeWorkTab(value, crewHostname);
      if (tab) state = openWorkTab(state, tab);
    }
    return typeof parsed.activeId === "string" ? selectWorkTab(state, parsed.activeId) : state;
  } catch { return empty; }
}

export function decodeWorkTab(value: unknown, crewHostname: string): WorkTab | undefined {
  if (!value || typeof value !== "object") return;
  const tab = value as Record<string, unknown>;
  if (tab.kind === "thread") return decodeThreadWorkTab(tab);
  if (typeof tab.id !== "string" || !/^[\w:-]{1,160}$/.test(tab.id) || typeof tab.title !== "string") return;
  const common = { id: tab.id, title: tab.title.slice(0, 80) };
  if ((tab.kind === "terminal" || tab.kind === "browser") && typeof tab.sessionId === "string" && /^[\w-]{1,160}$/.test(tab.sessionId)) {
    return { ...common, kind: tab.kind, sessionId: tab.sessionId };
  }
  if (tab.kind === "preview" && typeof tab.input === "string") {
    const url = typeof tab.url === "string" ? validatePreviewUrl(tab.url, crewHostname).url : undefined;
    return { ...common, kind: "preview", input: tab.input.slice(0, 4_096), url, reload: 0 };
  }
}

/** Stored references never establish access; the view validates live metadata. */
export function decodeThreadWorkTab(value: unknown): ThreadWorkTab | undefined {
  if (!value || typeof value !== "object") return;
  const tab = value as Record<string, unknown>;
  if (tab.kind !== "thread" || typeof tab.threadId !== "string" || typeof tab.parentConversationId !== "string"
    || !/^[\w-]{1,160}$/.test(tab.threadId) || !/^[\w-]{1,160}$/.test(tab.parentConversationId) || tab.threadId === tab.parentConversationId) return;
  return { kind: "thread", id: `thread:${tab.threadId}`, threadId: tab.threadId, parentConversationId: tab.parentConversationId, title: "Thread" };
}

/** Publish only the latest list, unless a session event/mutation or unmount invalidated it. */
export class SessionListRequests {
  private revision = 0;
  private active = false;

  setActive(active: boolean): void {
    this.active = active;
    this.invalidate(); // A later mount must not revive requests from an earlier lifetime.
  }

  invalidate(): void { this.revision++; }

  async load<T>(request: () => Promise<T>, apply: (result: T) => void, failed: (cause: unknown) => void): Promise<void> {
    if (!this.active) return;
    const revision = ++this.revision;
    const current = () => this.active && revision === this.revision;
    try {
      const result = await request();
      if (current()) apply(result);
    } catch (cause) {
      if (current()) failed(cause);
    }
  }
}
