import type { MessageSearchResult } from "@minu/channels-core/search";
import { Link } from "@tanstack/react-router";
import { MessageSquare } from "lucide-react";
import { MessageSummary } from "./message-summary";
import { highlightSegments, lifecycleBadge } from "../lib/search";

function Excerpt({ text, query }: { text: string; query: string }) {
  return <>{highlightSegments(text, query).map((segment, index) => segment.match
    ? <mark key={index} className="rounded-sm bg-[var(--warning)]/25 px-px text-inherit">{segment.text}</mark>
    : <span key={index}>{segment.text}</span>)}</>;
}

export function SearchResultLink({ item, query, onOpen, grouped }: { item: MessageSearchResult; query: string; onOpen(): void; grouped?: boolean }) {
  const reply = Boolean(item.parentConversationId);
  const badge = lifecycleBadge(item.lifecycle);
  return <Link onClick={onOpen} to="/app/workspaces/$workspaceId/conversations/$conversationId"
    params={{ workspaceId: item.workspaceId, conversationId: item.parentConversationId ?? item.conversationId }}
    search={reply ? { threadId: item.conversationId, threadMessage: item.sequence } : { threadId: null }}
    hash={reply ? (item.rootSequence ? `message-${item.rootSequence}` : "") : `message-${item.sequence}`}
    data-search-result={item.id}
    className="block rounded-md px-3 py-2.5 hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
    <MessageSummary author={item.authorName} createdAt={item.createdAt} context={!grouped || reply || badge ? <>
      {!grouped ? <span className={reply ? "max-w-[55%] shrink-0 truncate" : "truncate"} title={item.conversationName}>#{item.conversationName}</span> : null}
      {reply ? <span className="inline-flex min-w-0 items-center gap-1" title={item.threadPreview}>
        <MessageSquare aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">Thread reply{item.threadPreview ? ` · “${item.threadPreview}”` : ""}</span>
      </span> : null}
      {badge ? <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 text-[10px]">{badge}</span> : null}
    </> : null}>
      <Excerpt text={item.excerpt} query={query} />
    </MessageSummary>
  </Link>;
}
