import { RoutineActivityRow, type RoutineGroup } from "./routine-activity";
import { SessionMarkerRow } from "./session-marker";
import { groupSessionMarkers, type SessionMarkerGroup } from "../lib/session-markers";
import type { SessionMarker, LocalTurnFailureNotice } from "@minu/channels-control/contracts";
import type { ConversationMessage, ConversationThread, Participant } from "@minu/channels-core/types";
import { hasChannelMentionCollision } from "@minu/channels-core/mentions";
import { AlertCircle, ChevronDown, EllipsisVertical, Menu, MessageSquare } from "lucide-react";
import { useCallback, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ThreadUnreadBadge } from "./thread-unread-badge";
import { threadDisplayName } from "../lib/thread-display-name";
import { shortId } from "../lib/messages";
import { participantHandle, participantLabel } from "../lib/participants";
import { projectTimeline, type TimelineRow } from "../lib/timeline";
import { groupTurnFailureNotices, summarizeFailedAgents } from "../lib/turn-failure-notices";
import { MessageImages } from "./message-images";
import { MessageMarkdown } from "./message-markdown";
import type { DeliveredMessage } from "../lib/steering-contract";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "./ui/dropdown-menu";

type BroadcastTargetLabel = "@channel" | "@conversation";
type ThreadCreation = "ready" | "pending";
type OpenThread = (message: ConversationMessage, trigger: HTMLButtonElement, thread?: ConversationThread) => void;

function MessageThreadLink({ message, thread, unread, onOpen }: {
  message: ConversationMessage;
  thread: ConversationThread;
  unread?: number;
  onOpen: OpenThread;
}) {
  const unreadId = useId();
  return <button data-thread-navigation type="button"
    className="mt-2 inline-flex max-w-full items-center gap-2 rounded text-left hover:underline"
    title={threadDisplayName(thread)}
    onClick={event => onOpen(message, event.currentTarget, thread)}
    aria-label={thread.thread.task ? `Open thread ${threadDisplayName(thread)} for message ${message.sequence}`
      : `Open thread for message ${message.sequence}`}
    aria-describedby={`${unreadId}-count${unread ? ` ${unreadId}` : ""}`}>
    <MessageSquare aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
    <span id={`${unreadId}-count`} className="shrink-0 text-xs leading-5 text-[var(--accent)]">{thread.replyCount} {thread.replyCount === 1 ? "reply" : "replies"}</span>
    <ThreadUnreadBadge id={unreadId} count={unread} />
  </button>;
}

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
  threads = [],
  threadUnread,
  onOpenThread,
  onCopy,
  onStartFocusedTask,
  threadCreation,
  renderMessageDelivery,
}: {
  renderMessageDelivery?(message: ConversationMessage, row: MessageRowSlots): ReactNode;
  threads?: ConversationThread[];
  threadUnread?: ReadonlyMap<string, { count: number }>;
  onOpenThread?: OpenThread;
  onCopy?(message: ConversationMessage, kind: "link" | "message"): void;
  onStartFocusedTask?(message: ConversationMessage, trigger: HTMLButtonElement): void;
  threadCreation?: ThreadCreation;
  message: ConversationMessage;
  participants: Participant[];
  continuation: boolean;
  broadcastTargetLabel: BroadcastTargetLabel;
}) {
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const thread = threads.find(candidate => !candidate.thread.task);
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
      className={`conversation-message group px-4 sm:px-6 ${continuation ? "py-2" : "border-t border-[var(--border-subtle)] py-4 first:border-t-0"}`}
      aria-label={`Message ${message.sequence} from ${participantLabel(author, message.participantId)}`}
    >
      <div className="conversation-message-row mx-auto flex max-w-3xl gap-3">
        {continuation ? (
          <time
            className="conversation-message-time w-8 shrink-0 pt-1 text-center font-mono text-[9px] text-transparent group-hover:text-[var(--muted)] group-focus-within:text-[var(--muted)]"
            dateTime={message.createdAt}
            title={timestamp}
          >
            {shortTime}
          </time>
        ) : (
          <span className="conversation-message-avatar avatar mt-0.5 shrink-0" aria-hidden="true">
            {(author?.displayName ?? author?.handle ?? "?").slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          {!continuation || status ? (
            <div data-message-metadata className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              {!continuation ? <>
              <strong className="text-sm font-medium">{participantLabel(author, message.participantId)}</strong>
              <time className="text-[11px] text-[var(--muted)]" dateTime={message.createdAt}>{timestamp}</time>
              </> : null}
              {status ? <span className="inline-flex items-center text-[11px]">{status}</span> : null}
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
          {onOpenThread && threads.length ? <div className="flex flex-col items-start">
            {threads.map(child => <MessageThreadLink key={child.id} message={message} thread={child}
              unread={threadUnread?.get(child.id)?.count} onOpen={onOpenThread} />)}
          </div> : null}
        </div>
        {onOpenThread || onStartFocusedTask || onCopy || menuItems ? <div data-message-controls className="flex shrink-0 items-start self-start">
          {onOpenThread && threadCreation && !thread ? <button
            type="button" data-thread-navigation className="header-icon-button disabled:opacity-50"
            disabled={threadCreation === "pending"}
            aria-label={`Start thread on message ${message.sequence}`} title="Start thread"
            onClick={() => {
              // The shortcut disappears once the discussion exists. Keep a stable return target.
              const trigger = actionsTriggerRef.current;
              if (!trigger) return;
              trigger.focus({ preventScroll: true });
              onOpenThread(message, trigger);
            }}
          ><MessageSquare aria-hidden="true" /></button> : null}
          <DropdownMenu onOpenChange={(open) => { if (open) openingThread.current = false; }}>
            <DropdownMenuTrigger asChild>
              <button
                ref={actionsTriggerRef}
                data-thread-navigation
                type="button"
                className="header-icon-button"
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
              {onOpenThread ? <DropdownMenuItem disabled={!thread && threadCreation !== "ready"} onSelect={() => {
                if (!actionsTriggerRef.current) return;
                // New threads open asynchronously; keep focus recoverable if creation fails.
                openingThread.current = Boolean(thread);
                onOpenThread(message, actionsTriggerRef.current, thread);
              }}>
                {thread ? "Open thread" : "Start thread"}
              </DropdownMenuItem> : null}
              {onStartFocusedTask ? <DropdownMenuItem onSelect={() => {
                const trigger = actionsTriggerRef.current;
                if (trigger) { afterMenu.current = () => onStartFocusedTask(message, trigger); }
              }}>Start focused task…</DropdownMenuItem> : null}
              {onCopy ? <>
                <DropdownMenuItem onSelect={() => onCopy(message, "link")}>Copy link</DropdownMenuItem>
                <DropdownMenuItem disabled={!message.body.trim()} onSelect={() => onCopy(message, "message")}>Copy message</DropdownMenuItem>
              </> : null}
              {menuItems ? <>{onOpenThread || onCopy ? <DropdownMenuSeparator /> : null}{menuItems}</> : null}
            </DropdownMenuContent>
          </DropdownMenu>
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

function TimelineRowView({ row, participants, broadcastTargetLabel, threads, threadUnread, onOpenThread, onCopy, onStartFocusedTask, threadCreation, renderMessageDelivery }: {
  renderMessageDelivery?(message: ConversationMessage, row: MessageRowSlots): ReactNode;
  threads?: ConversationThread[];
  threadUnread?: ReadonlyMap<string, { count: number }>;
  onOpenThread?: OpenThread;
  onCopy?(message: ConversationMessage, kind: "link" | "message"): void;
  onStartFocusedTask?(message: ConversationMessage, trigger: HTMLButtonElement): void;
  threadCreation?: ThreadCreation;
  row: TimelineRow;
  participants: Participant[];
  broadcastTargetLabel: BroadcastTargetLabel;
}) {
  if (row.kind === "day-divider") {
    return (
      <div className="conversation-day relative mx-auto mt-3 flex max-w-3xl items-center gap-3 px-4 sm:px-6" role="separator">
        <span className="h-px flex-1 bg-[var(--border-subtle)]" />
        <time className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]" dateTime={row.day}>
          {new Date(row.createdAt).toLocaleDateString([], { dateStyle: "medium" })}
        </time>
        <span className="h-px flex-1 bg-[var(--border-subtle)]" />
      </div>
    );
  }
  return <MessageRow message={row.message} participants={participants} continuation={row.continuation} broadcastTargetLabel={broadcastTargetLabel} threads={threads} threadUnread={threadUnread} onOpenThread={onOpenThread} onCopy={onCopy} onStartFocusedTask={onStartFocusedTask} threadCreation={threadCreation} renderMessageDelivery={renderMessageDelivery} />;
}

function failureTimestamp(failedAt: string) {
  return new Date(failedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

const failureBox = "mx-auto flex w-full max-w-3xl items-start gap-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--panel)] px-3 py-2.5";

function TurnFailureNoticeRow({ notice, canOpenDetails, onViewDetails }: {
  notice: LocalTurnFailureNotice;
  canOpenDetails: boolean;
  onViewDetails?(identityId: string, trigger: HTMLButtonElement, notice: LocalTurnFailureNotice): void;
}) {
  const name = notice.participant.displayLabel;
  const timestamp = failureTimestamp(notice.failedAt);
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
  const box = failureBox;
  return <div className="px-4 sm:px-6">
    {canOpenDetails && onViewDetails ? <button
      type="button"
      className={`${box} my-2 text-left hover:bg-[var(--hover)]`}
      aria-label={`View Runtime issue details for ${name}`}
      onClick={(event) => onViewDetails(notice.participant.identityId, event.currentTarget, notice)}
    >{content}</button> : <article className={`${box} my-2`} role="status" aria-label={`Issue notice for ${name}`}>{content}</article>}
  </div>;
}

/** One compact notice per triggering message when several agents failed on it. */
function TurnFailureNoticeGroup({ notices, expanded, onToggle, canOpenDetails, onViewDetails }: {
  notices: LocalTurnFailureNotice[];
  expanded: boolean;
  onToggle(): void;
  canOpenDetails: boolean;
  onViewDetails?(identityId: string, trigger: HTMLButtonElement, notice: LocalTurnFailureNotice): void;
}) {
  const listId = useId();
  const count = notices.length;
  const latest = notices.reduce((current, notice) => notice.failedAt > current ? notice.failedAt : current, notices[0]!.failedAt);
  const detailsAvailable = canOpenDetails && !!onViewDetails;
  return <div className="px-4 sm:px-6">
    <article className={`${failureBox} my-2`} aria-label={`Issue notices for ${count} agents`}>
      <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <strong className="text-xs text-[var(--danger)]">Something went wrong with {count} agents</strong>
          <time className="text-[10px] text-[var(--muted)]" dateTime={latest}>{failureTimestamp(latest)}</time>
        </div>
        <p className="mt-1 text-[11px] text-[var(--muted)]">
          Runtime turns failed for {summarizeFailedAgents(notices)}.{detailsAvailable ? null : " An owner or admin can review the details."}
        </p>
        <button
          type="button"
          className="mt-1.5 inline-flex items-center gap-1 rounded text-[11px] font-medium text-[var(--text)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
        >
          <ChevronDown aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
          {expanded ? `Hide ${count} issues` : `Show ${count} issues`}
        </button>
        <ul id={listId} hidden={!expanded} aria-label="Agents with issues" className="mt-2 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
          {notices.map(notice => {
            const name = notice.participant.displayLabel;
            return <li key={`${notice.participant.identityId}:${notice.failedAt}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 text-[11px]">
              <span className="min-w-0 truncate font-medium text-[var(--text)]">{name}</span>
              <span className="flex items-baseline gap-3">
                <time className="text-[10px] text-[var(--muted)]" dateTime={notice.failedAt}>{failureTimestamp(notice.failedAt)}</time>
                {detailsAvailable ? <button
                  type="button"
                  className="rounded font-medium text-[var(--text)] underline underline-offset-2 hover:text-[var(--danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  aria-label={`View Runtime issue details for ${name}`}
                  onClick={(event) => onViewDetails!(notice.participant.identityId, event.currentTarget, notice)}
                >View details</button> : null}
              </span>
            </li>;
          })}
        </ul>
      </div>
    </article>
  </div>;
}

export function ConversationTimeline({
  messages,
  participants,
  attributionParticipants = participants,
  turnFailureNotices = [],
  sessionMarkers = [],
  routineGroups = [],
  conversationId = messages[0]?.conversationId ?? "",
  canOpenIssueDetails = false,
  onViewIssueDetails,
  threads = [],
  threadUnread,
  onOpenThread,
  onCopy,
  onStartFocusedTask,
  threadCreation,
  hideEmptyState = false,
  renderMessageDelivery,
}: {
  /** Wraps a row with viewer-specific pending/steering state and author actions; return null to render it unchanged. */
  renderMessageDelivery?(message: ConversationMessage, row: MessageRowSlots): ReactNode;
  threads?: ConversationThread[];
  threadUnread?: ReadonlyMap<string, { count: number }>;
  onOpenThread?: OpenThread;
  onCopy?(message: ConversationMessage, kind: "link" | "message"): void;
  onStartFocusedTask?(message: ConversationMessage, trigger: HTMLButtonElement): void;
  threadCreation?: ThreadCreation;
  hideEmptyState?: boolean;
  messages: ConversationMessage[];
  participants: Participant[];
  attributionParticipants?: Participant[];
  turnFailureNotices?: LocalTurnFailureNotice[];
  sessionMarkers?: readonly SessionMarker[];
  routineGroups?: readonly RoutineGroup[];
  conversationId?: string;
  canOpenIssueDetails?: boolean;
  onViewIssueDetails?(identityId: string, trigger: HTMLButtonElement, notice: LocalTurnFailureNotice): void;
}) {
  const rows = useMemo(() => projectTimeline(messages), [messages]);
  const sessionGroups = useMemo(() => groupSessionMarkers(conversationId, messages, sessionMarkers), [conversationId, messages, sessionMarkers]);
  const threadsByRoot = useMemo(() => {
    const byRoot = new Map<string, ConversationThread[]>();
    for (const thread of threads) {
      const children = byRoot.get(thread.thread.rootMessageId) ?? [];
      children.push(thread);
      byRoot.set(thread.thread.rootMessageId, children);
    }
    return byRoot;
  }, [threads]);
  // Broadcast names follow the live roster; historical identities only label authors/recipients.
  const broadcastTargetLabel = hasChannelMentionCollision(participants) ? "@conversation" : "@channel";
  const noticesByTrigger = useMemo(() => groupTurnFailureNotices(messages, turnFailureNotices), [messages, turnFailureNotices]);
  // Expansion is view-local and keyed by the unique trigger message ID, never persisted.
  const [expandedIssueGroups, setExpandedIssueGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleIssueGroup = useCallback((messageId: string) => setExpandedIssueGroups(current => {
    const next = new Set(current);
    if (!next.delete(messageId)) next.add(messageId);
    return next;
  }), []);
  const timelineItems = useMemo(() => {
    const items: Array<
      | { kind: "row"; row: TimelineRow }
      | { kind: "session"; group: SessionMarkerGroup }
      | { kind: "routine"; group: RoutineGroup }
      | { kind: "issue"; notice: LocalTurnFailureNotice }
      | { kind: "issue-group"; messageId: string; notices: LocalTurnFailureNotice[] }
    > = [];
    function addActivity(sequence: number) {
      for (const group of sessionGroups) if (group.afterSequence === sequence) items.push({ kind: "session", group });
      for (const group of routineGroups) if (group.afterSequence === sequence) items.push({ kind: "routine", group });
    }
    addActivity(0);
    for (const row of rows) {
      items.push({ kind: "row", row });
      if (row.kind !== "message") continue;
      addActivity(row.message.sequence);
      const group = noticesByTrigger.get(row.message.sequence);
      if (!group?.length) continue;
      items.push(group.length === 1
        ? { kind: "issue", notice: group[0]! }
        : { kind: "issue-group", messageId: row.message.id, notices: group });
    }
    return items;
  }, [noticesByTrigger, rows, sessionGroups, routineGroups]);

  const hasNotices = noticesByTrigger.size > 0 || sessionGroups.length > 0 || routineGroups.length > 0;
  if (hideEmptyState && !rows.length && !hasNotices) return null;
  if (!rows.length && !hasNotices) {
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
          threads={item.row.kind === "message" ? threadsByRoot.get(item.row.message.id) : undefined}
          threadUnread={threadUnread}
          onOpenThread={onOpenThread} onCopy={onCopy} onStartFocusedTask={onStartFocusedTask} threadCreation={threadCreation} renderMessageDelivery={renderMessageDelivery} />
        : item.kind === "routine" ? <RoutineActivityRow key={`routine:${item.group.runs[0].id}`} group={item.group} participants={attributionParticipants} />
        : item.kind === "session" ? <SessionMarkerRow key={`session:${item.group.id}`} group={item.group} participants={attributionParticipants} />
        : item.kind === "issue" ? <TurnFailureNoticeRow
          key={`${item.notice.participant.identityId}:${item.notice.triggerSequence}:${item.notice.failedAt}`}
          notice={item.notice}
          canOpenDetails={canOpenIssueDetails}
          onViewDetails={onViewIssueDetails}
        /> : <TurnFailureNoticeGroup
          key={`issues:${item.messageId}`}
          notices={item.notices}
          expanded={expandedIssueGroups.has(item.messageId)}
          onToggle={() => toggleIssueGroup(item.messageId)}
          canOpenDetails={canOpenIssueDetails}
          onViewDetails={onViewIssueDetails}
        />)}
      {!rows.length && !routineGroups.length ? <div className="grid min-h-48 place-items-center p-6">
        <div className="empty-state max-w-md text-center">
          <Menu className="mx-auto h-5 w-5" />
          <h2 className="font-semibold">No messages yet</h2>
          <p>Mention an agent below to begin a focused collaboration.</p>
        </div>
      </div> : null}
    </div>
  );
}
