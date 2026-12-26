import type { ConversationLifecycleState, ConversationMetadata, Workspace } from "@minu/channels-core/types";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ArrowUpRight, Search, X } from "lucide-react";
import { createContext, forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { conversations as conversationApi } from "../lib/api";
import { isMacPlatform, MESSAGE_SEARCH_LIMITS, messageSearchRoute, newSearchRun, searchFilterState, type MessageSearchRouteState, type SearchLauncher, searchTitleMatches } from "../lib/search";
import { ConversationSearchResults } from "./conversation-search-results";
import { SearchResultLink } from "./search-result-link";

// When the workspace has tabs, share their header with mobile navigation.
export const WorkspaceHeaderContext = createContext<((header: HTMLElement | null) => void) | undefined>(undefined);

/** Workspace search lives in a modal; only the advanced results route reserves an editor row. */
export const SearchTopBar = forwardRef<SearchLauncher, {
  workspace: Workspace;
  conversations: readonly ConversationMetadata[];
  navigation?: ReactNode;
  workspaceHeader?: HTMLElement | null;
  lifecycle?: ReadonlyMap<string, ConversationLifecycleState>;
  returnHref?: string;
}>(function SearchTopBar({ workspace, conversations, navigation, workspaceHeader, returnHref, lifecycle }, ref) {
  const navigate = useNavigate();
  const router = useRouter();
  const location = useRouterState({ select: state => ({ href: state.location.href, pathname: state.location.pathname, search: state.location.search as Record<string, unknown> }) });
  const onResults = location.pathname === `/app/workspaces/${workspace.id}/search`;
  const route: MessageSearchRouteState = onResults ? messageSearchRoute(location.search) : {};
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(route.q ?? "");
  const [type, setType] = useState<"messages" | "titles" | undefined>(route.type);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<string | undefined>(route.in);
  const [submitted, setSubmitted] = useState<{ workspaceId: string; query: string; scope?: string; run: string }>();
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const navigating = useRef(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!onResults) return;
    setDraft(route.q ?? ""); setScope(route.in); setType(route.type);
  }, [onResults, route.q, route.in, route.type]);
  const workspaceRef = useRef(workspace.id);
  useEffect(() => {
    if (workspaceRef.current === workspace.id) return;
    workspaceRef.current = workspace.id;
    setOpen(false); setSubmitted(undefined);
    if (!onResults) { setDraft(""); setScope(undefined); setType(undefined); }
  }, [workspace.id, onResults]);
  // Also close for a banner/result targeting another message in the same
  // Conversation: that changes the hash or thread selection, not the pathname.
  useEffect(() => { navigating.current = true; setOpen(false); }, [location.href]);
  const launch = useCallback((options?: { conversationId?: string; returnFocus?: HTMLElement | null }) => {
    returnFocus.current = options?.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    navigating.current = false;
    if (onResults) { requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); }); return; }
    setScope(options?.conversationId); setType(options?.conversationId ? "messages" : undefined);
    setSubmitted(undefined);
    setOpen(true);
  }, [onResults]);
  useImperativeHandle(ref, () => ({ open: launch }), [launch]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(isMacPlatform() ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k"
        || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault(); launch();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [launch]);
  const quickSearch = () => {
    clearTimeout(debounce.current);
    setSubmitted({ workspaceId: workspace.id, query: draft.trim(), scope, run: crypto.randomUUID() });
  };
  useEffect(() => {
    if (!open) return;
    debounce.current = setTimeout(quickSearch, 200);
    return () => clearTimeout(debounce.current);
  }, [open, draft, scope, workspace.id]);
  const current = submitted?.workspaceId === workspace.id && submitted.query === draft.trim() && submitted.scope === scope;
  const results = useQuery({
    queryKey: ["message-search-quick", workspace.id, submitted?.scope, submitted?.query, submitted?.run],
    enabled: open && type !== "titles" && current && Boolean(submitted?.query), retry: false, refetchOnWindowFocus: false,
    queryFn: ({ signal }) => conversationApi.searchMessages(workspace.id, { query: submitted!.query, conversationId: submitted?.scope, signal }),
  });
  const titleMatches = searchTitleMatches(conversations, draft, { type, in: scope }, lifecycle, 8);
  const openResult = () => { navigating.current = true; setOpen(false); };
  const scopeName = scope ? conversations.find(conversation => conversation.id === scope)?.name : undefined;
  const label = scope ? `Search in #${scopeName ?? "Conversation"}` : `Search ${workspace.name}`;
  const advanced = () => {
    clearTimeout(debounce.current);
    navigating.current = true; setOpen(false);
    const { in: _scope, type: _type, ...kept } = searchFilterState(route);
    void navigate({ to: "/app/workspaces/$workspaceId/search", params: { workspaceId: workspace.id },
      search: { ...(draft.trim() ? { q: draft.trim() } : {}), ...kept, ...(scope ? { in: scope } : {}), ...(type ? { type } : {}) }, state: newSearchRun() });
  };
  const editor = <form role="search" aria-label="Workspace search" className={`flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md border bg-[var(--panel)] px-2.5 text-sm focus-within:border-[var(--accent)] ${open ? "border-transparent" : "border-[var(--border)]"}`}
    onSubmit={event => { event.preventDefault(); if (open) quickSearch(); else if (draft.trim()) advanced(); }}>
    <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--muted)]" />
    {scope ? <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded bg-[var(--selected)] py-0.5 pl-1.5 pr-0.5 text-xs" data-search-scope={scope}>
      <span className="truncate">in #{scopeName ?? "Conversation"}</span>
      <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        aria-label="Remove Conversation scope" onClick={() => { setScope(undefined); inputRef.current?.focus(); }}><X aria-hidden="true" className="h-3 w-3" /></button>
    </span> : null}
    <input ref={inputRef} type="text" enterKeyHint="search" aria-label={label} placeholder={type === "titles" ? "Search conversation titles" : type === "messages" ? "Search messages and replies" : "Search titles, messages and replies"}
      className="h-9 min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--muted)]" autoComplete="off" spellCheck={false}
      maxLength={MESSAGE_SEARCH_LIMITS.queryChars} value={draft} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Backspace" && !draft && scope) { event.preventDefault(); setScope(undefined); return; }
        if (event.key !== "Escape" || open) return;
        event.preventDefault();
        if (draft !== (route.q ?? "") || scope !== route.in || type !== route.type) { setDraft(route.q ?? ""); setScope(route.in); setType(route.type); return; }
        if (returnHref) router.history.push(returnHref);
        inputRef.current?.blur();
      }} />
  </form>;
  const searchButton = <button type="button" className="header-icon-button" data-workspace-search="launcher" aria-label={`Search ${workspace.name}`} onClick={event => launch({ returnFocus: event.currentTarget })}><Search aria-hidden="true" className="h-4 w-4" /></button>;
  return <>
    {onResults ? <header className="pane-header flex items-center gap-2 border-b border-[var(--border)] bg-[var(--panel-muted)] px-3">
      {navigation}<div className="mx-auto w-full min-w-0 max-w-2xl">{editor}</div>
    </header> : workspaceHeader ? createPortal(<>
      <div className="work-mobile-nav order-first flex min-w-0 items-center gap-2 md:hidden">
        {navigation}<span className="truncate text-sm font-medium">{workspace.name}</span>
      </div>
      <div className="order-last md:hidden">{searchButton}</div>
    </>, workspaceHeader) : <header className="pane-header flex items-center justify-between border-b border-[var(--border)] px-3 md:hidden">
      {navigation}{searchButton}
    </header>}
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/40" />
        <Dialog.Content ref={dialogRef} onKeyDown={event => {
          if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
          const links = [...(dialogRef.current?.querySelectorAll<HTMLAnchorElement>("[data-search-conversation], [data-search-result]") ?? [])];
          if (!links.length) return;
          const index = links.indexOf(document.activeElement as HTMLAnchorElement);
          if (event.target === inputRef.current && event.key === "ArrowDown") { event.preventDefault(); links[0]?.focus(); }
          else if (index >= 0) { event.preventDefault(); links[(index + (event.key === "ArrowDown" ? 1 : links.length - 1)) % links.length]?.focus(); }
        }} aria-describedby={undefined} className="fixed left-1/2 top-[min(12vh,6rem)] z-[70] flex max-h-[80dvh] w-[min(42rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl outline-none"
          onOpenAutoFocus={event => { event.preventDefault(); inputRef.current?.focus(); inputRef.current?.select(); }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (navigating.current) { navigating.current = false; return; }
            const target = returnFocus.current;
            if (target?.isConnected && target.getClientRects().length) target.focus();
            else [...document.querySelectorAll<HTMLElement>('[data-workspace-search]')].find(element => element.getClientRects().length)?.focus();
          }}>
          <Dialog.Title className="sr-only">Search {workspace.name}</Dialog.Title>
          <div className="pane-header flex items-center gap-1 pl-1 pr-2">
            {editor}
            <Dialog.Close className="header-icon-button" aria-label="Close search"><X aria-hidden="true" /></Dialog.Close>
          </div>
          <div className="minu-scroll min-h-0 overflow-y-auto border-t border-[var(--border)] px-2 py-1 [overflow-wrap:anywhere]">
            {!draft.trim() ? <p className="px-3 py-3 text-sm text-[var(--muted)]">{scope ? "Search messages and thread replies here." : `Search in ${workspace.name}`}</p> : <>
              {titleMatches.length || type === "titles" ? <section aria-label="Matching conversation titles">
                <h2 className="px-3 py-2 text-xs font-semibold text-[var(--muted)]">Conversations</h2>
                {titleMatches.length ? <ConversationSearchResults matches={titleMatches} query={draft} onOpen={openResult} />
                  : <p role="status" className="px-3 py-3 text-sm text-[var(--muted)]">No conversation titles match “{draft.trim()}”.</p>}
              </section> : null}
              {type !== "titles" ? <section aria-label="Matching messages">
                <h2 className="px-3 py-2 text-xs font-semibold text-[var(--muted)]">Messages</h2>
                {!current || results.isPending ? <p role="status" className="px-3 py-3 text-sm text-[var(--muted)]">Searching…</p>
                  : results.isError ? <div role="alert" className="px-3 py-3 text-sm">Search failed. Your query is unchanged.<button type="button" className="button-secondary ml-2" onClick={() => void results.refetch()}>Retry</button></div>
                    : !results.data?.items.length ? <p role="status" className="px-3 py-3 text-sm text-[var(--muted)]">No messages match “{draft.trim()}”.</p>
                      : <ol aria-label="Quick search results" className="divide-y divide-[var(--border)]">{results.data.items.slice(0, 8).map(item => <li key={item.id}>
                        <SearchResultLink item={item} query={submitted!.query} onOpen={openResult} />
                      </li>)}</ol>}
              </section> : null}
            </>}
          </div>
          <footer className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-3 py-1.5 text-xs">
            <select aria-label="Search content" className="h-8 min-w-0 cursor-pointer rounded-md bg-transparent px-1 text-[var(--text)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] [field-sizing:content]" value={type ?? "all"}
              onChange={event => setType(event.target.value === "all" ? undefined : event.target.value as "messages" | "titles")}>
              <option value="all">Everything</option><option value="messages">Messages</option><option value="titles">Conversation titles</option>
            </select>
            <span className="hidden text-[var(--muted)] sm:inline">↓ results · Esc to close</span>
            <button type="button" className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 font-medium hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]" onClick={advanced}>Advanced search <ArrowUpRight aria-hidden="true" className="size-3.5" /></button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
});
