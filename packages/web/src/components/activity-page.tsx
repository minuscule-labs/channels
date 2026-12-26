import {optionalSessionStorage as sessionStorage} from "../lib/browser-storage";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { conversations, localControl } from "../lib/api";
import { activityKey } from "../lib/inbox";
import { queryKeys } from "../lib/query-keys";
import { uniqueActivityItems } from "../lib/activity";
import type { ActivityView } from "@minu/channels-core";
import { MessageSummary } from "./message-summary";

const views = ["all", "mentions", "threads", "unread"] as const;
const emptyLabels: Record<ActivityView, string> = {
  all: "No activity yet.", mentions: "No mentions yet.", threads: "No thread replies yet.", unread: "You’re all caught up.",
};
type ActivityViewState = { key: string; identityId: string; workspaceId: string; view: ActivityView; pages: number; top: number };

export function ActivityPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { view = "all" } = useSearch({ from: "/app/workspaces/$workspaceId/activity" });
  const scrollRef = useRef<HTMLElement>(null);
  const viewRef = useRef<{ key: string; saved?: ActivityViewState; restored: boolean } | undefined>(undefined);
  const { workspaceId } = useParams({ from: "/app/workspaces/$workspaceId/activity" });
  const session = useQuery({ queryKey: queryKeys.localCurrentSession(), queryFn: () => localControl.currentSession(), retry: false });
  const identityId = session.data?.identityId;
  const activity = useInfiniteQuery({
    queryKey: [...activityKey(identityId), workspaceId, view], enabled: Boolean(identityId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => conversations.listActivity(pageParam, workspaceId, view),
    getNextPageParam: page => page.nextCursor,
    refetchOnWindowFocus: "always", refetchOnReconnect: "always", refetchInterval: 30_000, retry: false,
  });
  const items = uniqueActivityItems(activity.data?.pages.flatMap(page => page.items) ?? []);
  // Per-tab history coordinates survive a reload; notification bodies stay in the query cache.
  const historyKey = location.state.__TSR_key ?? location.href;
  const viewKey = `minu-channels:activity-view:${JSON.stringify([historyKey, identityId, workspaceId, view])}`;
  if (viewRef.current?.key !== viewKey) {
    let saved: Partial<ActivityViewState> | undefined;
    try { saved = JSON.parse(sessionStorage.getItem(viewKey) ?? "null") ?? undefined; } catch { /* View state is optional. */ }
    const valid = saved?.key === historyKey && saved.identityId === identityId && saved.workspaceId === workspaceId && saved.view === view
      && typeof saved.pages === "number" && Number.isSafeInteger(saved.pages) && saved.pages > 0
      && typeof saved.top === "number" && Number.isFinite(saved.top) && saved.top >= 0;
    viewRef.current = { key: viewKey, saved: valid ? saved as ActivityViewState : undefined, restored: false };
  }
  const pageCount = activity.data?.pages.length ?? 0;
  const needsMore = pageCount < (viewRef.current.saved?.pages ?? 1) && activity.hasNextPage;
  const saveView = useCallback(() => {
    if (!identityId || !scrollRef.current || !session.isSuccess || !activity.isSuccess || needsMore || !viewRef.current?.restored) return;
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({
        key: historyKey, identityId, workspaceId, view, pages: pageCount, top: scrollRef.current.scrollTop,
      } satisfies ActivityViewState));
    } catch { /* Unavailable view storage must not block navigation. */ }
  }, [viewKey, historyKey, identityId, workspaceId, view, pageCount, needsMore, session.isSuccess, activity.isSuccess]);
  useEffect(() => {
    if (needsMore && !activity.isFetching && !activity.isError) void activity.fetchNextPage();
  }, [needsMore, activity.isFetching, activity.isError, activity.fetchNextPage]);
  useLayoutEffect(() => {
    if (!scrollRef.current || !session.isSuccess || !activity.isSuccess || needsMore) return;
    if (!viewRef.current!.restored) {
      scrollRef.current.scrollTop = viewRef.current!.saved?.top ?? 0;
      viewRef.current!.restored = true;
    }
    saveView();
  }, [viewKey, pageCount, needsMore, session.isSuccess, activity.isSuccess, saveView]);
  return <section ref={scrollRef} onScroll={saveView} className="minu-scroll h-full scroll-pt-14 overflow-y-auto" aria-labelledby="activity-heading">
    <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--panel-muted)]">
      <div className="mx-auto flex min-h-12 max-w-4xl flex-wrap items-center gap-x-4 px-3 py-1.5 sm:px-5">
        <h1 id="activity-heading" className="text-sm font-semibold">Activity</h1>
        <div role="tablist" aria-label="Activity views" className="flex min-w-0 gap-0.5 overflow-x-auto">
          {views.map(tab => <Link key={tab} id={`activity-tab-${tab}`} role="tab" aria-selected={view === tab} aria-controls="activity-feed"
            tabIndex={view === tab ? 0 : -1} to="/app/workspaces/$workspaceId/activity" params={{ workspaceId }}
            search={{ view: tab === "all" ? undefined : tab }} onClick={saveView}
            onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              saveView();
              const index = event.key === "Home" ? 0 : event.key === "End" ? views.length - 1
                : (views.indexOf(tab) + (event.key === "ArrowRight" ? 1 : views.length - 1)) % views.length;
              const next = views[index]!;
              void navigate({ to: "/app/workspaces/$workspaceId/activity", params: { workspaceId }, search: { view: next === "all" ? undefined : next } });
              document.getElementById(`activity-tab-${next}`)?.focus();
            }}
            className="shrink-0 rounded-lg border border-transparent px-2 py-2 text-xs text-[var(--muted)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] aria-selected:border-[var(--border)] aria-selected:bg-[var(--panel-elevated)] aria-selected:font-medium aria-selected:text-[var(--text)] sm:px-3">{tab[0].toUpperCase() + tab.slice(1)}</Link>)}
        </div>
      </div>
    </header>
    <div className="mx-auto max-w-4xl px-1 py-2 sm:px-2" id="activity-feed" role="tabpanel" aria-labelledby={`activity-tab-${view}`}>
    {session.isError || activity.isError ? <div role="alert">
      <p>Unable to load Activity.</p>
      <button className="button-secondary" onClick={() => void (session.isError ? session.refetch() : activity.refetch())}>Retry</button>
    </div> : session.isPending || activity.isPending ? <p role="status">Loading Activity…</p> : <>
      {view === "unread" ? <p className="sr-only">All unread messages in this Workspace, including conversations and threads.</p> : null}
      {!items.length ? <p role="status" className="px-3 py-8 text-center text-sm text-[var(--muted)]">{emptyLabels[view]}</p> : <ul className="divide-y divide-[var(--border-subtle)]">
        {items.map(item => <li key={item.parentConversationId ? item.conversationId : item.id} data-activity-id={item.id} data-activity-conversation={item.conversationId}>
          <Link onClick={saveView} to="/app/workspaces/$workspaceId/conversations/$conversationId"
            params={{ workspaceId: item.workspaceId, conversationId: item.parentConversationId ?? item.conversationId }}
            search={{ threadId: item.parentConversationId ? item.conversationId : null,
              threadMessage: item.parentConversationId ? item.firstUnreadSequence ?? item.sequence : undefined }}
            hash={item.parentConversationId ? (item.rootSequence ? `message-${item.rootSequence}` : "")
              : `message-${item.firstUnreadSequence ?? item.sequence}`}
            className="block rounded-md px-3 py-2.5 hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
            <MessageSummary
              author={item.authorName + ((item.authorCount ?? 1) > 1 ? ` +${item.authorCount! - 1}` : "")}
              createdAt={item.createdAt}
              marker={item.unread ? <span aria-label="Unread" className="inline-flex shrink-0">
                {(item.unreadCount ?? 0) > 1
                  ? <span className="sidebar-count" data-highlight="" aria-label={`${item.unreadCount} unread notifications`}>{item.unreadCount}</span>
                  : <span className="size-2 rounded-full bg-[var(--accent)]" aria-label="1 unread notification" />}
              </span> : null}
              context={<span className="truncate">{item.kind === "mention" ? "Mention" : item.kind === "thread-reply" ? "Thread reply" : "Message"} · {item.channelName}{item.threadPreview !== undefined ? ` · ${item.threadPreview || item.conversationName}` : ""}</span>}
            >{item.preview}</MessageSummary>
          </Link>
        </li>)}
      </ul>}
      {activity.hasNextPage ? <button type="button" className="button-secondary mt-4" disabled={activity.isFetchingNextPage}
        onClick={() => void activity.fetchNextPage()}>Load more</button> : null}
    </>}
    </div>
  </section>;
}
