import type { ConversationUnreadSummary } from "@minu/channels-core";
import type { ConversationMetadata } from "@minu/channels-core/types";

/** Children promote their parent without becoming duplicate navigation rows. */
export function recentConversations(conversations: readonly ConversationMetadata[], summaries: readonly ConversationUnreadSummary[]) {
  const recency = new Map<string, string>();
  for (const summary of summaries) {
    const id = summary.parentConversationId ?? summary.conversationId;
    if (summary.latestMessageAt && summary.latestMessageAt > (recency.get(id) ?? "")) recency.set(id, summary.latestMessageAt);
  }
  return [...conversations].sort((a, b) => (recency.get(b.id) ?? b.createdAt).localeCompare(recency.get(a.id) ?? a.createdAt)
    || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

/** An empty successful snapshot is confirmed zero, not an unavailable inbox. */
export function unreadSyncStatus(summaries: readonly ConversationUnreadSummary[] | undefined, failed: boolean) {
  if (failed) return summaries ? "stale" : "unavailable";
  return summaries ? undefined : "loading";
}

export interface NavigationUnread {
  count: number;
  mentionCount: number;
  parentCount: number;
  threadCount: number;
}

export function navigationUnreadLabel(unread: NavigationUnread): string {
  return `${unread.count} unread message${unread.count === 1 ? "" : "s"}${unread.mentionCount ? `, ${unread.mentionCount} direct mention${unread.mentionCount === 1 ? "" : "s"}` : ""}; ${unread.parentCount} parent message${unread.parentCount === 1 ? "" : "s"}, ${unread.threadCount} thread repl${unread.threadCount === 1 ? "y" : "ies"}`;
}

export function navigationUnread(summaries: readonly ConversationUnreadSummary[]) {
  const unread = new Map<string, NavigationUnread>();
  for (const summary of summaries) {
    const id = summary.parentConversationId ?? summary.conversationId;
    const prior = unread.get(id);
    unread.set(id, {
      count: (prior?.count ?? 0) + summary.count,
      mentionCount: (prior?.mentionCount ?? 0) + summary.mentionCount,
      parentCount: (prior?.parentCount ?? 0) + (summary.parentConversationId ? 0 : summary.count),
      threadCount: (prior?.threadCount ?? 0) + (summary.parentConversationId ? summary.count : 0),
    });
  }
  return unread;
}
