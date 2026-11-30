import type { ConversationMetadata, Workspace } from "@minu/channels-core/types";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { MESSAGE_SEARCH_LIMITS, messageSearchRoute, newSearchRun, searchFilterState, type MessageSearchRouteState, type SearchLauncher } from "../lib/search";

/** Persistent app-bar search: the only message-search query editor. Edits a draft; Enter submits to the results route. */
export const SearchTopBar = forwardRef<SearchLauncher, {
  workspace: Workspace;
  conversations: readonly ConversationMetadata[];
  navigation?: ReactNode;
  /** Last non-search location, used when Escape leaves the results view. */
  returnHref?: string;
}>(function SearchTopBar({ workspace, conversations, navigation, returnHref }, ref) {
  const navigate = useNavigate();
  const router = useRouter();
  const location = useRouterState({ select: state => ({ pathname: state.location.pathname, search: state.location.search as Record<string, unknown> }) });
  const onResults = location.pathname === `/app/workspaces/${workspace.id}/search`;
  const route: MessageSearchRouteState = onResults ? messageSearchRoute(location.search) : {};
  const [draft, setDraft] = useState(route.q ?? "");
  const [scope, setScope] = useState<string | undefined>(route.in);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!onResults) return;
    setDraft(route.q ?? "");
    setScope(route.in);
  }, [onResults, route.q, route.in]);
  // A Workspace switch never carries the previous Workspace's query or scope.
  const workspaceRef = useRef(workspace.id);
  useEffect(() => {
    if (workspaceRef.current === workspace.id) return;
    workspaceRef.current = workspace.id;
    if (!onResults) { setDraft(""); setScope(undefined); }
  }, [workspace.id, onResults]);
  useImperativeHandle(ref, () => ({
    open(options) {
      returnFocus.current = options?.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setScope(options?.conversationId);
      requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
    },
  }), []);
  const scopeName = scope ? conversations.find(conversation => conversation.id === scope)?.name : undefined;
  const label = scope ? `Search in #${scopeName ?? "Conversation"}` : `Search ${workspace.name}`;
  const submit = () => {
    const q = draft.trim();
    if (!q) return;
    // A new query from the results view keeps the applied From/When filters; In follows the chip. Elsewhere it starts unfiltered.
    // Each submission is a new history entry with a new run, so re-submitting identical text and filters fetches fresh results.
    const { in: _scope, ...kept } = searchFilterState(route);
    void navigate({ to: "/app/workspaces/$workspaceId/search", params: { workspaceId: workspace.id }, search: { q, ...kept, ...(scope ? { in: scope } : {}) },
      state: newSearchRun() });
  };
  return <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--panel-muted)] px-3">
    {navigation}
    <form role="search" aria-label="Message search" className="mx-auto flex h-8 w-full min-w-0 max-w-2xl items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--panel)] px-2.5 text-sm focus-within:border-[var(--accent)]"
      onSubmit={event => { event.preventDefault(); submit(); }}>
      <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--muted)]" />
      {scope ? <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded bg-[var(--selected)] py-0.5 pl-1.5 pr-0.5 text-xs" data-search-scope={scope}>
        <span className="truncate">in #{scopeName ?? "Conversation"}</span>
        <button type="button" className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          aria-label="Remove Conversation scope" onClick={() => { setScope(undefined); inputRef.current?.focus(); }}><X aria-hidden="true" className="h-3 w-3" /></button>
      </span> : null}
      <input ref={inputRef} type="text" enterKeyHint="search" aria-label={label} placeholder={scope ? "Search messages and replies" : `Search ${workspace.name}`}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--muted)]" autoComplete="off" spellCheck={false}
        maxLength={MESSAGE_SEARCH_LIMITS.queryChars} value={draft} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Backspace" && !draft && scope) { event.preventDefault(); setScope(undefined); return; }
          if (event.key !== "Escape") return;
          event.preventDefault();
          if (onResults) {
            if (draft !== (route.q ?? "") || scope !== route.in) { setDraft(route.q ?? ""); setScope(route.in); return; }
            if (returnHref) router.history.push(returnHref);
            inputRef.current?.blur();
            return;
          }
          setDraft("");
          setScope(undefined);
          const target = returnFocus.current;
          returnFocus.current = null;
          if (target?.isConnected) target.focus(); else inputRef.current?.blur();
        }} />
    </form>
  </header>;
});
