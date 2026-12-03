import type { MessageSearchResult } from "@minu/channels-core/search";
import { Link } from "@tanstack/react-router";
import { MessageSquare } from "lucide-react";
import { highlightSegments, lifecycleBadge } from "../lib/search";

function Excerpt({ text, query }: { text: string; query: string }) {
  return <>{highlightSegments(text, query).map((segment, index) => segment.match
    ? <mark key={index} className="rounded-sm bg-[var(--warning)]/25 px-px text-inherit">{segment.text}</mark>
    : <span key={index}>{segment.text}</span>)}</>;
}

export function SearchResultLink({ item, query, onOpen }: { item: MessageSearchResult; query: string; onOpen(): void }) {
  const reply = Boolean(item.parentConversationId);
  const badge = lifecycleBadge(item.lifecycle);
  return <Link onClick={onOpen} to="/app/workspaces/$workspaceId/conversations/$conversationId"
    params={{ workspaceId: item.workspaceId, conversationId: item.parentConversationId ?? item.conversationId }}
    search={reply ? { threadId: item.conversationId, threadMessage: item.sequence } : { threadId: null }}
    hash={reply ? (item.rootSequence ? `message-${item.rootSequence}` : "") : `message-${item.sequence}`}
    data-search-result={item.id}
    className="block rounded-md px-3 py-3 hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
      <span className="font-medium text-[var(--text)]">#{item.conversationName}</span>
      {reply ? <span className="inline-flex min-w-0 items-center gap-1"><MessageSquare aria-hidden="true" className="h-3 w-3" />
        Thread reply{item.threadPreview ? <span className="max-w-72 truncate">· “{item.threadPreview}”</span> : null}</span> : null}
      {badge ? <span className="rounded-full border border-[var(--border)] px-1.5 text-[10px]">{badge}</span> : null}
    </div>
    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="font-semibold">{item.authorName}</span>
      <time dateTime={item.createdAt} className="text-xs text-[var(--muted)]">{new Date(item.createdAt).toLocaleString()}</time>
    </div>
    <p className="mt-0.5 whitespace-pre-wrap break-words text-sm"><Excerpt text={item.excerpt} query={query} /></p>
  </Link>;
}
