import type { Participant } from "@minu/channels-core/types";
import { describe, expect, it, vi } from "vitest";
import {
  composerEnterAction,
  composerSteering,
  confirmReviewedTarget,
  latestEditablePendingMessage,
  opensPendingEdit,
  parseSteeringAttempt,
  pendingMessageView,
  pendingMutationFailure,
  queuedSteerMessage,
  steeringBlockMessage,
  steeringSubmitFailure,
  type ComposerSteeringInput,
} from "../src/lib/steering";
import type { DeliveredMessage, SteeringEligibility, SteeringReceipt } from "../src/lib/steering-contract";
import { lookupSteering, mutationErrorOf, performSteering, resolvePendingMessageControl, resolveSteeringControl, type SteeringControl } from "../src/lib/steering-control";

const human: Participant = { id: "human", type: "human", handle: "david", status: "active" };
const builder: Participant = { id: "builder", type: "agent", handle: "builder", status: "active" };
const reviewer: Participant = { id: "reviewer", type: "agent", handle: "reviewer", status: "active" };
const working = { identityId: "builder", state: "running", activity: { phase: "running" as const, triggerSequence: 12 } };
const eligible: SteeringEligibility = { participantId: "builder", turnScope: "conversation", canSteer: true, targetToken: "token-a" };
const cleanDraft = { unresolvedAttempt: false, skill: false, images: false, reply: false, empty: false, tooLarge: false, recipientInvalid: false };
const base: ComposerSteeringInput = {
  controlAvailable: true, scope: "conversation", targets: ["builder"], participants: [human, builder, reviewer],
  agents: [working], eligibility: { status: "success", data: eligible }, draft: cleanDraft,
};

describe("composer keyboard classification", () => {
  const key = (modifiers: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey", boolean>>, value = "Enter") =>
    composerEnterAction({ key: value, metaKey: false, ctrlKey: false, shiftKey: false, ...modifiers });

  it("classifies Cmd/Ctrl+Shift+Enter as steering before the Cmd/Ctrl+Enter newline", () => {
    expect(key({ metaKey: true, shiftKey: true })).toBe("steer");
    expect(key({ ctrlKey: true, shiftKey: true })).toBe("steer");
    expect(key({ metaKey: true })).toBe("newline");
    expect(key({ ctrlKey: true })).toBe("newline");
  });

  it("keeps Enter submit, Shift+Enter native newline and other keys untouched", () => {
    expect(key({})).toBe("submit");
    expect(key({ shiftKey: true })).toBeUndefined();
    expect(key({ metaKey: true, shiftKey: true }, "Tab")).toBeUndefined();
  });
});

describe("composer steering eligibility", () => {
  const reason = (input: Partial<ComposerSteeringInput>, draft: Partial<typeof cleanDraft> = {}) => {
    const result = composerSteering({ ...base, ...input, draft: { ...cleanDraft, ...draft } });
    return result.ready ? "ready" : `${result.offered ? "offered" : "hidden"}:${result.reason}`;
  };

  it("never offers steering without real control routes or a working recipient", () => {
    expect(reason({ controlAvailable: false })).toBe("hidden:control_unavailable");
    expect(reason({ agents: [{ identityId: "builder", state: "idle" }] })).toBe("hidden:not_working");
    expect(reason({ agents: [{ ...working, activity: { phase: "canceling", triggerSequence: 12 } }] })).toBe("hidden:not_working");
    expect(reason({ targets: ["human"] })).toBe("hidden:not_working");
  });

  it("requires exactly one target and a fresh server decision for this exact scope", () => {
    expect(reason({ targets: ["builder", "reviewer"] })).toBe("offered:multiple_targets");
    expect(reason({ targets: ["@conversation", "builder"] })).toBe("offered:multiple_targets");
    expect(reason({ eligibility: { status: "pending" } })).toBe("offered:checking");
    expect(reason({ eligibility: { status: "error" } })).toBe("offered:check_failed");
    expect(reason({ eligibility: { status: "success", data: { ...eligible, participantId: "reviewer" } } })).toBe("offered:checking");
    expect(reason({ eligibility: { status: "success", data: { participantId: "builder", turnScope: "conversation", canSteer: false, reason: "unverified" } } })).toBe("offered:unverified");
    expect(reason({ eligibility: { status: "success", data: { ...eligible, turnScope: "thread" } } })).toBe("offered:other_scope");
  });

  it("blocks draft content steering cannot carry", () => {
    expect(reason({}, { unresolvedAttempt: true })).toBe("offered:unresolved");
    expect(reason({}, { skill: true })).toBe("offered:skill");
    expect(reason({}, { images: true })).toBe("offered:images");
    expect(reason({}, { reply: true })).toBe("offered:reply");
    expect(reason({}, { empty: true })).toBe("offered:empty");
    const ready = composerSteering(base);
    expect(ready).toEqual({ offered: true, participantId: "builder", ready: true, targetToken: "token-a" });
  });

  it("confirms only the reviewed token and never substitutes a newer turn", () => {
    expect(confirmReviewedTarget("token-a", "builder", "conversation", eligible)).toBeUndefined();
    expect(confirmReviewedTarget("token-a", "builder", "conversation", { ...eligible, targetToken: "token-b" })).toBe("target_changed");
    expect(confirmReviewedTarget("token-a", "builder", "conversation", { ...eligible, participantId: "reviewer" })).toBe("target_changed");
    expect(confirmReviewedTarget("token-a", "builder", "conversation", { participantId: "builder", turnScope: "conversation", canSteer: false, reason: "not_working" })).toBe("not_working");
  });
});

function fakeControl(submit: SteeringControl["submitSteering"]) {
  return {
    steeringEligibility: vi.fn(async () => eligible),
    submitSteering: vi.fn(submit),
    steeringReceipt: vi.fn<SteeringControl["steeringReceipt"]>(),
  } satisfies SteeringControl;
}

const receipt = (state: SteeringReceipt["state"]): SteeringReceipt => state === "not_delivered"
  ? { requestId: "request-1", messageId: "message-1", participantId: "builder", state, notDeliveredReason: "target_stale" }
  : { requestId: "request-1", messageId: "message-1", participantId: "builder", state };

describe("steering submission", () => {
  const request = (control: SteeringControl, refreshed: SteeringEligibility = eligible) => {
    const persisted: unknown[] = [];
    const run = performSteering(control, {
      conversationId: "conversation", participantId: "builder", reviewedToken: "token-a", body: "Use the smaller fix",
      refreshEligibility: async () => refreshed, persist: (attempt) => persisted.push(attempt), createId: () => "request-1",
    });
    return { run, persisted };
  };

  it("sends nothing when the pre-submit refresh shows a different turn", async () => {
    const control = fakeControl(async () => receipt("accepted"));
    const { run, persisted } = request(control, { ...eligible, targetToken: "token-b" });
    expect(await run).toEqual({ kind: "blocked", reason: "target_changed" });
    expect(control.submitSteering).not.toHaveBeenCalled();
    expect(persisted).toEqual([]);
  });

  it("persists the intent before submitting the reviewed token exactly once", async () => {
    const order: string[] = [];
    const control = fakeControl(async (_conversationId, submission) => {
      order.push(`submit:${submission.targetToken}:${submission.requestId}`);
      return receipt("accepted");
    });
    const persisted: unknown[] = [];
    const outcome = await performSteering(control, {
      conversationId: "conversation", participantId: "builder", reviewedToken: "token-a", body: "Guidance",
      pendingMessage: { messageId: "message-1", expectedRevision: 3 },
      refreshEligibility: async () => eligible, createId: () => "request-1",
      persist: (attempt) => { order.push(attempt ? "persist" : "clear"); persisted.push(attempt); },
    });
    expect(outcome).toEqual({ kind: "receipt", receipt: receipt("accepted") });
    expect(order).toEqual(["persist", "submit:token-a:request-1", "clear"]);
    expect(control.submitSteering.mock.calls[0]![1]).toEqual({ participantId: "builder", requestId: "request-1", targetToken: "token-a", body: "Guidance", pendingMessage: { messageId: "message-1", expectedRevision: 3 } });
  });

  it("keeps a lost response unresolved for lookup and never resubmits", async () => {
    const control = fakeControl(async () => { throw new TypeError("Failed to fetch"); });
    const { run, persisted } = request(control);
    const outcome = await run;
    expect(outcome.kind).toBe("unknown");
    expect(control.submitSteering).toHaveBeenCalledTimes(1);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ requestId: "request-1", targetToken: "token-a" });
  });

  it("treats unknown_outcome as uncertain but definitive codes as not sent", async () => {
    const unknown = request(fakeControl(async () => { throw Object.assign(new Error("x"), { status: 409, delivery: { code: "unknown_outcome" } }); }));
    expect((await unknown.run).kind).toBe("unknown");
    expect(unknown.persisted).toHaveLength(1);
    const stale = request(fakeControl(async () => { throw Object.assign(new Error("x"), { status: 409, code: "target_stale" }); }));
    expect((await stale.run).kind).toBe("rejected");
    expect(stale.persisted).toEqual([expect.objectContaining({ requestId: "request-1" }), undefined]);
  });

  it("retains pending/uncertain receipts for lookup and clears resolved ones", async () => {
    const uncertain = request(fakeControl(async () => receipt("uncertain")));
    await uncertain.run;
    expect(uncertain.persisted.at(-1)).toMatchObject({ receipt: { state: "uncertain" } });
    const notDelivered = request(fakeControl(async () => receipt("not_delivered")));
    await notDelivered.run;
    expect(notDelivered.persisted.at(-1)).toBeUndefined();
  });

  it("looks up receipts without dispatching and reports a missing record as not found", async () => {
    const control = fakeControl(async () => receipt("accepted"));
    control.steeringReceipt.mockRejectedValueOnce(Object.assign(new Error("missing"), { status: 404 }));
    expect(await lookupSteering(control, "conversation", "request-1")).toEqual({ kind: "not_found" });
    control.steeringReceipt.mockResolvedValueOnce(receipt("accepted"));
    expect(await lookupSteering(control, "conversation", "request-1")).toEqual({ kind: "receipt", receipt: receipt("accepted") });
    expect(control.submitSteering).not.toHaveBeenCalled();
  });
});

describe("contract parsing and gating", () => {
  it("recognizes only discriminated mutation errors", () => {
    expect(mutationErrorOf({ status: 409, delivery: { code: "sealed", current: { revision: 4, state: "sealed" } } })).toEqual({ code: "sealed", current: { revision: 4, state: "sealed" } });
    expect(mutationErrorOf({ code: "revision_conflict", current: { revision: "4", state: "pending" } })).toEqual({ code: "revision_conflict" });
    expect(mutationErrorOf(new Error("Local control request failed (500)"))).toBeUndefined();
    expect(mutationErrorOf({ code: "made_up" })).toBeUndefined();
    expect(steeringSubmitFailure(undefined)).toEqual({ kind: "unknown" });
  });

  it("maps edit/cancel races to honest outcomes", () => {
    expect(pendingMutationFailure({ code: "sealed" })).toBe("delivered");
    expect(pendingMutationFailure({ code: "revision_conflict", current: { revision: 3, state: "sealed" } })).toBe("delivered");
    expect(pendingMutationFailure({ code: "revision_conflict", current: { revision: 3, state: "canceled" } })).toBe("canceled");
    expect(pendingMutationFailure({ code: "revision_conflict", current: { revision: 3, state: "pending" } })).toBe("changed");
    expect(pendingMutationFailure({ code: "forbidden" })).toBe("forbidden");
    expect(pendingMutationFailure(undefined)).toBe("unknown");
  });

  it("enables live controls only with real client methods and a verified capability", () => {
    const methods = { steeringEligibility() {}, submitSteering() {}, steeringReceipt() {}, editPendingMessage() {}, cancelPendingMessage() {}, conversationMessages() {} };
    const enabled = { features: { messageSteering: true, pendingMessageEdits: true } };
    expect(resolveSteeringControl(methods, enabled)).toBe(methods);
    expect(resolvePendingMessageControl(methods, enabled)).toBe(methods);
    expect(resolveSteeringControl(methods, { features: { steer: true } })).toBeUndefined();
    expect(resolveSteeringControl({}, enabled)).toBeUndefined();
    expect(resolvePendingMessageControl({ editPendingMessage() {} }, enabled)).toBeUndefined();
  });

  it("restores only well-formed attempts for the same conversation", () => {
    const stored = JSON.stringify({ requestId: "r", conversationId: "conversation", participantId: "builder", targetToken: "t", body: "b" });
    expect(parseSteeringAttempt(stored, "conversation")).toMatchObject({ requestId: "r" });
    expect(parseSteeringAttempt(stored, "thread")).toBeUndefined();
    expect(parseSteeringAttempt("{", "conversation")).toBeUndefined();
    expect(parseSteeringAttempt(JSON.stringify({ ...JSON.parse(stored), receipt: { state: "bogus" } }), "conversation")).toBeUndefined();
  });
});

describe("pending message actions", () => {
  const message = (overrides: Partial<DeliveredMessage> = {}): DeliveredMessage => ({
    id: "message-1", conversationId: "conversation", sequence: 4, participantId: "human", body: "Queued", to: ["builder"],
    createdAt: "2026-11-29T10:00:00.000Z", delivery: { revision: 2, kind: "queued", state: "pending", editable: true }, ...overrides,
  });

  it("unlocks author actions only from the server projection", () => {
    expect(pendingMessageView(message(), "human")).toEqual({ kind: "queued", actions: true, steerTarget: "builder" });
    expect(pendingMessageView(message(), "someone-else")).toEqual({ kind: "queued", actions: false });
    expect(pendingMessageView(message({ delivery: { revision: 2, kind: "queued", state: "pending", editable: false } }), "human")).toEqual({ kind: "queued", actions: false });
    expect(pendingMessageView(message({ delivery: undefined }), "human")).toEqual({ kind: "none" });
    expect(pendingMessageView(message({ delivery: { revision: 3, kind: "queued", state: "sealed", editable: false } }), "human")).toEqual({ kind: "none" });
  });

  it("keeps authored skill invocations immutable even if marked editable", () => {
    expect(pendingMessageView(message({ authoredInvocationId: "invocation" }), "human")).toEqual({ kind: "queued", actions: false, note: "skill_immutable" });
  });

  it("allows edit/cancel but blocks conversion for images, several recipients or the whole conversation", () => {
    const image = { id: "a", kind: "image" as const, filename: "x.png", mediaType: "image/png" as const, byteLength: 1, width: 1, height: 1, sha256: "s" };
    expect(pendingMessageView(message({ attachments: [image] as never }), "human")).toEqual({ kind: "queued", actions: true, steerTarget: "builder", steerBlock: "images" });
    expect(pendingMessageView(message({ to: ["builder", "reviewer"] }), "human")).toEqual({ kind: "queued", actions: true, steerBlock: "multiple_targets" });
    expect(pendingMessageView(message({ to: ["@conversation"] }), "human")).toEqual({ kind: "queued", actions: true, steerBlock: "multiple_targets" });
  });

  it("explains a blocked conversion without promising a Send fallback", () => {
    expect(queuedSteerMessage("not_working", "@builder")).toBe("@builder isn’t working right now. This message stays queued.");
    expect(queuedSteerMessage("unsaved_edit", "@builder")).toBe("Save or discard your edit before steering.");
    expect(queuedSteerMessage("unverified", "@builder")).not.toContain("Send");
    expect(queuedSteerMessage("target_changed", "@builder")).toBe(steeringBlockMessage("target_changed", "@builder"));
  });

  it("shows canceled records and lookup-only receipts for the steering author", () => {
    expect(pendingMessageView(message({ delivery: { revision: 3, kind: "queued", state: "canceled", editable: false } }), "human")).toEqual({ kind: "canceled" });
    const steering = message({ delivery: { revision: 3, kind: "steering", state: "sealed", editable: false, receipt: receipt("uncertain") } });
    expect(pendingMessageView(steering, "human")).toMatchObject({ kind: "steering", canLookup: true });
    expect(pendingMessageView(steering, "someone-else")).toMatchObject({ kind: "steering", canLookup: false });
    expect(pendingMessageView(message({ delivery: { revision: 3, kind: "steering", state: "sealed", editable: false, receipt: receipt("accepted") } }), "human")).toMatchObject({ canLookup: false });
  });

  it("finds the viewer's newest still-editable message for Up from the composer", () => {
    const sealed = { revision: 3, kind: "queued" as const, state: "sealed" as const, editable: false };
    const messages = [
      message({ id: "older", sequence: 2 }),
      message({ id: "newest", sequence: 5 }),
      message({ id: "delivered", sequence: 6, delivery: sealed }),
      message({ id: "skill", sequence: 7, authoredInvocationId: "invocation" }),
      message({ id: "peer", sequence: 8, participantId: "someone-else" }),
    ];
    expect(latestEditablePendingMessage(messages, "human")?.id).toBe("newest");
    expect(latestEditablePendingMessage(messages, undefined)).toBeUndefined();
    expect(latestEditablePendingMessage([message({ delivery: sealed })], "human")).toBeUndefined();
  });

  it("opens an edit only on plain Up from a genuinely empty composer", () => {
    const up = { key: "ArrowUp", shiftKey: false, altKey: false, metaKey: false, ctrlKey: false };
    const empty = { body: "", skill: false, images: 0, reply: false };
    expect(opensPendingEdit(up, empty)).toBe(true);
    expect(opensPendingEdit({ ...up, key: "ArrowDown" }, empty)).toBe(false);
    expect(opensPendingEdit({ ...up, shiftKey: true }, empty)).toBe(false);
    expect(opensPendingEdit({ ...up, metaKey: true }, empty)).toBe(false);
    for (const draft of [{ body: " " }, { skill: true }, { images: 1 }, { reply: true }]) {
      expect(opensPendingEdit(up, { ...empty, ...draft })).toBe(false);
    }
  });
});
