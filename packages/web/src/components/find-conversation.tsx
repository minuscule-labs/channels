import type { ConversationLifecycleState, ConversationMetadata } from "@minu/channels-core/types";
import { useNavigate } from "@tanstack/react-router";
import { Hash, Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { findConversations, lifecycleBadge } from "../lib/search";

/** Name lookup and navigation; separate from message search. */
export function FindConversation({ workspaceId, conversations, lifecycle, onNavigate }: {
  workspaceId: string;
  conversations: readonly ConversationMetadata[];
  lifecycle?: ReadonlyMap<string, ConversationLifecycleState>;
  onNavigate?(): void;
}) {
  const navigate = useNavigate();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = useMemo(() => findConversations(conversations, query, lifecycle), [conversations, query, lifecycle]);
  const open = Boolean(query.trim());
  const selected = Math.min(active, Math.max(matches.length - 1, 0));
  const go = (conversation: ConversationMetadata) => {
    setQuery("");
    setActive(0);
    onNavigate?.();
    void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId: conversation.id } });
  };
  return <div className="relative mb-2">
    <label className="sr-only" htmlFor={`${id}-input`}>Find a conversation</label>
    <div className="flex h-8 items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--panel)] px-2 text-sm focus-within:border-[var(--accent)]">
      <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
      <input id={`${id}-input`} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open && matches.length ? `${id}-option-${selected}` : undefined}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--muted)]" placeholder="Find a conversation"
        autoComplete="off" spellCheck={false} maxLength={100} value={query}
        onChange={event => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!matches.length) return;
            event.preventDefault();
            setActive((selected + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            const match = matches[selected];
            if (match) go(match.conversation);
          } else if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }} />
    </div>
    {open ? <ul id={`${id}-list`} role="listbox" aria-label="Matching conversations"
      className="absolute inset-x-0 top-9 z-30 max-h-72 overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--panel-elevated)] p-1 shadow-xl">
      {matches.length ? matches.map(({ conversation, lifecycle: state }, index) => <li key={conversation.id} id={`${id}-option-${index}`} role="option"
        aria-selected={index === selected}
        className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm ${index === selected ? "bg-[var(--selected)]" : "hover:bg-[var(--hover)]"}`}
        onMouseDown={event => event.preventDefault()} onMouseMove={() => setActive(index)} onClick={() => go(conversation)}>
        <Hash aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
        <span className="min-w-0 flex-1 truncate">{conversation.name}</span>
        {lifecycleBadge(state) ? <span className="rounded-full border border-[var(--border)] px-1.5 text-[10px] text-[var(--muted)]">{lifecycleBadge(state)}</span> : null}
      </li>) : <li role="option" aria-selected={false} aria-disabled="true" className="px-2 py-1.5 text-sm text-[var(--muted)]">No conversations match</li>}
    </ul> : null}
  </div>;
}
