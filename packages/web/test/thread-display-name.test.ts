import type { ConversationMessage } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import { threadDisplayName } from "../src/lib/thread-display-name";

const root: ConversationMessage = { id: "root", conversationId: "parent", sequence: 23,
  participantId: "human", body: "Review extraction evidence\nAdditional instructions", to: [], createdAt: "2026-12-01" };
const thread = { name: "Thread #23", thread: { parentConversationId: "parent", rootMessageId: root.id, context: [root] } };

describe("Thread display names", () => {
  it("uses the first line of the starting message without requiring a title", () => {
    expect(threadDisplayName(thread)).toBe("Review extraction evidence");
    expect(thread.name).toBe("Thread #23");
  });
  it("preserves explicit names", () => {
    expect(threadDisplayName({ ...thread, name: "VIN verification" })).toBe("VIN verification");
  });
  it("keeps a stable fallback for attachment-only messages or unavailable context", () => {
    expect(threadDisplayName({ ...thread, thread: { ...thread.thread, context: [{ ...root, body: "" }] } })).toBe("Thread #23");
    expect(threadDisplayName({ ...thread, thread: { ...thread.thread, context: [] } })).toBe("Thread #23");
  });
  it("bounds long previews and folds whitespace", () => {
    const name = (body: string) => threadDisplayName({ ...thread, thread: { ...thread.thread, context: [{ ...root, body }] } });
    expect(name("  Review    extraction  \nMore instructions")).toBe("Review extraction");
    expect(name("x".repeat(100))).toBe(`${"x".repeat(79)}…`);
  });
});
