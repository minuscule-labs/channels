import {hostedPage} from "../lib/hosted-scope";
import {optionalSessionStorage as sessionStorage} from "../lib/browser-storage";
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ConversationMetadata } from "@minu/channels-core/types";
import type { LocalTerminalSession, LocalTerminalSupport, LocalManagedBrowser } from "@minu/channels-control/contracts";
import { ArrowRight, ExternalLink, Globe, MessageSquare, Monitor, Pin, PinOff, Plus, RefreshCw, Square, Terminal as TerminalIcon, X } from "lucide-react";
import { localControl } from "../lib/api";
import { adjacentWorkTab, closeWorkTab, MAX_WORK_TABS, openWorkTab, previewSandbox, reconcileWorkTabs, restoreWorkTabs, selectWorkTab, SessionListRequests, validatePreviewUrl, workTabTitle,
  mergePinnedThreadTabs, type ThreadWorkTab, type PreviewWorkTab, type WorkTab, type WorkTabsState } from "../lib/work-surfaces";
import { MAX_PINNED_THREADS, readThreadPins, subscribeThreadPins, threadPinsKey, writeThreadPin } from "../lib/thread-tab-pins";
import { useInboxQuery } from "../lib/inbox";
import { ThreadWorkTabContent, ThreadWorkTabLabel } from "./thread-work-tab";
import { ErrorNotice } from "./ui/error-notice";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";

const ConversationBrowser = lazy(() => import("./conversation-browser").then(module => ({ default: module.ConversationBrowser })));
const ConversationTerminal = lazy(() => import("./conversation-terminal").then(module => ({ default: module.ConversationTerminal })));

export function ConversationWorkPane({ workspaceId, identityId, conversationId, onClose, threadToOpen, onThreadRequestHandled, onActiveThreadChange, renderThread, onOpenThreadInMain }: {
  workspaceId: string; identityId: string; conversationId: string; onClose(): void;
  threadToOpen?: { tab: ThreadWorkTab; requestId: string };
  onThreadRequestHandled(requestId: string): void;
  onActiveThreadChange(threadId: string | null): void;
  renderThread(thread: ConversationMetadata, active: boolean, close: () => void, actions: ReactNode): ReactNode;
  onOpenThreadInMain(threadId: string): void;
}) {
  const nativeSurfaces = !hostedPage();
  const pinKey = threadPinsKey(workspaceId, identityId);
  const [pins, setPins] = useState(() => readThreadPins(pinKey));
  const storageKey = `minu.work-tabs.v2.${workspaceId}.${identityId}.${conversationId}`;
  const [work, setWork] = useState<WorkTabsState>(() => {
    let restored: WorkTabsState = { tabs: [] };
    try { restored = restoreWorkTabs(sessionStorage.getItem(storageKey), window.location.hostname); } catch {}
    if (!nativeSurfaces) {
      const tabs = restored.tabs.filter(tab => tab.kind === "thread");
      restored = { tabs, activeId: tabs.some(tab => tab.id === restored.activeId) ? restored.activeId : tabs[0]?.id };
    }
    return mergePinnedThreadTabs(restored, readThreadPins(pinKey), conversationId);
  });
  const inbox = useInboxQuery(identityId);
  const unread = new Map((inbox.data ?? []).map(item => [item.conversationId, item.count]));
  const [support, setSupport] = useState<LocalTerminalSupport>();
  const [sessions, setSessions] = useState<LocalTerminalSession[]>([]);
  const [browsers, setBrowsers] = useState<LocalManagedBrowser[]>([]);
  const [browserSupport, setBrowserSupport] = useState<LocalTerminalSupport>();
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const prefix = useId();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<string | undefined>(undefined);
  const sessionLists = useRef(new SessionListRequests());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    sessionLists.current.setActive(true);
    return () => { alive.current = false; sessionLists.current.setActive(false); };
  }, []);
  const full = work.tabs.length >= MAX_WORK_TABS;
  const activeThreadId = work.tabs.find(tab => tab.id === work.activeId && tab.kind === "thread") as ThreadWorkTab | undefined;
  useEffect(() => { onActiveThreadChange(activeThreadId?.threadId ?? null); }, [activeThreadId?.threadId, onActiveThreadChange]);
  useEffect(() => () => onActiveThreadChange(null), [onActiveThreadChange]);
  useEffect(() => subscribeThreadPins(pinKey, next => { setPins(next); setWork(current => mergePinnedThreadTabs(current, next, conversationId)); }), [pinKey, conversationId]);
  useEffect(() => {
    if (!threadToOpen || threadToOpen.tab.threadId === conversationId) return;
    if (work.tabs.length >= MAX_WORK_TABS && !work.tabs.some(tab => tab.id === threadToOpen.tab.id)) setError(`Up to ${MAX_WORK_TABS} open tabs. Close a tab and try again.`);
    else { focusTarget.current = threadToOpen.tab.id; setWork(current => openWorkTab(current, threadToOpen.tab)); }
    onThreadRequestHandled(threadToOpen.requestId);
  }, [threadToOpen?.requestId, conversationId, onThreadRequestHandled]);
  const reopenable = sessions.filter(session => (session.state === "running" || (session.persistent && session.state !== "stopped")) && !work.tabs.some(tab => tab.kind === "terminal" && tab.sessionId === session.id));

  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify(work)); } catch { /* Storage-disabled sessions still work in memory. */ }
  }, [storageKey, work]);
  useEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = undefined;
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const button = target === "add" ? addButton.current : buttons.current.get(target);
      button?.focus();
      button?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [work.activeId, work.tabs.length]);

  const refreshSessions = useCallback(() => nativeSurfaces ? sessionLists.current.load(
    () => localControl.listTerminalSessions(conversationId),
    result => {
      setSessions(result.sessions);
      setSupport(result.support);
      setLoaded(true);
      setWork(current => reconcileWorkTabs(current, result.sessions));
    },
    cause => setError(cause instanceof Error ? cause.message : "Terminals unavailable"),
  ) : undefined, [conversationId, nativeSurfaces]);
  const browserLists = useRef(new SessionListRequests());
  useEffect(() => { browserLists.current.setActive(true); return () => browserLists.current.setActive(false); }, []);
  const refresh = useCallback(() => {
    if (!nativeSurfaces) return;
    void refreshSessions();
    void browserLists.current.load(() => localControl.browserRequest<{ sessions: LocalManagedBrowser[]; support: LocalTerminalSupport }>(conversationId, { operation: "list" }),
      result => { setBrowsers(result.sessions); setBrowserSupport(result.support); }, () => undefined);
  }, [refreshSessions, conversationId, nativeSurfaces]);
  useEffect(refresh, [refresh]);
  const updateSession = useCallback((next: LocalTerminalSession) => {
    sessionLists.current.invalidate();
    setSessions(current => current.some(session => session.id === next.id)
      ? current.map(session => session.id === next.id ? next : session) : [next, ...current]);
  }, []);

  function activate(id: string) {
    const tab = work.tabs.find(tab => tab.id === id);
    onActiveThreadChange(tab?.kind === "thread" ? tab.threadId : null);
    focusTarget.current = id;
    setWork(current => selectWorkTab(current, id));
  }
  function open(tab: WorkTab) {
    focusTarget.current = tab.id;
    setWork(current => openWorkTab(current, tab));
  }
  function close(id: string) {
    const tab = work.tabs.find(tab => tab.id === id);
    if (tab?.kind === "thread" && pins.some(pin => pin.threadId === tab.threadId)) writeThreadPin(pinKey, tab, false);
    const next = closeWorkTab(work, id);
    const active = next.tabs.find(tab => tab.id === next.activeId);
    onActiveThreadChange(active?.kind === "thread" ? active.threadId : null);
    focusTarget.current = next.activeId ?? "add";
    setWork(next);
  }
  const updateThreadTitle = useCallback((id: string, title: string) => setWork(current => current.tabs.some(tab => tab.id === id && tab.title !== title)
    ? { ...current, tabs: current.tabs.map(tab => tab.id === id ? { ...tab, title } : tab) } : current), []);
  function pin(tab: ThreadWorkTab) {
    const pinned = pins.some(pin => pin.threadId === tab.threadId);
    if (!pinned && pins.length >= MAX_PINNED_THREADS) { setError(`Up to ${MAX_PINNED_THREADS} pinned threads.`); return; }
    if (!writeThreadPin(pinKey, tab, !pinned)) setError("Pinned tabs work for this session, but browser storage is unavailable for saving them.");
  }
  function terminalTitle(session: LocalTerminalSession) {
    const ordered = [...sessions.filter(item => item.id !== session.id), session].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    return `Terminal ${ordered.findIndex(item => item.id === session.id) + 1}`;
  }
  function openTerminal(session: LocalTerminalSession) {
    open({ kind: "terminal", id: `terminal:${session.id}`, sessionId: session.id, title: terminalTitle(session) });
  }
  async function createTerminal(persistent = false) {
    if (!nativeSurfaces || pending || full || !loaded || support?.state === "unavailable") return;
    setPending(true); setError(undefined);
    sessionLists.current.invalidate();
    try {
      const session = await localControl.createTerminalSession(conversationId, { cols: 80, rows: 24, persistent });
      if (alive.current) { updateSession(session); openTerminal(session); }
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "Terminal could not be created"); }
    finally { if (alive.current) setPending(false); }
  }
  const updateBrowser = useCallback((next: LocalManagedBrowser) => {
    browserLists.current.invalidate();
    const title = next.url.startsWith("http") ? `Browser · ${new URL(next.url).host}` : "Browser";
    setWork(current => current.tabs.some(tab => tab.kind === "browser" && tab.sessionId === next.id && tab.title !== title)
      ? { ...current, tabs: current.tabs.map(tab => tab.kind === "browser" && tab.sessionId === next.id ? { ...tab, title } : tab) } : current);
    setBrowsers(current => current.some(session => session.id === next.id && session.state === next.state) ? current : [...current.filter(session => session.id !== next.id), next]);
  }, []);
  function openBrowser(session: LocalManagedBrowser) { open({ kind: "browser", id: `browser:${session.id}`, sessionId: session.id, title: "Browser" }); }
  async function createBrowser() {
    if (!nativeSurfaces || pending || full) return;
    setPending(true); setError(undefined); browserLists.current.invalidate();
    try {
      const result = await localControl.browserRequest<{ session: LocalManagedBrowser }>(conversationId, { operation: "create" });
      if (alive.current) { setBrowsers(current => [...current, result.session]); openBrowser(result.session); }
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "Managed browser unavailable"); }
    finally { if (alive.current) setPending(false); }
  }
  function createPreview() {
    if (!nativeSurfaces) return;
    let number = 1;
    while (work.tabs.some(tab => tab.kind === "preview" && tab.title === `Preview ${number}`)) number++;
    open({ kind: "preview", id: `preview:${crypto.randomUUID()}`, title: `Preview ${number}`, input: "http://localhost:3000", reload: 0 });
  }
  function updatePreview(next: PreviewWorkTab) {
    setWork(current => ({ ...current, tabs: current.tabs.map(tab => tab.id === next.id ? next : tab) }));
  }

  return <aside className="work-pane" aria-label="Conversation work pane">
    <header className="work-tabs-header pane-header">
      <div className="work-tab-strip" role="tablist" aria-label="Work tabs" aria-orientation="horizontal">
        {work.tabs.map(tab => {
          const selected = tab.id === work.activeId;
          const title = workTabTitle(tab);
          return <div key={tab.id} role="presentation" className="work-tab" data-selected={selected}>
            <button type="button" role="tab" id={`${prefix}-tab-${tab.id}`} aria-controls={`${prefix}-panel-${tab.id}`}
              aria-selected={selected} aria-label={title} tabIndex={selected ? 0 : -1} title={title}
              ref={node => { if (node) buttons.current.set(tab.id, node); else buttons.current.delete(tab.id); }}
              className="work-tab-select" onClick={() => activate(tab.id)} onKeyDown={event => {
                const next = adjacentWorkTab(work, event.key);
                if (next) { event.preventDefault(); activate(next); }
                else if (event.key === "Delete") { event.preventDefault(); close(tab.id); }
              }}>
              {tab.kind === "terminal" ? <TerminalIcon aria-hidden="true" /> : tab.kind === "thread" ? <MessageSquare aria-hidden="true" /> : <Globe aria-hidden="true" />}
              {tab.kind === "thread" ? <ThreadWorkTabLabel tab={tab} workspaceId={workspaceId} unread={unread.get(tab.threadId)} onTitle={updateThreadTitle} /> : <span>{title}</span>}
              {tab.kind === "thread" && pins.some(pin => pin.threadId === tab.threadId) ? <Pin aria-label="Pinned thread" className="!h-3 !w-3" /> : null}
            </button>
            <button type="button" className="work-tab-close" aria-label={`Close ${title}`} title="Close tab (Delete)"
              tabIndex={selected ? 0 : -1} onClick={() => close(tab.id)}><X aria-hidden="true" /></button>
          </div>;
        })}
      </div>
      {nativeSurfaces || pins.some(pin => !work.tabs.some(tab => tab.id === pin.id) && pin.threadId !== conversationId) ? <DropdownMenu onOpenChange={opened => { if (opened) refresh(); }}>
        <DropdownMenuTrigger asChild><button ref={addButton} type="button" className="work-chrome-button" aria-label="Add work tab" title="Add work tab"><Plus aria-hidden="true" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="Add work tab">
          {nativeSurfaces ? <><DropdownMenuItem disabled={pending || full || !loaded || support?.state === "unavailable"} onSelect={() => void createTerminal()}><TerminalIcon className="h-4 w-4" />New terminal</DropdownMenuItem>
          <DropdownMenuItem disabled={pending || full || !support?.persistence || support.state === "unavailable"} onSelect={() => void createTerminal(true)}><TerminalIcon className="h-4 w-4" />New persistent terminal</DropdownMenuItem>
          <DropdownMenuItem disabled={pending || full || browserSupport?.state === "unavailable"} onSelect={() => void createBrowser()}><Globe className="h-4 w-4" />New browser</DropdownMenuItem>
          <DropdownMenuItem disabled={full || pending} onSelect={createPreview}><Globe className="h-4 w-4" />New preview</DropdownMenuItem></> : null}
          {pins.filter(pin => !work.tabs.some(tab => tab.id === pin.id) && pin.threadId !== conversationId).map(pin => <DropdownMenuItem key={pin.id} disabled={full} onSelect={() => open(pin)}><MessageSquare className="h-4 w-4" />Reopen pinned thread</DropdownMenuItem>)}
          {browsers.filter(session => session.state === "running" && !work.tabs.some(tab => tab.kind === "browser" && tab.sessionId === session.id)).map(session => <DropdownMenuItem key={session.id} disabled={pending || full} onSelect={() => openBrowser(session)}>Reopen browser {session.id.slice(-4)}</DropdownMenuItem>)}
          {browserSupport?.state === "unavailable" ? <p className="px-3 py-2 text-xs text-[var(--muted)]">{browserSupport.message}</p> : null}
          {full ? <p className="px-3 py-2 text-xs text-[var(--muted)]">Up to {MAX_WORK_TABS} open tabs.</p> : null}
          {reopenable.length ? <>
            <DropdownMenuSeparator />
            <p className="px-3 py-1 text-xs text-[var(--muted)]">Reopen running terminals</p>
            {reopenable.map(session => <DropdownMenuItem key={session.id} aria-label={`Reopen ${terminalTitle(session)}`} disabled={full || pending} onSelect={() => openTerminal(session)}>
              <TerminalIcon className="h-4 w-4" />Reopen {terminalTitle(session)}
              <span className="ml-auto text-xs text-[var(--muted)]">{new Date(session.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </DropdownMenuItem>)}
          </> : null}
        </DropdownMenuContent>
      </DropdownMenu> : null}
      <button type="button" className="work-chrome-button" aria-label="Close work pane" title="Hide work pane" onClick={onClose}><X aria-hidden="true" /></button>
    </header>
    {error ? <ErrorNotice className="border-b border-[var(--border)] px-3 py-2" dismissLabel="Dismiss work pane error" onDismiss={() => setError(undefined)}>{error}</ErrorNotice> : null}
    {support?.state === "unavailable" ? <p role="status" className="px-3 py-2 text-xs text-[var(--muted)]">{support.message}</p> : null}
    {!work.tabs.length ? <div className="work-empty">
      <Monitor aria-hidden="true" className="h-7 w-7" /><p>Work beside this Conversation</p>
      <span>{nativeSurfaces ? "Open a thread in a tab, or use + for a browser, terminal or app preview." : "Open a thread in a tab from this Conversation."}</span>
      {nativeSurfaces ? <span>Closing a terminal tab leaves it running. Reopen it from +.</span> : null}
    </div> : null}
    {work.tabs.map(tab => <section key={tab.id} role="tabpanel" id={`${prefix}-panel-${tab.id}`} aria-labelledby={`${prefix}-tab-${tab.id}`}
      hidden={work.activeId !== tab.id} className="work-tab-panel">
      {tab.kind === "thread" ? <ThreadWorkTabContent tab={tab} workspaceId={workspaceId} active={tab.id === work.activeId}
        render={(thread, active) => renderThread(thread, active, () => close(tab.id), <>
          <button data-thread-navigation type="button" className="work-chrome-button" aria-pressed={pins.some(pin => pin.threadId === tab.threadId)}
            aria-label={pins.some(pin => pin.threadId === tab.threadId) ? "Unpin thread across conversations" : "Pin thread across conversations"}
            title={pins.some(pin => pin.threadId === tab.threadId) ? "Unpin thread" : "Pin thread across conversations"} onClick={() => pin(tab)}>{pins.some(pin => pin.threadId === tab.threadId) ? <PinOff /> : <Pin />}</button>
          <button data-thread-navigation type="button" className="work-chrome-button" aria-label="Open in main view" title="Open in main view" onClick={() => onOpenThreadInMain(tab.threadId)}><ExternalLink /></button>
        </>)} /> : tab.kind === "browser" ? <Suspense fallback={<p>Loading managed browser…</p>}><ConversationBrowser conversationId={conversationId} sessionId={tab.sessionId} active={tab.id === work.activeId} onSession={updateBrowser} /></Suspense>
        : tab.kind === "preview" ? <PreviewTab tab={tab} onChange={updatePreview} />
        : <TerminalTab conversationId={conversationId} session={sessions.find(session => session.id === tab.sessionId)}
          active={tab.id === work.activeId} loaded={loaded} onSession={updateSession} />}
    </section>)}
  </aside>;
}

function TerminalTab({ conversationId, session, active, loaded, onSession }: {
  conversationId: string; session?: LocalTerminalSession; active: boolean; loaded: boolean; onSession(session: LocalTerminalSession): void;
}) {
  const [pending, setPending] = useState(false);
  const [gap, setGap] = useState(false);
  const [error, setError] = useState<string>();
  const onGap = useCallback(() => setGap(true), []);
  const onError = useCallback((message: string) => setError(message), []);
  async function stop() {
    if (!session || pending) return;
    setPending(true); setError(undefined);
    try { onSession(await localControl.stopTerminalSession(conversationId, session.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Terminal could not be stopped"); }
    finally { setPending(false); }
  }
  return <>
    <div className="work-toolbar">
      <span className="work-host"><Monitor aria-hidden="true" />Local host</span>
      <span className="work-session-state" role="status" data-state={session?.state}>{session?.state ?? (loaded ? "Unavailable" : "Connecting…")}</span>
      <button type="button" className="work-stop" disabled={pending || !session || (session.state !== "running" && !(session.persistent && session.state !== "stopped"))} onClick={() => void stop()}><Square aria-hidden="true" />Stop</button>
    </div>
    {error ? <ErrorNotice className="px-3 py-2" dismissLabel="Dismiss terminal error" onDismiss={() => setError(undefined)}>{error}</ErrorNotice> : null}
    {gap ? <p role="status" className="px-3 py-2 text-xs text-[var(--warning)]">Earlier terminal output is no longer available.</p> : null}
    <div className="min-h-0 flex-1">
      {session ? <Suspense fallback={<p className="p-4 text-sm text-[var(--muted)]">Loading terminal…</p>}>
        <ConversationTerminal conversationId={conversationId} session={session} active={active} onSession={onSession} onGap={onGap} onError={onError} />
      </Suspense> : <p className="p-4 text-sm text-[var(--muted)]">{loaded ? "This session is unavailable. Choose a running terminal from +." : "Connecting to the local host…"}</p>}
    </div>
    <p className="work-footnote">Closing this tab detaches. Use Stop to end the process.</p>
  </>;
}

function PreviewTab({ tab, onChange }: { tab: PreviewWorkTab; onChange(tab: PreviewWorkTab): void }) {
  const supported = "credentialless" in HTMLIFrameElement.prototype;
  const validation = validatePreviewUrl(tab.input, window.location.hostname);
  const admitted = tab.url ? validatePreviewUrl(tab.url, window.location.hostname).url : undefined;
  function navigate() {
    if (supported && validation.url) onChange({ ...tab, url: validation.url, reload: tab.reload + 1 });
  }
  return <>
    <form className="work-toolbar" onSubmit={event => { event.preventDefault(); navigate(); }}>
      <div className="work-address"><Globe aria-hidden="true" /><input aria-label="Preview URL" maxLength={4_096} value={tab.input}
        onChange={event => onChange({ ...tab, input: event.target.value })} autoComplete="off" spellCheck={false} />
        <button type="submit" className="work-chrome-button" aria-label="Open preview" disabled={!validation.url || !supported}><ArrowRight aria-hidden="true" /></button>
      </div>
      <button type="button" className="work-chrome-button" aria-label="Reload preview" disabled={!admitted || !supported} onClick={() => onChange({ ...tab, reload: tab.reload + 1 })}><RefreshCw aria-hidden="true" /></button>
      <button type="button" className="work-chrome-button" aria-label="Open preview externally" disabled={!validation.url}
        onClick={() => validation.url && window.open(validation.url, "_blank", "noopener,noreferrer")}><ExternalLink aria-hidden="true" /></button>
    </form>
    {validation.error ? <p role="alert" className="px-3 py-2 text-xs text-[var(--danger)]">{validation.error}</p> : null}
    <p role="status" className="work-footnote">{supported ? "Embedded preview · separate cookies and temporary storage. Browser HTTP authentication may still apply. Some sites require external open."
      : "Embedded preview requires credentialless frames. Use Open preview externally."}</p>
    {admitted && supported ? <iframe {...{ credentialless: "" }} key={`${admitted}:${tab.reload}`} title={`App preview: ${workTabTitle(tab)}`} src={admitted}
      sandbox={previewSandbox(admitted, window.location.hostname)} referrerPolicy="no-referrer" className="min-h-0 flex-1 border-0 bg-white" />
      : <div className="work-empty"><Globe aria-hidden="true" className="h-7 w-7" /><p>Open a page</p><span>Enter an HTTPS site or a loopback app URL. Sites that refuse framing may need external open.</span></div>}
  </>;
}
