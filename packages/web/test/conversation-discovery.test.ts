import type { ConversationUnreadSummary } from "@minu/channels-core";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import { navigationUnread, navigationUnreadLabel, recentConversations, unreadSyncStatus } from "../src/lib/conversation-discovery";
const conversation = (id: string, createdAt = "2026-01-01"): ConversationMetadata => ({ id, createdAt, workspaceId: "workspace", name: id, participants: [], rosterRevision: 1 });
const summary = (conversationId: string, latestMessageAt?: string, parentConversationId?: string): ConversationUnreadSummary => ({
  conversationId, parentConversationId, latestMessageAt, workspaceId: "workspace", latestSequence: 1, count: 2, mentionCount: 1, activityCount: 0,
});
describe("Conversation discovery", () => {
  it("distinguishes missing snapshots, confirmed zero and stale cached counts", () => {
    expect(unreadSyncStatus(undefined, false)).toBe("loading");
    expect(unreadSyncStatus(undefined, true)).toBe("unavailable");
    expect(unreadSyncStatus([], false)).toBeUndefined();
    expect(unreadSyncStatus([], true)).toBe("stale");
    expect(unreadSyncStatus([summary("parent")], true)).toBe("stale");
    expect(unreadSyncStatus([summary("parent")], false)).toBeUndefined();
  });
  it("orders by recent parent/child messages including read/own activity with stable ties and an empty fallback", () => {
    const items = [conversation("old"), conversation("recent"), conversation("empty", "2026-03-01"), conversation("tie-b"), conversation("tie-a")];
    const inbox = [summary("old", "2026-02-01"), summary("child", "2026-04-01", "old"), summary("recent", "2026-03-02")];
    expect(recentConversations(items, inbox).map(item => item.id)).toEqual(["old", "recent", "empty", "tie-a", "tie-b"]);
    expect(items[0]?.id).toBe("old");
    expect(recentConversations(items, []).find(item => item.id === "empty")).toBe(items[2]);
  });
  it("aggregates children into their parent once without changing source counts", () => {
    const inbox = [summary("parent"), summary("child", undefined, "parent"), summary("sibling", undefined, "parent"), summary("other")];
    expect([...navigationUnread(inbox)]).toEqual([
      ["parent", { count: 6, mentionCount: 3, parentCount: 2, threadCount: 4 }],
      ["other", { count: 2, mentionCount: 1, parentCount: 2, threadCount: 0 }],
    ]);
    expect(inbox.every(item => item.count === 2)).toBe(true);
  });
  it("retains thread-only totals when the parent is read or absent regardless of summary order", () => {
    const child = { ...summary("child", undefined, "parent"), count: 1, mentionCount: 0 };
    const readParent = { ...summary("parent"), count: 0, mentionCount: 0 };
    const expected = { count: 1, mentionCount: 0, parentCount: 0, threadCount: 1 };
    expect(navigationUnread([child]).get("parent")).toEqual(expected);
    expect(navigationUnread([child, readParent]).get("parent")).toEqual(expected);
    expect(navigationUnread([readParent, child]).get("parent")).toEqual(expected);
    expect(navigationUnread([]).size).toBe(0);
  });
  it("labels parent and thread counts without losing total or direct-mention semantics", () => {
    expect(navigationUnreadLabel({ count: 6, mentionCount: 3, parentCount: 2, threadCount: 4 }))
      .toBe("6 unread messages, 3 direct mentions; 2 parent messages, 4 thread replies");
    expect(navigationUnreadLabel({ count: 1, mentionCount: 0, parentCount: 0, threadCount: 1 }))
      .toBe("1 unread message; 0 parent messages, 1 thread reply");
    expect(navigationUnreadLabel({ count: 1, mentionCount: 1, parentCount: 1, threadCount: 0 }))
      .toBe("1 unread message, 1 direct mention; 1 parent message, 0 thread replies");
  });
});
