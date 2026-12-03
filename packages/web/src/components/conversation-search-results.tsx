import { Link } from "@tanstack/react-router";
import { Hash } from "lucide-react";
import { highlightSegments, lifecycleBadge, type ConversationNameMatch } from "../lib/search";

export function ConversationSearchResults({ matches, query, onOpen }: { matches: readonly ConversationNameMatch[]; query: string; onOpen(): void }) {
  return <ul aria-label="Conversation results" className="divide-y divide-[var(--border)]">
    {matches.map(({ conversation, lifecycle }) => <li key={conversation.id}>
      <Link data-search-conversation={conversation.id} to="/app/workspaces/$workspaceId/conversations/$conversationId"
        params={{ workspaceId: conversation.workspaceId, conversationId: conversation.id }} search={{ threadId: null }}
        onClick={onOpen} className="flex items-center gap-2 rounded-md px-3 py-3 text-sm hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <Hash aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--muted)]" />
        <span className="min-w-0 flex-1 break-words">{highlightSegments(conversation.name, query).map((segment, index) => segment.match
          ? <mark key={index} className="rounded-sm bg-[var(--warning)]/25 text-inherit">{segment.text}</mark> : <span key={index}>{segment.text}</span>)}</span>
        {lifecycleBadge(lifecycle) ? <span className="rounded-full border border-[var(--border)] px-1.5 text-[10px] text-[var(--muted)]">{lifecycleBadge(lifecycle)}</span> : null}
      </Link>
    </li>)}
  </ul>;
}
