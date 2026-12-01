import type { LocalTurnFailureNotice } from "@minu/channels-control/contracts";
import type { ConversationMessage, ConversationThread, Participant } from "@minu/channels-core/types";
import { hasChannelMentionCollision } from "@minu/channels-core/mentions";
import { AlertCircle, EllipsisVertical, Menu, MessageSquare } from "lucide-react";
import { useId, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { ThreadUnreadBadge } from "./thread-unread-badge";
import { shortId } from "../lib/messages";
import { participantHandle, participantLabel } from "../lib/participants";
import { projectTimeline, type TimelineRow } from "../lib/timeline";
import { MessageImages } from "./message-images";
import { MessageMarkdown } from "./message-markdown";
import type { DeliveredMessage } from "../lib/steering-contract";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "./ui/dropdown-menu";

type BroadcastTargetLabel = "@channel" | "@conversation";

/** Viewer-specific slots a delivery wrapper may fill; the row owns their placement. */
export interface MessageRowParts {
  /** Small delivery state beside the actions button, e.g. Queued. */
  status?: ReactNode;
  /** Extra items for the existing message actions menu. */
  menuItems?: ReactNode;
  /** Replaces the message body while it is edited inline. */
  editor?: ReactNode;
  /** Feedback and contextual actions under the body. */
  footer?: ReactNode;
}

export interface MessageRowSlots {
  actionsTrigger: RefObject<HTMLButtonElement | null>;
  /** Call from a menu item that moves focus into the row; `then` runs once the closing menu has released focus. */
  keepFocusAfterMenu(then: () => void): void;
  render(parts: MessageRowParts): ReactNode;
}

function MessageRow({
  message,
  participants,
  continuation,
  broadcastTargetLabel,
  thread,
  threadUnread,
  onOpenThread,
  onCopy,
  canStartThread,
  renderMessageDelivery,
}: {
  renderMessageDelivery?(message: ConversationMessage, row: MessageRowSlots): ReactNode;
  thread?: ConversationThread;
  threadUnread?: number;
  onOpenThread?(message: ConversationMessage, trigger: HTMLButtonElement): void;
  onCopy?(message: ConversationMessage, kind: "link" | "message"): void;
  canStartThread?: boolean;
  message: ConversationMessage;
  participants: Participant[];
  continuation: boolean;
  broadcastTargetLabel: BroadcastTargetLabel;
}) {
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const unreadId = useId();
  const openingThread = useRef(false);
  const afterMenu = useRef<() => void>(undefined);
  const author = participants.find(({ id }) => id === message.participantId);
  const targets = message.to.map((id) =>
    id === "@conversation" ? broadcastTargetLabel
      : `@${participantHandle(participants.find((participant) => participant.id === id), id)}`,
  );
  const timestamp = new Date(message.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const shortTime = new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const canceled = (message as DeliveredMessage).delivery?.state === "canceled";

  const render = ({ status, menuItems, editor, footer }: MessageRowParts) => (
    <article
      data-message-sequence={message.sequence}
      data-delivery-state={(message as DeliveredMessage).delivery?.state}
      tabIndex={-1}
      className={`group px-4 sm:px-6 ${continuation ? "py-2" : "border-t border-[var(--border-subtle)] py-4 first:border-t-0"}`}
      aria-label={`Message ${message.sequence} from ${participantLabel(author, message.participantId)}`}
    >
      <div className="mx-auto flex max-w-3xl gap-3">
        {continuation ? (
          <time
            className="w-8 shrink-0 pt-1 text-center font-mono text-[9px] text-transparent group-hover:text-[var(--muted)] group-focus-within:text-[var(--muted)]"
            dateTime={message.createdAt}
            title={timestamp}
          >
            {shortTime}
          </time>
        ) : (
          <span className="avatar mt-0.5 shrink-0" aria-hidden="true">
            {(author?.displayName ?? author?.handle ?? "?").slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          {!continuation ? (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <strong className="text-sm">{participantLabel(author, message.participantId)}</strong>
              <span className="font-mono text-[10px] text-[var(--muted)]">#{message.sequence}</span>
              <time className="text-[11px] text-[var(--muted)]" dateTime={message.createdAt}>{timestamp}</time>
            </div>
          ) : null}
          {targets.length ? <p className={`${continuation ? "" : "mt-1"} text-[11px] text-[var(--muted)]`}>to {targets.join(", ")}</p> : null}
          <div className={`${continuation || targets.length ? "mt-1" : "mt-2"}${canceled ? " opacity-60" : ""}`}>
            {message.authoredSkill ? <span aria-label="Attached skill" className="mb-1 inline-flex max-w-full rounded border border-[var(--border)] bg-[var(--panel)] px-2 py-0.5 text-xs font-medium">
              <span className="truncate">{message.authoredSkill.name}</span>
            </span> : null}
            {editor ?? <MessageMarkdown body={message.body} />}
            <MessageImages attachments={message.attachments ?? []} conversationId={message.conversationId} />
          </div>
          {footer}
          {onOpenThread && thread ? <button
            data-thread-navigation
            type="button"
            className="mt-2 inline-flex items-center gap-2 rounded hover:underline"
            onClick={(event) => onOpenThread(message, event.currentTarget)}
            aria-label={`Open thread for message ${message.sequence}: ${thread.replyCount} replies`}
            aria-describedby={threadUnread ? unreadId : undefined}
          >
            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="text-xs leading-5 text-[var(--accent)]">{thread.replyCount} {thread.replyCount === 1 ? "reply" : "replies"}</span>
            <ThreadUnreadBadge id={unreadId} count={threadUnread} />
          </button> : null}
        </div>
        {status || onOpenThread || onCopy || menuItems ? <div data-message-controls className="flex shrink-0 items-start gap-1 self-start">
          {status ? <div className="flex h-9 items-center whitespace-nowrap text-[11px]">{status}</div> : null}
          {onOpenThread || onCopy || menuItems ? <DropdownMenu onOpenChange={(open) => { if (open) openingThread.current = false; }}>
            <DropdownMenuTrigger asChild>
              <button
                ref={actionsTriggerRef}
                data-thread-navigation
                type="button"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                aria-label={`Open actions for message ${message.sequence}`}
                title="Message actions"
              >
                <EllipsisVertical aria-hidden="true" className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
              if (openingThread.current) event.preventDefault();
              openingThread.current = false;
              const then = afterMenu.current;
              afterMenu.current = undefined;
              then?.();
            }}>
              {onOpenThread ? <DropdownMenuItem disabled={!thread && !canStartThread} onSelect={() => {
                if (!actionsTriggerRef.current) return;
                // New threads open asynchronously; keep focus recoverable if creation fails.
                openingThread.current = Boolean(thread);
                onOpenThread(message, actionsTriggerRef.current);
              }}>
                {thread ? "Open thread" : "Start thread"}
              </DropdownMenuItem> : null}
              {onCopy ? <>
                <DropdownMenuItem onSelect={() => onCopy(message, "link")}>Copy link</DropdownMenuItem>
                <DropdownMenuItem disabled={!message.body.trim()} onSelect={() => onCopy(message, "message")}>Copy message</DropdownMenuItem>
              </> : null}
              {menuItems ? <>{onOpenThread || onCopy ? <DropdownMenuSeparator /> : null}{menuItems}</> : null}
            </DropdownMenuContent>
          </DropdownMenu> : null}
        </div> : null}
      </div>
    </article>
  );

  return renderMessageDelivery?.(message, {
    actionsTrigger: actionsTriggerRef,
    keepFocusAfterMenu: (then) => { openingThread.current = true; afterMenu.current = then; },
    render,
  }) ?? render({});
}

function TimelineRowView({ row, participants, broadcastTargetLabel, thread, threadUnread, onOpenThread, onCopy, canStartThread, renderMessageDelivery }: {
  renderMessageDelivery?(message: ConversationMessage, row: MessageRowSlots): ReactNode;
  thread?: ConversationThread;
  threadUnread?: number;
  onOpenThread?(message: ConversationMessage, trigger: HTMLButtonElement): void;
  onCopy?(message: ConversationMessage, kind: "link" | "message"): void;
  canStartThread?: boolean;
  row: TimelineRow;
  participants: Participant[];
  broadcastTargetLabel: BroadcastTargetLabel;
}) {
  if (row.kind === "day-divider") {
    return (
      <div className="relative mx-auto my-3 flex max-w-3xl items-center gap-3 px-4 sm:px-6" role="separator">
        <span className="h-px flex-1 bg-[var(--border-subtle)]" />
        <time className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]" dateTime={row.day}>
          {new Date(row.createdAt).toLocaleDateString([], { dateStyle: "medium" })}
        </time>
        <span className="h-px flex-1 bg-[var(--border-subtle)]" />
      </div>
    );
  }
  return <MessageRow message={row.message} participants={participants} continuation={row.continuation} broadcastTargetLabel={broadcastTargetLabel} thread={thread} threadUnread={threadUnread} onOpenThread={onOpenThread} onCopy={onCopy} canStartThread={canStartThread} renderMessageDelivery={renderMessageDelivery} />;
}

function TurnFailureNoticeRow({ notice, canOpenDetails, onViewDetails }: {
  notice: LocalTurnFailureNotice;
  canOpenDetails: boolean;
  onViewDetails?(identityId: string, trigger: HTMLButtonElement, notice: LocalTurnFailureNotice): void;
}) {
  const name = notice.participant.displayLabel;
  const timestamp = new Date(notice.failedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const content = <>
    <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <strong className="text-xs text-[var(--danger)]">Something went wrong with {name}</strong>
        <time className="text-[10px] text-[var(--muted)]" dateTime={notice.failedAt}>{timestamp}</time>
      </span>
      <span className="mt-1 block text-[11px] text-[var(--muted)]">A Runtime turn failed. {canOpenDetails ? <span className="font-medium text-[var(--text)] underline underline-offset-2">View details</span> : "An owner or admin can review the details."}</span>
    </span>
  </>;
  const box = "mx-auto flex w-full max-w-3xl items-start gap-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--panel)] px-3 py-2.5";
  return <div className="px-4 sm:px-6">
    {canOpenDetails && onViewDetails ? <button
      type="button"
      className={`${box} my-2 text-left hover:bg-[var(--hover)]`}
      aria-label={`View Runtime issue details for ${name}`}
      onClick={(event) => onViewDetails(notice.participant.identityId, event.currentTarget, notice)}
    >{content}</button> : <article className={`${box} my-2`} role="status" aria-label={`Issue notice for ${name}`}>{content}</article>}
  </div>;
}

export function ConversationTimeline({
  messages,
  participants,
  attributionParticipants = participants,
  turnFailureNotices = [],
  canOpenIssueDetails = false,
  onViewIssueDetails,
  threads = [],
  threadUnread,
  onOpenThread,
  onCopy,
  canStartThread = false,
  hideEmptyState = false,
  renderMessageDelivery,
}: {
  /** Wraps a row with viewer-specific pending/steering state and author actions; return null to render it unchanged. */
  renderMessageDelivery?(message: ConversationMessage, row: MessageRowSlots): ReactNode;
  threads?: ConversationThread[];
  threadUnread?: ReadonlyMap<string, { count: number }>;
  onOpenThread?(message: ConversationMessage, trigger: HTMLButtonElement): void;
  onCopy?(message: ConversationMessage, kind: "link" | "message"): void;
  canStartThread?: boolean;
  hideEmptyState?: boolean;
  messages: ConversationMessage[];
  participants: Participant[];
  attributionParticipants?: Participant[];
  turnFailureNotices?: LocalTurnFailureNotice[];
  canOpenIssueDetails?: boolean;
  onViewIssueDetails?(identityId: string, trigger: HTMLButtonElement, notice: LocalTurnFailureNotice): void;
}) {
  const rows = useMemo(() => projectTimeline(messages), [messages]);
  const threadsByRoot = useMemo(() => new Map(threads.map((thread) => [thread.thread.rootMessageId, thread])), [threads]);
  // Broadcast names follow the live roster; historical identities only label authors/recipients.
  const broadcastTargetLabel = hasChannelMentionCollision(participants) ? "@conversation" : "@channel";
  const notices = useMemo(() => [...turnFailureNotices].sort((left, right) =>
    left.failedAt.localeCompare(right.failedAt) || left.triggerSequence - right.triggerSequence), [turnFailureNotices]);
  const timelineItems = useMemo(() => {
    const byTriggerSequence = new Map<number, LocalTurnFailureNotice[]>();
    for (const notice of notices) {
      const group = byTriggerSequence.get(notice.triggerSequence) ?? [];
      group.push(notice);
      byTriggerSequence.set(notice.triggerSequence, group);
    }
    const inserted = new Set<LocalTurnFailureNotice>();
    const items: Array<{ kind: "row"; row: TimelineRow } | { kind: "issue"; notice: LocalTurnFailureNotice }> = [];
    for (const row of rows) {
      items.push({ kind: "row", row });
      if (row.kind !== "message") continue;
      for (const notice of byTriggerSequence.get(row.message.sequence) ?? []) {
        items.push({ kind: "issue", notice });
        inserted.add(notice);
      }
    }
    for (const notice of notices) {
      if (!inserted.has(notice)) items.push({ kind: "issue", notice });
    }
    return items;
  }, [notices, rows]);

  if (hideEmptyState && !rows.length && !notices.length) return null;
  if (!rows.length && !notices.length) {
    return (
      <div className="grid min-h-full place-items-center p-6">
        <div className="empty-state max-w-md text-center">
          <Menu className="mx-auto h-5 w-5" />
          <h2 className="font-semibold">No messages yet</h2>
          <p>Mention an agent below to begin a focused collaboration.</p>
        </div>
      </div>
    );
  }

  return (
    <div role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation messages">
      {timelineItems.map((item) => item.kind === "row"
        ? <TimelineRowView key={item.row.id} row={item.row} participants={attributionParticipants} broadcastTargetLabel={broadcastTargetLabel}
          thread={item.row.kind === "message" ? threadsByRoot.get(item.row.message.id) : undefined}
          threadUnread={item.row.kind === "message" ? threadUnread?.get(threadsByRoot.get(item.row.message.id)?.id ?? "")?.count : undefined}
          onOpenThread={onOpenThread} onCopy={onCopy} canStartThread={canStartThread} renderMessageDelivery={renderMessageDelivery} />
        : <TurnFailureNoticeRow
          key={`${item.notice.participant.identityId}:${item.notice.triggerSequence}:${item.notice.failedAt}`}
          notice={item.notice}
          canOpenDetails={canOpenIssueDetails}
          onViewDetails={onViewIssueDetails}
        />)}
      {!rows.length ? <div className="grid min-h-48 place-items-center p-6">
        <div className="empty-state max-w-md text-center">
          <Menu className="mx-auto h-5 w-5" />
          <h2 className="font-semibold">No messages yet</h2>
          <p>Mention an agent below to begin a focused collaboration.</p>
        </div>
      </div> : null}
    </div>
  );
}
