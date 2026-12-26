import {optionalSessionStorage as sessionStorage} from "../lib/browser-storage";
import { compareConversationSearchNames } from "@minu/channels-core/search";
import { ConversationClientError } from "@minu/channels-core/client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { conversations } from "../lib/api";
import { queryKeys } from "../lib/query-keys";
import { hasSearchFilters, lifecycleBadge, messageSearchKey, messageSearchServerFilters, newSearchRun, searchFilterState,
  searchRunOf, searchWhenLabel, searchTitleMatches, SearchLifecycleContext, type MessageSearchFilterState } from "../lib/search";
import { SearchFilterRow, type SearchParticipantOption } from "./search-filters";
import { ConversationSearchResults } from "./conversation-search-results";
import { SearchResultLink } from "./search-result-link";

type SearchViewState = { key: string; pages: number; top: number };

export function SearchPage() {
  const { workspaceId } = useParams({ from: "/app/workspaces/$workspaceId/search" });
  const route = useSearch({ from: "/app/workspaces/$workspaceId/search" });
  const { q, in: scope } = route;
  const filters = searchFilterState(route);
  const navigate = useNavigate();
  const location = useLocation();
  const titleStates = useContext(SearchLifecycleContext);
  const scrollRef = useRef<HTMLElement>(null);
  const workspace = useQuery({ queryKey: queryKeys.workspace(workspaceId), queryFn: () => conversations.getWorkspace(workspaceId) });
  const workspaceConversations = useQuery({ queryKey: queryKeys.workspaceConversations(workspaceId),
    queryFn: () => conversations.listWorkspaceConversations(workspaceId), staleTime: 5_000 });
  const members = useQuery({ queryKey: queryKeys.workspaceMembers(workspaceId), queryFn: () => conversations.listWorkspaceMembers(workspaceId), staleTime: 60_000 });
  const identities = useQuery({ queryKey: queryKeys.identities(), queryFn: () => conversations.listIdentities(), staleTime: 60_000 });
  const query = q ?? "";
  // While navigating away, useLocation() already reports the destination entry although this page is still mounted.
  // Keep the last results-page entry so the query and view keys don't change (and refetch) on the way out.
  const entry = useRef(location.state);
  if (location.pathname === `/app/workspaces/${workspaceId}/search`) entry.current = location.state;
  // Every submitted value (Workspace, In, From, resolved When bounds, query) is in the key, so a response for older
  // values can never render under newer ones. The submission run makes each explicit submission fetch fresh results;
  // within one history entry pages are never refetched on mount/focus, so Back shows the same pages and new arrivals
  // never reshuffle them.
  const serverFilters = messageSearchServerFilters(filters);
  const results = useInfiniteQuery({
    queryKey: messageSearchKey(workspaceId, serverFilters, query, searchRunOf(entry.current)), enabled: Boolean(query) && route.type !== "titles",
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => conversations.searchMessages(workspaceId, { query, ...serverFilters, cursor: pageParam, signal }),
    getNextPageParam: page => page.nextCursor,
    staleTime: Infinity, gcTime: 30 * 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
  });
  const items = results.data?.pages.flatMap(page => page.items) ?? [];
  const titleMatches = searchTitleMatches(workspaceConversations.data ?? [], query, filters, titleStates).sort((a, b) => route.sort === "conversation"
    ? compareConversationSearchNames(a.conversation.name, b.conversation.name) || a.conversation.id.localeCompare(b.conversation.id)
    : b.conversation.createdAt.localeCompare(a.conversation.createdAt) || b.conversation.id.localeCompare(a.conversation.id));
  const includeTitles = route.type !== "messages" && !filters.from && !filters.when && !filters.start && !filters.end;
  const groups = new Map<string, { name: string; messages: typeof items }>();
  for (const item of items) {
    const id = item.parentConversationId ?? item.conversationId;
    if (!groups.has(id)) groups.set(id, { name: item.conversationName, messages: [] });
    groups.get(id)!.messages.push(item);
  }
  const scopeMissing = results.error instanceof ConversationClientError && results.error.status === 404 && Boolean(scope);
  const workspaceName = workspace.data?.name ?? "Workspace";
  const scopeName = scope ? workspaceConversations.data?.find(conversation => conversation.id === scope)?.name : undefined;
  const scopeOptions = [...(workspaceConversations.data ?? [])].filter(conversation => !conversation.thread).sort((a, b) => a.name.localeCompare(b.name));
  const lifecycleLabel = (conversationId: string) => {
    const state = titleStates.get(conversationId);
    return state ? lifecycleBadge(state) : undefined;
  };

  // Per-history-entry page count and scroll position survive Back/refresh within this tab.
  const historyKey = entry.current.__TSR_key ?? location.href;
  const viewKey = `minu-channels:search-view:${historyKey}`;
  const viewRef = useRef<{ key: string; saved?: SearchViewState; restored: boolean } | undefined>(undefined);
  if (viewRef.current?.key !== viewKey) {
    let saved: Partial<SearchViewState> | undefined;
    try { saved = JSON.parse(sessionStorage.getItem(viewKey) ?? "null") ?? undefined; } catch { /* View state is optional. */ }
    const valid = saved?.key === historyKey && typeof saved.pages === "number" && Number.isSafeInteger(saved.pages) && saved.pages >= 0
      && typeof saved.top === "number" && Number.isFinite(saved.top) && saved.top >= 0;
    viewRef.current = { key: viewKey, saved: valid ? saved as SearchViewState : undefined, restored: false };
  }
  const pageCount = results.data?.pages.length ?? 0;
  const needsMore = pageCount > 0 && pageCount < (viewRef.current.saved?.pages ?? 1) && results.hasNextPage;
  const titlesReady = route.type !== "titles" || workspaceConversations.isSuccess;
  const saveView = useCallback(() => {
    if (!scrollRef.current || !titlesReady || (!results.isSuccess && route.type !== "titles") || needsMore || !viewRef.current?.restored) return;
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({ key: historyKey, pages: pageCount, top: scrollRef.current.scrollTop } satisfies SearchViewState));
    } catch { /* Unavailable view storage must not block navigation. */ }
  }, [viewKey, historyKey, pageCount, needsMore, results.isSuccess, route.type, titlesReady]);
  useEffect(() => {
    if (needsMore && !results.isFetching && !results.isError) void results.fetchNextPage();
  }, [needsMore, results.isFetching, results.isError, results.fetchNextPage]);
  useLayoutEffect(() => {
    if (!scrollRef.current || !titlesReady || (!results.isSuccess && route.type !== "titles") || needsMore) return;
    if (!viewRef.current!.restored) {
      scrollRef.current.scrollTop = viewRef.current!.saved?.top ?? 0;
      viewRef.current!.restored = true;
    }
    saveView();
  }, [viewKey, pageCount, needsMore, results.isSuccess, route.type, titleMatches.length, titlesReady, saveView]);

  // From options: every Workspace member, human or agent, including disabled ones whose history remains. An author
  // outside the member list (URL or removed identity) keeps a label from its results or identity record.
  const participantOptions = useMemo<SearchParticipantOption[]>(() => {
    const byIdentity = new Map((identities.data ?? []).map(identity => [identity.id, identity]));
    const options = (members.data ?? []).map(member => {
      const identity = byIdentity.get(member.identityId);
      const name = identity?.displayName ?? `@${member.mentionHandle}`;
      return { id: member.identityId, kind: identity?.type === "agent" ? "agent" as const : "human" as const,
        label: `${name}${member.status === "disabled" ? " (former)" : ""}` };
    }).sort((a, b) => a.label.localeCompare(b.label));
    return options;
  }, [members.data, identities.data]);
  const fromLabel = filters.from ? participantOptions.find(option => option.id === filters.from)?.label
    ?? results.data?.pages[0]?.items[0]?.authorName ?? identities.data?.find(identity => identity.id === filters.from)?.displayName : undefined;
  const fromOptions = filters.from && !participantOptions.some(option => option.id === filters.from)
    ? [{ id: filters.from, kind: "unknown" as const, label: fromLabel ?? "Unknown participant" }, ...participantOptions] : participantOptions;

  /** Applies filters to the submitted query; the advanced editor changes the query. */
  const applyFilters = (next: MessageSearchFilterState) => {
    void navigate({ to: "/app/workspaces/$workspaceId/search", params: { workspaceId }, search: { ...(q ? { q } : {}), ...next }, state: newSearchRun() });
  };
  const changeScope = (next: string) => applyFilters({ ...filters, in: next || undefined });
  const summary = [scope ? `in #${scopeName ?? "Conversation"}` : `in ${workspaceName}`,
    ...(filters.from ? [`from ${fromLabel ?? "Unknown participant"}`] : []), ...(searchWhenLabel(filters) ? [searchWhenLabel(filters)!.toLowerCase()] : [])];

  return <section ref={scrollRef} onScroll={saveView} aria-labelledby="search-heading" className="minu-scroll h-full min-h-0 overflow-y-auto px-2 py-3 sm:px-5">
    <div className="mx-auto max-w-4xl">
      <h1 id="search-heading" className="sr-only">Search results</h1>
      <SearchFilterRow state={filters} workspaceName={workspaceName} participants={fromOptions} onApply={applyFilters}
        scopes={[...(scope && !scopeOptions.some(conversation => conversation.id === scope) ? [{ id: scope, label: "Unavailable Conversation" }] : []),
          ...scopeOptions.map(conversation => ({ id: conversation.id,
            label: `#${conversation.name}${lifecycleLabel(conversation.id) ? ` (${lifecycleLabel(conversation.id)})` : ""}` }))]} />
      {includeTitles && (titleMatches.length || route.type === "titles" || workspaceConversations.isError) ? <section aria-label="Matching conversation titles" className="my-3">
        <h2 className="mb-1 text-sm font-semibold">Conversations <span className="text-xs font-normal text-[var(--muted)]">{titleMatches.length}</span></h2>
        {titleMatches.length ? <ConversationSearchResults matches={titleMatches} query={query} onOpen={saveView} />
          : !workspaceConversations.isError ? <p role="status" className="py-3 text-sm text-[var(--muted)]">{!query ? "Enter a query to search conversation titles."
            : workspaceConversations.isPending ? "Searching conversation titles…" : `No conversation titles match “${query}”.`}</p> : null}
        {workspaceConversations.isError ? <p role="alert" className="text-sm">Conversation titles are unavailable. <button className="button-secondary" type="button" onClick={() => void workspaceConversations.refetch()}>Retry titles</button></p> : null}
      </section> : null}
      <p data-search-summary className="my-2 px-2 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
        {query ? <>Results for <span className="font-medium text-[var(--text)]">“{query}”</span> · </> : null}
        {route.sort === "conversation" ? "Conversation A–Z" : "Newest first"} · {route.type === "titles" ? "conversation titles" : includeTitles ? "titles, messages and thread replies" : "messages and thread replies"} {summary.join(" · ")}</p>
      {route.type !== "titles" ? <>{!query ? <p className="text-sm text-[var(--muted)]">Enter a query above, then refine your search or group by conversation.</p>
        : results.isPending ? <p role="status" className="text-sm text-[var(--muted)]">Searching…</p>
          : results.isError && !items.length ? <div role="alert" className="empty-state max-w-lg">
            <h2 className="text-sm font-semibold">{scopeMissing ? "This Conversation isn’t available to search" : "Search failed"}</h2>
            <p>{scopeMissing ? "It may have been removed or belongs to another Workspace." : "Your query and filters are unchanged."}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {scopeMissing ? <button type="button" className="button-secondary" onClick={() => changeScope("")}>Search all of {workspaceName}</button>
                : <button type="button" className="button-secondary" onClick={() => void results.refetch()}>Retry</button>}
            </div>
          </div>
            : !items.length ? <div role="status" className="text-sm text-[var(--muted)]">No messages match “{query}”{hasSearchFilters(filters) ? " with these filters" : ""}.
              {hasSearchFilters(filters) ? <button type="button" className="button-secondary ml-2" onClick={() => applyFilters({})}>Clear filters</button> : null}</div>
              : <>
                <p role="status" className="sr-only">{items.length}{results.hasNextPage ? "+" : ""} result{items.length === 1 ? "" : "s"}</p>
                <ol aria-label="Search results" className="divide-y divide-[var(--border-subtle)]">
                  {route.group === "conversation" ? [...groups].map(([id, group]) => <li key={id} data-search-group={id}>
                    <h2 className="sticky top-0 z-10 truncate bg-[var(--panel-muted)] px-3 py-2 text-xs font-medium" title={group.name}>#{group.name}</h2>
                    <ol aria-label={`Messages in ${group.name}`}>{group.messages.map(item => <li key={item.id}><SearchResultLink grouped item={item} query={query} onOpen={saveView} /></li>)}</ol>
                  </li>) : items.map(item => <li key={item.id}><SearchResultLink item={item} query={query} onOpen={saveView} /></li>)}
                </ol>
                {results.isFetchNextPageError ? <div role="alert" className="mt-3 text-sm text-[var(--danger)]">Couldn’t load more results.
                  <button type="button" className="button-secondary ml-2" onClick={() => void results.fetchNextPage()}>Retry</button></div>
                  : results.hasNextPage ? <button type="button" className="button-secondary mt-4" disabled={results.isFetchingNextPage}
                    onClick={() => void results.fetchNextPage()}>{results.isFetchingNextPage ? "Loading…" : "Load more"}</button> : null}
              </>}</> : null}
    </div>
  </section>;
}
