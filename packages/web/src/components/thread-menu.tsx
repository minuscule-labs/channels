import type { ConversationMessage, ConversationThread } from "@minu/channels-core/types";
import * as Popover from "@radix-ui/react-popover";
import { MessageSquare } from "lucide-react";
import { useRef, useState } from "react";
import { ThreadUnreadBadge } from "./thread-unread-badge";
import { threadDisplayName } from "../lib/thread-display-name";

export function ThreadMenu({ threads, unread, selectedThreadId, onOpenThread, onOpenSingle, onViewMessage }: {
  threads: ConversationThread[];
  unread: ReadonlyMap<string, { count: number }>;
  selectedThreadId?: string;
  onOpenThread(thread: ConversationThread, trigger: HTMLButtonElement): void;
  onOpenSingle?(thread: ConversationThread, trigger: HTMLButtonElement): void;
  onViewMessage(message: ConversationMessage): void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  if (!threads.length) return null;
  const unreadCount = threads.reduce((sum, thread) => sum + (unread.get(thread.id)?.count ?? 0), 0);
  const navigate = (action: () => void) => {
    afterClose.current = action;
    setOpen(false);
  };

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <button ref={triggerRef} data-thread-menu data-thread-navigation type="button" className="thread-menu-button" title="Threads"
        aria-label={`Threads, ${threads.length} ${threads.length === 1 ? "thread" : "threads"}${unreadCount ? `, ${unreadCount} unread ${unreadCount === 1 ? "reply" : "replies"}` : ""}`}>
        <MessageSquare aria-hidden="true" className="h-4 w-4" />
        <span className="conversation-thread-label hidden sm:inline">Threads</span>
        <span className="text-xs text-[var(--muted)]">{threads.length}</span>
        <ThreadUnreadBadge count={unreadCount} />
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label="Threads" align="end" sideOffset={8} collisionPadding={12}
        className="z-50 w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--panel)] p-3 shadow-xl outline-none max-h-[var(--radix-popover-content-available-height)]"
        onCloseAutoFocus={event => {
          const action = afterClose.current;
          afterClose.current = undefined;
          if (action) { event.preventDefault(); action(); }
        }}>
        <h2 className="mb-2 text-sm font-semibold">Threads</h2>
        <ul className="divide-y divide-[var(--border)]">
          {threads.map(thread => {
            const root = thread.thread.context.find(message => message.id === thread.thread.rootMessageId);
            const name = threadDisplayName(thread);
            return <li key={thread.id} className="py-2 first:pt-0 last:pb-0">
              <button data-thread-navigation type="button" aria-current={selectedThreadId === thread.id ? "true" : undefined}
                className="w-full rounded p-2 text-left hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                onClick={() => navigate(() => { if (triggerRef.current) onOpenThread(thread, triggerRef.current); })}>
                <span className="block break-words text-sm font-medium">{name}</span>
                <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                  {thread.thread.task ? <span>{thread.thread.task.closedAt ? "Closed" : thread.thread.task.state}</span> : null}
                  <span>{thread.replyCount} {thread.replyCount === 1 ? "reply" : "replies"}</span>
                  <ThreadUnreadBadge count={unread.get(thread.id)?.count} />
                </span>
              </button>
              {onOpenSingle ? <button data-thread-navigation type="button" className="mt-1 rounded px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--hover)]"
                aria-label={`Open ${name} full width`} onClick={() => navigate(() => { if (triggerRef.current) onOpenSingle(thread, triggerRef.current); })}>Open full width</button> : null}
              {root ? <button data-thread-navigation type="button" className="mt-1 w-full rounded px-2 py-1 text-left text-xs text-[var(--muted)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                aria-label={`View starting message ${root.sequence} for ${name}`}
                onClick={() => navigate(() => onViewMessage(root))}>
                <span className="text-[var(--accent)]">Started from message #{root.sequence}</span>
                <span className="mt-1 block line-clamp-2 break-words">{root.body.slice(0, 200)}</span>
              </button> : null}
            </li>;
          })}
        </ul>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
