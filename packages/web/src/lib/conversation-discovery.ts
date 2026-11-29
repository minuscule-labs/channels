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

export function navigationUnread(summaries: readonly ConversationUnreadSummary[]) {
  const unread = new Map<string, { count: number; mentionCount: number }>();
  for (const summary of summaries) {
    const id = summary.parentConversationId ?? summary.conversationId;
    const prior = unread.get(id);
    unread.set(id, { count: (prior?.count ?? 0) + summary.count, mentionCount: (prior?.mentionCount ?? 0) + summary.mentionCount });
  }
  return unread;
}
