import assert from "node:assert/strict";
import test from "node:test";
import type { SteeringReceipt } from "@minu/channels-core";
import { DeliveryControlError, SteeringControl } from "../src/steering-control.ts";
import type { LocalControlAgentLifecyclePort, LocalControlConversationDirectory } from "../src/server.ts";

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("a missing receipt is a lookup-only not-found result", async () => {
  const control = new SteeringControl({
    async deliveryOperation() { return { error: { code: "target_unavailable" } }; },
  } as unknown as LocalControlConversationDirectory);
  await assert.rejects(control.receipt("conversation", "author", "request_1234567890"), error =>
    error instanceof DeliveryControlError && error.status === 404);
});

test("receipt lookup after persistence cannot recover a still-live steering submit as uncertain", async () => {
  const committed = gate(), release = gate();
  let receipt: SteeringReceipt = { requestId: "request_1234567890", messageId: "message", participantId: "agent", state: "pending" };
  let dispatches = 0;
  let creates = 0;
  const directory = {
    async deliveryOperation(_conversationId: string, input: Record<string, unknown>) {
      switch (input.operation) {
        case "create":
          if (creates++ > 0) return { created: false, receipt };
          // The durable record and invalidation are visible before transport returns.
          committed.resolve();
          await release.promise;
          return { created: true, receipt };
        case "read":
          if (input.recover && receipt.state === "pending") receipt = { ...receipt, state: "uncertain" };
          return { receipt };
        case "claim": return { claimed: receipt.state === "pending" };
        case "authorize": return {};
        case "settle":
          if (receipt.state === "pending") receipt = { ...receipt, state: "accepted" };
          return {};
        default: throw new Error(`Unexpected operation ${input.operation}`);
      }
    },
  } as unknown as LocalControlConversationDirectory;
  const lifecycle = {
    async steerReviewed() { dispatches += 1; return { state: "accepted" }; },
  } as unknown as LocalControlAgentLifecyclePort;
  const control = new SteeringControl(directory, lifecycle);
  const input = {
    requestId: receipt.requestId, participantId: "agent", targetToken: "reviewed", body: "guidance",
  };
  const submitted = control.submit("conversation", "author", input);
  let duplicate: Promise<SteeringReceipt> | undefined;
  try {
    await committed.promise;
    duplicate = control.submit("conversation", "author", input);
    assert.equal((await control.receipt("conversation", "author", receipt.requestId)).state, "pending");
  } finally {
    release.resolve();
    await submitted;
    await duplicate;
  }
  assert.equal(receipt.state, "accepted");
  assert.equal(dispatches, 1);
  assert.equal(creates, 2, "the duplicate must still check the durable request record");
});
