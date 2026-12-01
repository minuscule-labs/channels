import type { ConversationUnreadSummary } from "@minu/channels-core";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import { navigationUnread, recentConversations } from "../src/lib/conversation-discovery";
const conversation = (id: string, createdAt = "2026-01-01"): ConversationMetadata => ({ id, createdAt, workspaceId: "workspace", name: id, participants: [], rosterRevision: 1 });
const summary = (conversationId: string, latestMessageAt?: string, parentConversationId?: string): ConversationUnreadSummary => ({
  conversationId, parentConversationId, latestMessageAt, workspaceId: "workspace", latestSequence: 1, count: 2, mentionCount: 1, activityCount: 0,
});
describe("Conversation discovery", () => {
  it("orders by recent parent/child messages including read/own activity with stable ties and an empty fallback", () => {
    const items = [conversation("old"), conversation("recent"), conversation("empty", "2026-03-01"), conversation("tie-b"), conversation("tie-a")];
    const inbox = [summary("old", "2026-02-01"), summary("child", "2026-04-01", "old"), summary("recent", "2026-03-02")];
    expect(recentConversations(items, inbox).map(item => item.id)).toEqual(["old", "recent", "empty", "tie-a", "tie-b"]);
    expect(items[0]?.id).toBe("old");
    expect(recentConversations(items, []).find(item => item.id === "empty")).toBe(items[2]);
  });
  it("aggregates children into their parent once without changing source counts", () => {
    const inbox = [summary("parent"), summary("child", undefined, "parent"), summary("sibling", undefined, "parent"), summary("other")];
    expect([...navigationUnread(inbox)]).toEqual([["parent", { count: 6, mentionCount: 3 }], ["other", { count: 2, mentionCount: 1 }]]);
    expect(inbox.every(item => item.count === 2)).toBe(true);
  });
});
