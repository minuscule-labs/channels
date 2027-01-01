import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import type { LocalTerminalSession, LocalTerminalSupport, LocalManagedBrowser, TerminalShare, TerminalShareDecision } from "@minu/channels-control/contracts";
import { ArrowRight, ExternalLink, Globe, Monitor, Plus, RefreshCw, Square, Terminal as TerminalIcon } from "lucide-react";
import { localControl } from "../lib/api";
import { MAX_WORK_TABS, sharedTerminalTab, previewSandbox, SessionListRequests, validatePreviewUrl, workTabTitle, type PreviewWorkTab, type WorkTab, type ThreadWorkTab } from "../lib/work-surfaces";
import type { Pane, ToolTab } from "../lib/workspace-tabs";
import { ErrorNotice } from "./ui/error-notice";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";

const ConversationBrowser = lazy(() => import("./conversation-browser").then(module => ({ default: module.ConversationBrowser })));
const ConversationTerminal = lazy(() => import("./conversation-terminal").then(module => ({ default: module.ConversationTerminal })));

// One session list per owning conversation, even when two different owners
// share the split. Both launchers can target that same owner.
export function ConversationTools({ conversationId, identityId, shareBar, revealShared, ownerName, tabs, opened, launchers, full, openTool, update, visible, renderPanel }: {
  identityId: string; shareBar: HTMLElement | null; revealShared(tab: ToolTab): void;
  conversationId: string; ownerName: string; tabs: ToolTab[]; opened: ReadonlySet<string>; launchers: { element: HTMLElement; side: Pane }[]; full: boolean;
  openTool(tab: ToolTab, side: Pane): void; update(tab: ToolTab): void;
  visible(id: string): boolean; renderPanel(tab: ToolTab, content: ReactNode): ReactNode;
}) {
  const open = (side: Pane, tab: Exclude<WorkTab, ThreadWorkTab>) => openTool({ ...tab, conversationId }, side);
  const [support, setSupport] = useState<LocalTerminalSupport>();
  const [sessions, setSessions] = useState<LocalTerminalSession[]>([]);
  const [browsers, setBrowsers] = useState<LocalManagedBrowser[]>([]);
  const [browserSupport, setBrowserSupport] = useState<LocalTerminalSupport>();
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const sessionLists = useRef(new SessionListRequests());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    sessionLists.current.setActive(true);
    return () => { alive.current = false; sessionLists.current.setActive(false); };
  }, []);
  const [decisionPending, setDecisionPending] = useState(false);
  const [approved, setApproved] = useState<string>();
  const sharing = useQuery({
    queryKey: ["local", "terminal-sharing", identityId, conversationId],
    queryFn: () => localControl.terminalShares(conversationId),
    enabled: launchers.length > 0,
    refetchInterval: query => query.state.status === "error" ? 15_000 : approved ? 400 : 2_500,
    retry: false,
  });
  const shares = sharing.data?.shares ?? [];
  async function decide(share: TerminalShare, decision: TerminalShareDecision) {
    setDecisionPending(true);
    setError(undefined);
    try {
      await localControl.decideTerminalShare(conversationId, share.id, decision);
      if (decision === "approve" && alive.current) setApproved(share.id);
    } catch { if (alive.current) setError("Couldn’t update terminal sharing. Check the current request and try again."); }
    finally {
      if (alive.current) { setDecisionPending(false); void sharing.refetch(); }
    }
  }

  const reopenable = sessions.filter(session => (session.state === "running" || (session.persistent && session.state !== "stopped")) && !opened.has(`terminal:${session.id}`));

  const refreshSessions = useCallback(() => sessionLists.current.load(
    () => localControl.listTerminalSessions(conversationId),
    result => {
      setSessions(result.sessions);
      setSupport(result.support);
      setLoaded(true);
    },
    cause => setError(cause instanceof Error ? cause.message : "Terminals unavailable"),
  ), [conversationId]);
  // Only the browser that approved may reveal once. Background polls must never reopen a dismissed tab.
  useEffect(() => {
    if (!approved) return;
    const request = shares.find(share => share.id === approved);
    if (request?.sessionId) {
      const tab = sharedTerminalTab(conversationId, request.agentName, request.sessionId);
      setApproved(undefined);
      if (launchers.length && !full && !opened.has(tab.id) && !document.hidden) revealShared(tab);
    } else if (!request || !launchers.length) {
      setApproved(undefined);
      if (!request && launchers.length) setError("The shared terminal could not be opened. Check the working folder and agent session.");
    }
  }, [approved, shares, launchers.length, full, opened, revealShared, conversationId]);
  const browserLists = useRef(new SessionListRequests());
  useEffect(() => { browserLists.current.setActive(true); return () => browserLists.current.setActive(false); }, []);
  const refresh = useCallback(() => {
    void refreshSessions();
    void browserLists.current.load(() => localControl.browserRequest<{ sessions: LocalManagedBrowser[]; support: LocalTerminalSupport }>(conversationId, { operation: "list" }),
      result => { setBrowsers(result.sessions); setBrowserSupport(result.support); }, () => undefined);
  }, [refreshSessions, conversationId]);
  const terminalIds = tabs.filter(tab => tab.kind === "terminal").map(tab => tab.sessionId).join(",");
  useEffect(() => { if (terminalIds) void refreshSessions(); }, [terminalIds, refreshSessions]);
  const updateSession = useCallback((next: LocalTerminalSession) => {
    sessionLists.current.invalidate();
    setSessions(current => current.some(session => session.id === next.id)
      ? current.map(session => session.id === next.id ? next : session) : [next, ...current]);
  }, []);

  function terminalTitle(session: LocalTerminalSession) {
    const ordered = [...sessions.filter(item => item.id !== session.id), session].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    return `Terminal ${ordered.findIndex(item => item.id === session.id) + 1}`;
  }
  function openTerminal(side: Pane, session: LocalTerminalSession) {
    open(side, { kind: "terminal", id: `terminal:${session.id}`, sessionId: session.id, title: terminalTitle(session) });
  }
  async function createTerminal(side: Pane, persistent = false) {
    if (pending || full || !loaded || support?.state === "unavailable") return;
    setPending(true); setError(undefined);
    sessionLists.current.invalidate();
    try {
      const session = await localControl.createTerminalSession(conversationId, { cols: 80, rows: 24, persistent });
      if (alive.current) { updateSession(session); openTerminal(side, session); }
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "Terminal could not be created"); }
    finally { if (alive.current) setPending(false); }
  }
  function updateBrowser(next: LocalManagedBrowser) {
    browserLists.current.invalidate();
    const title = next.url.startsWith("http") ? `Browser · ${new URL(next.url).host}` : "Browser";
    const tab = tabs.find(tab => tab.kind === "browser" && tab.sessionId === next.id);
    if (tab && tab.title !== title) update({ ...tab, title });
    setBrowsers(current => current.some(session => session.id === next.id && session.state === next.state) ? current : [...current.filter(session => session.id !== next.id), next]);
  }
  function openBrowser(side: Pane, session: LocalManagedBrowser) { open(side, { kind: "browser", id: `browser:${session.id}`, sessionId: session.id, title: "Browser" }); }
  async function createBrowser(side: Pane) {
    if (pending || full) return;
    setPending(true); setError(undefined); browserLists.current.invalidate();
    try {
      const result = await localControl.browserRequest<{ session: LocalManagedBrowser }>(conversationId, { operation: "create" });
      if (alive.current) { setBrowsers(current => [...current, result.session]); openBrowser(side, result.session); }
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "Managed browser unavailable"); }
    finally { if (alive.current) setPending(false); }
  }
  function createPreview(side: Pane) {
    let number = 1;
    while (tabs.some(tab => tab.kind === "preview" && tab.title === `Preview ${number}`)) number++;
    open(side, { kind: "preview", id: `preview:${crypto.randomUUID()}`, title: `Preview ${number}`, input: "http://localhost:3000", reload: 0 });
  }

  return <>
    {shareBar && launchers.length > 0 ? createPortal(shares.map(share => {
      const tab = share.sessionId && sharedTerminalTab(conversationId, share.agentName, share.sessionId);
      if (tab && visible(tab.id)) return null;
      return <section key={share.id} className="work-toolbar flex-wrap" aria-label={tab ? "Shared terminal" : "Terminal access request"}>
        <TerminalIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <div className="min-w-40 flex-1 text-xs">
          <strong className="break-words">{tab ? `Terminal shared with ${share.agentName}` : `Allow ${share.agentName} to open a terminal?`}</strong>
          <p className="mt-0.5 break-words text-[var(--muted)]">{ownerName} · {tab
            ? "The agent can read output while you type."
            : "The agent can run commands on this computer and read output in the new terminal until you stop sharing."}</p>
        </div>
        {tab ? <>
          <button type="button" className="work-stop" disabled={full && !opened.has(tab.id)} onClick={() => openTool(tab, launchers[0].side)}>Open terminal</button>
          <button type="button" className="work-stop" disabled={decisionPending} onClick={() => void decide(share, "revoke")}>Stop sharing</button>
        </> : approved === share.id ? <span role="status" className="text-xs">Opening terminal…</span> : <>
          <button type="button" className="work-stop" disabled={decisionPending} onClick={() => void decide(share, "deny")}>Deny</button>
          <button type="button" className="button-primary text-xs" disabled={decisionPending || !!approved || full}
            title={full ? "Close a work tab first" : undefined} onClick={() => void decide(share, "approve")}>Allow terminal</button>
        </>}
      </section>;
    }), shareBar) : null}
    {launchers.map(({ element, side }) => createPortal(
      <DropdownMenu onOpenChange={opened => { if (opened) refresh(); }}>
        <DropdownMenuTrigger asChild><button type="button" className="work-chrome-button" aria-label="Add work tab" title="Add work tab"><Plus aria-hidden="true" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="Add work tab">
          <p className="max-w-64 truncate px-3 py-1.5 text-xs text-[var(--muted)]" title={ownerName}>Tools for {ownerName}</p>
          <DropdownMenuItem disabled={pending || full || !loaded || support?.state === "unavailable"} onSelect={() => void createTerminal(side)}><TerminalIcon className="h-4 w-4" />New terminal</DropdownMenuItem>
          <DropdownMenuItem disabled={pending || full || !support?.persistence || support.state === "unavailable"} onSelect={() => void createTerminal(side, true)}><TerminalIcon className="h-4 w-4" />New persistent terminal</DropdownMenuItem>
          <DropdownMenuItem disabled={pending || full || browserSupport?.state === "unavailable"} onSelect={() => void createBrowser(side)}><Globe className="h-4 w-4" />New browser</DropdownMenuItem>
          <DropdownMenuItem disabled={full || pending} onSelect={() => createPreview(side)}><Globe className="h-4 w-4" />New preview</DropdownMenuItem>
          {support?.state === "unavailable" ? <p className="px-3 py-2 text-xs text-[var(--muted)]">{support.message}</p> : null}
          {browsers.filter(session => session.state === "running" && !opened.has(`browser:${session.id}`)).map(session => <DropdownMenuItem key={session.id} disabled={pending || full} onSelect={() => openBrowser(side, session)}>Reopen browser {session.id.slice(-4)}</DropdownMenuItem>)}
          {browserSupport?.state === "unavailable" ? <p className="px-3 py-2 text-xs text-[var(--muted)]">{browserSupport.message}</p> : null}
          {full ? <p className="px-3 py-2 text-xs text-[var(--muted)]">Up to {MAX_WORK_TABS} open tools.</p> : null}
          {reopenable.length ? <>
            <DropdownMenuSeparator />
            <p className="px-3 py-1 text-xs text-[var(--muted)]">Reopen running terminals</p>
            {reopenable.map(session => <DropdownMenuItem key={session.id} aria-label={`Reopen ${terminalTitle(session)}`} disabled={full || pending} onSelect={() => openTerminal(side, session)}>
              <TerminalIcon className="h-4 w-4" />Reopen {terminalTitle(session)}
              <span className="ml-auto text-xs text-[var(--muted)]">{new Date(session.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </DropdownMenuItem>)}
          </> : null}
        </DropdownMenuContent>
      </DropdownMenu>, element, String(side)))}
    {tabs.map(tab => renderPanel(tab, <>
      {tab.kind === "browser" ? <Suspense fallback={<p>Loading managed browser…</p>}><ConversationBrowser conversationId={conversationId} sessionId={tab.sessionId} active={visible(tab.id)} onSession={updateBrowser} /></Suspense>
        : tab.kind === "preview" ? <PreviewTab tab={tab} onChange={next => update({ ...next, conversationId })} />
        : <TerminalTab share={shares.find(s => s.sessionId === tab.sessionId)} stopSharing={share => void decide(share, "revoke")}
          ownerName={ownerName} conversationId={conversationId} session={sessions.find(session => session.id === tab.sessionId)}
          active={visible(tab.id)} loaded={loaded} onSession={updateSession} />}
    </>))}
    {launchers.length && error ? <ErrorNotice className="absolute inset-x-0 top-0 z-10 bg-[var(--panel)] p-3" dismissLabel="Dismiss work pane error" onDismiss={() => setError(undefined)}>{error}</ErrorNotice> : null}
  </>;
}

function TerminalTab({ ownerName, conversationId, session, active, loaded, onSession, share, stopSharing }: {
  share?: TerminalShare; stopSharing(share: TerminalShare): void;
  ownerName: string; conversationId: string; session?: LocalTerminalSession; active: boolean; loaded: boolean; onSession(session: LocalTerminalSession): void;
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
      <span className="work-host min-w-0" title={ownerName}><Monitor aria-hidden="true" /><span className="truncate">Local host · {ownerName}</span></span>
      <span className="work-session-state" role="status" data-state={session?.state}>{session?.state ?? (loaded ? "Unavailable" : "Connecting…")}</span>
      <button type="button" className="work-stop" disabled={pending || !session || (session.state !== "running" && !(session.persistent && session.state !== "stopped"))} onClick={() => void stop()}><Square aria-hidden="true" />Stop</button>
    </div>
    {error ? <ErrorNotice className="px-3 py-2" dismissLabel="Dismiss terminal error" onDismiss={() => setError(undefined)}>{error}</ErrorNotice> : null}
    {share && session?.state !== "stopped" ? <div className="work-footnote flex flex-wrap items-center gap-2">
      <span>{share.agentName} can read terminal output, even when you take control.</span>
      <button type="button" className="work-stop" onClick={() => stopSharing(share)}>Stop sharing</button>
    </div> : null}
    {gap ? <p role="status" className="px-3 py-2 text-xs text-[var(--warning)]">Earlier terminal output is no longer available.</p> : null}
    <div className="min-h-0 flex-1">
      {session ? <Suspense fallback={<p className="p-4 text-sm text-[var(--muted)]">Loading terminal…</p>}>
        <ConversationTerminal conversationId={conversationId} session={session} active={active} share={share} onSession={onSession} onGap={onGap} onError={onError} />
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
