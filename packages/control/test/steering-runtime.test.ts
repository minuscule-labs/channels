import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { ConversationRuntimeRelay, type AgentRuntimePort } from "@minu/channels-relay";

// Cross-repository development proof. CI/reviewer supplies the exact built Runtime
// under review; never silently load the legacy sibling checkout.
test("Relay exact reviewed token reaches the built Codex managed worker/native turn", { timeout: 15_000 }, async t => {
  const root = process.env.MINU_RUNTIME_ROOT;
  if (!root) { t.skip("Set MINU_RUNTIME_ROOT to the exact built Runtime under review"); return; }
  const loaded = await import(pathToFileURL(resolve(root, "packages/codex/dist/src/index.js")).href);
  type Runtime = AgentRuntimePort & { startManaged(config: { cwd: string }, owner: string): Promise<{ id: string }>; stop(id: string): Promise<void> };
  const Constructor = loaded.CodexAgentRuntime as new (options: object) => Runtime;
  const directory = await realpath(await mkdtemp(join(tmpdir(), "steering-runtime-")));
  const logPath = join(directory, "native.jsonl");
  const runtime = new Constructor({ command: process.execPath,
    args: [resolve(root, "packages/codex/dist/test/fixtures/app-server.js"), "held", logPath], managedRoot: join(directory, "managed"), requestTimeoutMs: 1000, shutdownTimeoutMs: 100 });
  const server = await createConversationHttpServer();
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  let sessionId: string | undefined;
  let relay: ConversationRuntimeRelay | undefined;
  try {
    const session = await runtime.startManaged({ cwd: directory }, "steering-integration-owner");
    sessionId = session.id;
    const conversation = await client.createConversation({ participants: [{ id: "human", type: "human" }, { id: "agent", type: "agent" }] });
    relay = new ConversationRuntimeRelay({ client, conversationId: conversation.id,
      bindings: [{ participantId: "agent", sessionId: session.id, runtime, verifyLease: async () => true }], turnPollIntervalMs: 5 });
    await relay.start();
    await client.postMessage(conversation.id, { participantId: "human", body: "@agent start", to: ["agent"] });
    let eligibility = await relay.steeringEligibility("agent");
    const deadline = Date.now() + 5000;
    while (!eligibility.canSteer && Date.now() < deadline) { await new Promise(resolve => setTimeout(resolve, 10)); eligibility = await relay.steeringEligibility("agent"); }
    assert.equal(eligibility.canSteer, true);
    if (!eligibility.canSteer) throw new Error("Verified Codex worker was not steerable");
    assert.deepEqual(await relay.steerReviewed("agent", eligibility.targetToken, "focus"), { state: "accepted" });
    const calls = (await readFile(logPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(calls.filter(call => call.method === "turn/steer").length, 1);
    assert.equal(calls.find(call => call.method === "turn/steer").params.expectedTurnId, "native-turn-1");
    await runtime.interrupt!(session.id);
    while (await runtime.status(session.id) === "working" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await relay.steerReviewed("agent", eligibility.targetToken, "stale")).state, "not_delivered");
    const after = (await readFile(logPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(after.filter(call => call.method === "turn/steer").length, 1);
  } finally {
    if (sessionId) await runtime.interrupt!(sessionId).catch(() => undefined);
    await relay?.stop();
    if (sessionId) await runtime.stop(sessionId);
    await server.close(); await rm(directory, { recursive: true, force: true });
  }
});
