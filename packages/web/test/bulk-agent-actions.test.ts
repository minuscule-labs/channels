import { describe, expect, test } from "vitest";
import type { LocalAgentActionReceipt, LocalBulkAgentLifecycleResult, LocalConversationAgent } from "@minu/channels-control/contracts";
import { LOCAL_CONTROL_PROTOCOL_VERSION } from "@minu/channels-control/contracts";
import type { Participant } from "@minu/channels-core/types";
import { bulkActionLabel, bulkActionRequest, bulkResultLabel, bulkRetryAction, bulkRetryReceipts, bulkSessionTargets, bulkSessionBlockReason, latestBulkReceipt, receiptBulkAction, type BulkAgentAction } from "../src/lib/bulk-agent-actions";
import { pendingAgentInspection } from "../src/lib/agent-diagnostics";

function participant(id: string, type: Participant["type"] = "agent", status: Participant["status"] = "active"): Participant {
  return { id, type, status, displayName: id };
}
function agent(id: string, state: LocalConversationAgent["state"] = "idle"): LocalConversationAgent {
  return { workspaceId: "workspace", conversationId: "conversation", identityId: id, state,
    capabilities: { start: state === "unbound" || state === "stopped", replace: state !== "unbound" && state !== "running" && state !== "uncertain" && state !== "starting",
      stop: state !== "unbound", interrupt: false, steer: false, reconnect: false } };
}
const failed: LocalBulkAgentLifecycleResult = { identityId: "builder", outcome: "failed", reason: "unavailable" };
function retryReceipt(state: LocalAgentActionReceipt["state"]): LocalAgentActionReceipt {
  return { requestId: "retry", protocolVersion: LOCAL_CONTROL_PROTOCOL_VERSION, conversationId: "conversation", identityId: "builder", action: "replace-fresh", state, requestedAt: 100,
    ...(state !== "pending" ? { completedAt: 200 } : {}) };
}

describe("bulk session action projection", () => {
  test("previews only current agent/service targets and distinguishes disabled membership from a disabled binding", () => {
    const participants = [participant("human", "human"), participant("idle"), participant("paused"), participant("unbound"), participant("service", "service"),
      participant("disabled-member", "agent", "disabled"), participant("disabled-binding"), participant("busy"), participant("uncertain"), participant("unsupported"), participant("missing")];
    const agents = new Map(participants.filter(p => p.id !== "missing").map(p => [p.id, agent(p.id)]));
    agents.set("paused", agent("paused", "stopped"));
    agents.set("unbound", agent("unbound", "unbound"));
    agents.set("disabled-binding", agent("disabled-binding", "disabled"));
    agents.set("busy", agent("busy", "running"));
    agents.set("uncertain", agent("uncertain", "uncertain"));
    agents.set("unsupported", { ...agent("unsupported"), capabilities: { ...agent("unsupported").capabilities, replace: false } });
    const targets = bulkSessionTargets(participants, agents, true);
    expect(targets.filter(t => t.eligible).map(t => t.participant.id)).toEqual(["idle", "paused", "unbound", "service", "disabled-binding"]);
    expect(targets.filter(t => !t.eligible).map(t => [t.participant.id, t.reason])).toEqual([
      ["disabled-member", "Disabled participant"], ["busy", "Busy"], ["uncertain", "Status uncertain"], ["unsupported", "New session unavailable"], ["missing", "Status unavailable"],
    ]);
    expect(targets.some(t => t.participant.id === "human")).toBe(false);
  });

  test("cached status cannot enable session actions after a failed status refresh", () => {
    const view = agent("builder");
    const targets = bulkSessionTargets([participant("builder")], new Map([["builder", view]]), false);
    expect(targets[0]).toMatchObject({ eligible: false, reason: "Status unavailable" });
    expect(bulkRetryAction("replace-fresh", failed, targets[0], view)).toBeUndefined();
    expect(bulkSessionTargets([participant("builder")], undefined, true)[0]!.eligible).toBe(false);
  });

  test.each([
    ["start", "start-all", "Start eligible agents"], ["stop", "stop-all", "Stop active agents"],
    ["replace", "replace-all", "New sessions with context"], ["replace-fresh", "replace-all-fresh", "Fresh sessions"],
  ] as const)("preserves %s intent in wire action, receipt projection and pending inspection", (action, wire, label) => {
    expect(bulkActionRequest(action)).toBe(wire);
    expect(receiptBulkAction(wire)).toBe(action);
    expect(bulkActionLabel(action)).toBe(label);
    expect(pendingAgentInspection("builder", { bulk: { action, requestedAt: 123, identityIds: new Set(["builder"]) } }))
      .toEqual({ label: `Bulk ${label}`, requestedAt: 123 });
    expect(pendingAgentInspection("other", { bulk: { action, requestedAt: 123, identityIds: new Set(["builder"]) } })).toBeUndefined();
  });

  for (const action of ["replace", "replace-fresh"] as const) {
    test(`${action} retries bound/paused sessions by replacement and unbound sessions by start in the original mode`, () => {
      for (const state of ["idle", "stopped", "disabled", "offline", "unbound"] as const) {
        const view = agent("builder", state);
        const target = bulkSessionTargets([participant("builder")], new Map([["builder", view]]), true)[0];
        expect(bulkRetryAction(action, failed, target, view)).toBe(state === "unbound"
          ? action === "replace-fresh" ? "start-fresh" : "start"
          : action === "replace-fresh" ? "replace-fresh" : "replace");
      }
    });
  }

  test("no retry is offered for success, skipped/uncertain results, pending or unconfirmed retries, or busy/unknown targets", () => {
    const view = agent("builder");
    const target = bulkSessionTargets([participant("builder")], new Map([["builder", view]]), true)[0];
    for (const outcome of ["started", "stopped", "skipped"] as const) {
      expect(bulkRetryAction("replace-fresh", { ...failed, outcome, reason: "uncertain" }, target, view)).toBeUndefined();
    }
    expect(bulkRetryAction("replace-fresh", { ...failed, reason: "uncertain" }, target, view)).toBeUndefined();
    for (const state of ["pending", "succeeded", "unconfirmed"] as const) {
      expect(bulkRetryAction("replace-fresh", failed, target, view, retryReceipt(state))).toBeUndefined();
    }
    expect(bulkRetryAction("replace-fresh", failed, target, view, retryReceipt("failed"))).toBe("replace-fresh");
    for (const state of ["running", "starting", "uncertain"] as const) {
      const busy = agent("builder", state);
      const target = bulkSessionTargets([participant("builder")], new Map([["builder", busy]]), true)[0];
      expect(bulkRetryAction("replace-fresh", failed, target, busy)).toBeUndefined();
    }
  });

  test("a pending bulk receipt from another tab wins over old results; completed receipts retain their own identity", () => {
    const old = { ...retryReceipt("succeeded"), identityId: undefined, requestId: "old", action: "replace-all-fresh" as const };
    const pending = { ...old, requestId: "other-tab", action: "replace-all" as const, state: "pending" as const, completedAt: undefined };
    expect(latestBulkReceipt([old, pending])).toEqual(pending);
    expect(latestBulkReceipt([pending, old])).toEqual(pending);
    expect(latestBulkReceipt([{ ...old, state: "unconfirmed", completedAt: undefined }, pending])).toEqual(pending);
    const completed = { ...pending, state: "failed" as const, completedAt: 300 };
    expect(latestBulkReceipt([old, completed])).toEqual(completed);
    expect(latestBulkReceipt([retryReceipt("pending")])).toBeUndefined();
  });

  test("whole-group replacements stay blocked for unknown outcomes while safe failed-target retries remain possible", () => {
    expect(bulkSessionBlockReason([retryReceipt("unconfirmed")])).toContain("Inspect");
    const skipped = { ...retryReceipt("succeeded"), results: [{ identityId: "builder", outcome: "skipped" as const, reason: "uncertain" as const }] };
    expect(bulkSessionBlockReason([skipped])).toContain("Inspect");
    expect(bulkSessionBlockReason([retryReceipt("unconfirmed"), retryReceipt("failed")])).toContain("Inspect");
    expect(bulkSessionBlockReason([{ ...retryReceipt("succeeded"), results: [failed] }])).toBeUndefined();
    expect(bulkSessionBlockReason([retryReceipt("failed")])).toBeUndefined();
  });

  test("retry projection ignores prior receipts and other actions until a new matching request exists", () => {
    const previous = retryReceipt("succeeded");
    const intents = new Map([["builder", { action: "replace-fresh" as const, previousRequestId: previous.requestId }]]);
    expect(bulkRetryReceipts(intents, [previous]).size).toBe(0);
    expect(bulkRetryReceipts(intents, [{ ...previous, requestId: "other-intent", action: "stop" }]).size).toBe(0);
    const accepted = { ...previous, requestId: "new-retry", state: "pending" as const, completedAt: undefined };
    expect(bulkRetryReceipts(intents, [accepted]).get("builder")).toEqual(accepted);
    expect(bulkRetryReceipts(new Map(), [accepted]).size).toBe(0);
  });

  test("successful retries replace old failure labels without enabling another replacement", () => {
    expect(bulkResultLabel(failed)).toBe("failed");
    expect(bulkResultLabel(failed, retryReceipt("pending"))).toBe("retry pending");
    expect(bulkResultLabel(failed, retryReceipt("unconfirmed"))).toBe("retry outcome unconfirmed");
    expect(bulkResultLabel(failed, retryReceipt("failed"))).toBe("retry failed");
    expect(bulkResultLabel(failed, retryReceipt("succeeded"))).toBe("started");
    expect(bulkResultLabel(failed, { ...retryReceipt("succeeded"), action: "stop" })).toBe("stopped");
  });

  test("legacy bulk Start/Stop retries retain their existing meaning", () => {
    for (const [action, state, expected] of [["start", "stopped", "start"], ["start", "disabled", "replace"], ["stop", "running", "stop"]] as const) {
      const view = agent("builder", state);
      const target = bulkSessionTargets([participant("builder")], new Map([["builder", view]]), true)[0];
      expect(bulkRetryAction(action as BulkAgentAction, failed, target, view)).toBe(expected);
    }
    expect(receiptBulkAction("replace-fresh")).toBeUndefined();
  });
});
