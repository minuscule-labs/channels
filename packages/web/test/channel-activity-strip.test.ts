import type { LocalConversationAgent } from "@minu/channels-control/contracts";
import type { Participant } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import { activitySummaryItems } from "../src/components/conversation-activity-strip";

const participant = (id: string, handle: string): Participant => ({
  id,
  type: "agent",
  handle,
  status: "active",
});
const agent = (
  identityId: string,
  phase: "running" | "using_tools" | "responding" | "retrying" | "canceling",
  queuedTurns: number,
  queuedTurnsExact = true,
): LocalConversationAgent => ({
  workspaceId: "workspace-a",
  conversationId: "conversation-a",
  identityId,
  state: "running",
  activity: {
    phase,
    triggerMessageId: "message-private-trigger",
    triggerSequence: 42,
    startedAt: "2026-09-10T12:00:00.000Z",
    queuedTurns,
    queuedTurnsExact,
    ...(phase === "retrying" ? { retryAttempt: 3 } : {}),
  },
  capabilities: { start: false, replace: false, stop: true, steer: false, interrupt: true, reconnect: false },
});

describe("Conversation activity summary", () => {
  it("summarizes every active agent using only coarse presentation-safe state", () => {
    const items = activitySummaryItems(
      [
        agent("builder", "running", 2), agent("reviewer", "retrying", 0),
        agent("writer", "canceling", 1), agent("tools", "using_tools", 0),
        agent("responder", "responding", 0),
      ],
      [
        participant("builder", "builder"), participant("reviewer", "reviewer"),
        participant("writer", "writer"), participant("tools", "tools"),
        participant("responder", "responder"),
      ],
      Date.parse("2026-09-10T12:01:02.000Z"),
    );
    expect(items).toEqual([
      "@builder is working · 1m 2s · 2 pending messages",
      "@reviewer is retrying (attempt 3) · 1m 2s",
      "@writer is canceling · 1m 2s · 1 pending message",
      "@tools is using tools · 1m 2s",
      "@responder is responding · 1m 2s",
    ]);
    expect(items.join(" ")).not.toMatch(/message-private-trigger|42|private-tool-name|prompt|path|error/i);
  });

  it("labels bounded backlog counts without presenting them as exact", () => {
    expect(activitySummaryItems(
      [agent("builder", "running", 2, false), agent("reviewer", "running", 0, false)],
      [participant("builder", "builder"), participant("reviewer", "reviewer")],
      Date.parse("2026-09-10T12:01:02.000Z"),
    )).toEqual([
      "@builder is working · 1m 2s · At least 2 pending messages",
      "@reviewer is working · 1m 2s",
    ]);
  });

  it("keeps a long-running turn's actual phase when later messages leave its count unverified", () => {
    expect(activitySummaryItems(
      [agent("builder", "using_tools", 0, false)],
      [participant("builder", "builder")],
      Date.parse("2026-09-10T12:20:00.000Z"),
    )).toEqual(["@builder is using tools · 20m 0s"]);
  });

  it("omits idle agents", () => {
    expect(activitySummaryItems([{ ...agent("builder", "running", 0), activity: undefined }], [], Date.now())).toEqual([]);
  });
});
