import type { LocalConversationAgent } from "@minu/channels-control/contracts";
import { describe, expect, it } from "vitest";
import { activityLabel, hostedDraftAgentNotice, runtimeStateLabel, runtimeStatusTone, showHostedQueueBadge, hostedQueueStatus } from "../src/lib/participant-status";

function agent(state: LocalConversationAgent["state"]): LocalConversationAgent {
  return { workspaceId: "workspace", conversationId: "conversation", identityId: "agent", state,
    capabilities: { start: false, replace: false, stop: false, steer: false, interrupt: false, reconnect: false } };
}

describe("hosted agent status", () => {
  const participants = [
    { id: "agent", type: "agent", displayName: "Builder" },
    { id: "review", type: "agent", displayName: "Reviewer" },
    { id: "member", type: "human" },
  ] as const;
  const builder = agent("unbound");
  builder.capabilities.start = true;
  const reviewer = { ...agent("stopped"), identityId: "review" };

  it("limits hosted queue labels to messages that address an agent directly", () => {
    expect(showHostedQueueBadge({ to: ["agent"], sequence: 1 }, participants)).toBe(true);
    expect(showHostedQueueBadge({ to: ["member", "agent"], sequence: 1 }, participants)).toBe(true);
    expect(showHostedQueueBadge({ to: ["member"], sequence: 1 }, participants)).toBe(false);
    expect(showHostedQueueBadge({ to: ["@conversation"], sequence: 1 }, participants)).toBe(false);
    expect(showHostedQueueBadge({ to: [], sequence: 1 }, participants)).toBe(false);
  });

  it("distinguishes the active turn from follow-ups and other recipients", () => {
    const active = [{ identityId: "agent", state: "running", activity: { phase: "using_tools" as const, triggerSequence: 4 } }];
    expect(showHostedQueueBadge({ to: ["agent"], sequence: 4 }, participants, active)).toBe(false);
    expect(showHostedQueueBadge({ to: ["agent"], sequence: 5 }, participants, active)).toBe(true);
    expect(showHostedQueueBadge({ to: ["agent", "review"], sequence: 4 }, participants, active)).toBe(true);
  });

  it("shows waiting only for direct work beyond the offline agent’s processed messages", () => {
    const agents = [{ ...agent("offline"), waitingAfterSequence: 3 }];
    const message = { participantId: "member", to: ["agent"], sequence: 4,
      delivery: { kind: "queued", state: "sealed", revision: 1, editable: false } as const };
    const pending = { ...message, delivery: { ...message.delivery, state: "pending" as const } };
    expect(hostedQueueStatus(message, participants, agents)).toBe("waiting");
    expect(hostedQueueStatus(pending, participants, agents)).toBe("waiting");
    expect(hostedQueueStatus(pending, participants, [agent("idle")])).toBe("queued");
    expect(hostedQueueStatus({ ...message, sequence: 3 }, participants, agents)).toBeUndefined();
    expect(hostedQueueStatus({ ...message, to: ["review"] }, participants, agents)).toBeUndefined();
    expect(hostedQueueStatus({ ...message, delivery: { ...message.delivery, state: "canceled" } }, participants, agents)).toBeUndefined();
    expect(hostedQueueStatus(message, participants, [agent("offline")])).toBeUndefined();
    expect(hostedQueueStatus(message, participants, [agent("idle")])).toBeUndefined();
    const removed = [participants[0], { ...participants[2], status: "disabled" as const }];
    expect(hostedQueueStatus(message, removed, agents)).toBeUndefined();
    expect(hostedQueueStatus(pending, removed, agents)).toBeUndefined();
  });

  it("separates unassigned devices, waiting work and uncertain turns from new queued messages", () => {
    const message = { participantId: "member", to: ["agent"], sequence: 4,
      delivery: { kind: "queued", state: "pending", revision: 1, editable: true } as const };
    const device = { ...agent("offline"), device: {} };
    expect(runtimeStateLabel(device)).toBe("Device unavailable");
    expect(hostedQueueStatus(message, participants, [device])).toBeUndefined();
    expect(hostedDraftAgentNotice(["agent"], participants, [device])).toContain("approved device");
    const remote = { ...agent("uncertain"), device: { cursor: 3, turnSequence: 4 } };
    expect(runtimeStateLabel(remote)).toBe("Result unconfirmed");
    expect(hostedQueueStatus(message, participants, [remote])).toBe("uncertain");
    expect(hostedQueueStatus({ ...message, sequence: 3 }, participants, [remote])).toBeUndefined();
    expect(hostedQueueStatus({ ...message, sequence: 5 }, participants, [remote])).toBe("queued");
    expect(hostedQueueStatus(message, participants, [{ ...remote, state: "offline", waitingAfterSequence: 3 }])).toBe("waiting");
  });

  it("suggests Start only when the target can be started", () => {
    expect(hostedDraftAgentNotice(["agent"], participants, [builder])).toContain("Builder isn’t running. Choose Start agent");
    expect(hostedDraftAgentNotice(["review"], participants, [reviewer])).toBe("Reviewer isn’t running and can’t be started here.");
    expect(hostedDraftAgentNotice(["agent", "review", "member"], participants, [builder, reviewer])).toContain("2 agents aren’t running");
  });

  it("leaves teammates, broadcasts and disabled participants alone", () => {
    expect(hostedDraftAgentNotice(["member"], participants, [builder])).toBeUndefined();
    expect(hostedDraftAgentNotice(["@conversation"], participants, [builder])).toBeUndefined();
    expect(hostedDraftAgentNotice(["agent"], [{ ...participants[0], status: "disabled" }], [builder])).toBeUndefined();
  });

  it("does not suggest a start based on missing, uncertain or live status", () => {
    expect(hostedDraftAgentNotice(["agent"], participants, undefined)).toBeUndefined();
    for (const state of ["uncertain", "starting", "running", "idle", "sleeping", "waking", "offline"] as const) {
      expect(hostedDraftAgentNotice(["agent"], participants, [agent(state)])).toBeUndefined();
    }
  });
});

describe("participant Runtime status", () => {
  it.each([
    ["idle", "idle", "Idle"],
    ["sleeping", "inactive", "Sleeping · wakes on mention"],
    ["waking", "attention", "Waking…"],
    ["running", "working", "Working · activity unavailable"],
    ["starting", "attention", "Starting…"],
    ["disconnected", "attention", "Disconnected"],
    ["uncertain", "attention", "Connection uncertain"],
    ["offline", "inactive", "Offline"],
    ["stopped", "inactive", "Stopped · resumable"],
    ["disabled", "inactive", "Stopped · new session required"],
    ["unbound", "inactive", "Not started"],
  ] as const)("maps %s without inferring an error", (state, tone, label) => {
    expect(runtimeStatusTone(agent(state))).toBe(tone);
    expect(runtimeStateLabel(agent(state))).toBe(label);
  });

  it.each([
    ["all_messages", "Sleeping · wakes on message"],
    ["muted", "Sleeping · muted"],
    ["direct_mentions", "Sleeping · wakes on mention"],
  ] as const)("uses the configured %s wake policy", (wakePolicy, label) => {
    expect(runtimeStateLabel({ ...agent("sleeping"), wakePolicy })).toBe(label);
  });

  it("treats a missing Runtime observation as unverified, not healthy or failed", () => {
    expect(runtimeStatusTone()).toBe("attention");
    expect(activityLabel()).toBeUndefined();
  });

  it("reports retrying in amber with the actual attempt", () => {
    const value = agent("running");
    value.activity = { phase: "retrying", retryAttempt: 3, triggerMessageId: "message", triggerSequence: 1, startedAt: new Date().toISOString(), queuedTurns: 0, queuedTurnsExact: true };
    expect(runtimeStatusTone(value)).toBe("attention");
    expect(runtimeStateLabel(value)).toBe("Retrying (attempt 3)");
    expect(activityLabel(value)).toBe("Retrying (attempt 3)");
  });

  it.each([
    ["running", "Working…"], ["using_tools", "Using tools…"], ["responding", "Responding…"], ["canceling", "Canceling…"],
  ] as const)("preserves the reported %s activity without inventing Thinking", (phase, label) => {
    const value = agent("running");
    value.activity = { phase, triggerMessageId: "message", triggerSequence: 1, startedAt: new Date().toISOString(), queuedTurns: 0, queuedTurnsExact: true };
    expect(activityLabel(value)).toBe(label);
    expect(runtimeStatusTone(value)).toBe("working");
  });
});
