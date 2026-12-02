import assert from "node:assert/strict";
import test from "node:test";
import { access, chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { ConversationRuntimeRelay, type AgentRuntimePort } from "@minu/channels-relay";
import { reviewedRuntimeRoot } from "./runtime-prerequisites.ts";

// Cross-repository development proof. CI/reviewer supplies the exact built Runtime
// under review; never silently load the legacy sibling checkout.
test("Relay exact reviewed token reaches the built Codex managed worker/native turn", { timeout: 15_000 }, async t => {
  const root = reviewedRuntimeRoot(process.env);
  if (!root) { t.skip("Set MINU_RUNTIME_ROOT to the exact built Runtime under review"); return; }
  const fixture = resolve(root, "packages/codex/dist/test/fixtures/app-server.js");
  await access(fixture);
  const loaded = await import(pathToFileURL(resolve(root, "packages/codex/dist/src/index.js")).href);
  type Runtime = AgentRuntimePort & {
    startManaged(config: { cwd: string }, owner: string): Promise<{ id: string }>;
    forceStopManaged(id: string, owner: string): Promise<void>;
  };
  const Constructor = loaded.CodexAgentRuntime as new (options: object) => Runtime;
  const directory = await realpath(await mkdtemp(join(tmpdir(), "steering-runtime-")));
  const logPath = join(directory, "native.jsonl");
  const runtime = new Constructor({ command: process.execPath,
    args: [fixture, "held", logPath], managedRoot: join(directory, "managed"), requestTimeoutMs: 1000, shutdownTimeoutMs: 100 });
  const server = await createConversationHttpServer();
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  let sessionId: string | undefined;
  let relay: ConversationRuntimeRelay | undefined;
  const owner = "steering-integration-owner";
  try {
    const session = await runtime.startManaged({ cwd: directory }, owner);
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
    // Native-stop acknowledgement can precede the managed worker's last writes.
    // Prove worker absence before removing its registry and temporary directory.
    if (sessionId) await runtime.forceStopManaged(sessionId, owner);
    await server.close(); await rm(directory, { recursive: true, force: true });
  }
});

test("Relay reviewed token reaches an exact-steering Pi managed worker without retargeting", { timeout: 15_000 }, async t => {
  const root = reviewedRuntimeRoot(process.env);
  if (!root) { t.skip("Set MINU_RUNTIME_ROOT to the exact built Runtime under review"); return; }
  const loaded = await import(pathToFileURL(resolve(root, "packages/pi/dist/src/index.js")).href);
  type Runtime = AgentRuntimePort & {
    startManaged(config: { cwd: string }, owner: string): Promise<{ id: string }>;
    forceStopManaged(id: string, owner: string): Promise<void>;
  };
  const runtime = new (loaded.PiAgentRuntime as new () => Runtime)();
  assert.equal(typeof runtime.steerTurn, "function", "Pinned Runtime must implement Pi exact-turn steering");
  const fixture = resolve(root, "packages/pi/dist/test/fixtures/steering-rpc.js");
  await access(fixture); await chmod(fixture, 0o700);
  const directory = await realpath(await mkdtemp(join(tmpdir(), "steering-pi-runtime-")));
  const saved = { PI_COMMAND: process.env.PI_COMMAND, MINU_RUNTIME_DIR: process.env.MINU_RUNTIME_DIR,
    MINU_PI_STEERING_LOG: process.env.MINU_PI_STEERING_LOG };
  Object.assign(process.env, { PI_COMMAND: fixture, MINU_RUNTIME_DIR: join(directory, "registry"), MINU_PI_STEERING_LOG: join(directory, "native.jsonl") });
  const owner = "steering-pi-integration-owner";
  let id: string | undefined, relay: ConversationRuntimeRelay | undefined;
  const server = await createConversationHttpServer();
  try {
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    id = (await runtime.startManaged({ cwd: directory }, owner)).id;
    const conversation = await client.createConversation({ participants: [{ id: "human", type: "human" }, { id: "agent", type: "agent" }] });
    relay = new ConversationRuntimeRelay({ client, conversationId: conversation.id,
      bindings: [{ participantId: "agent", sessionId: id, runtime, verifyLease: async () => true }], turnPollIntervalMs: 5 });
    await relay.start();
    await client.postMessage(conversation.id, { participantId: "human", body: "@agent start", to: ["agent"] });
    const deadline = Date.now() + 5000;
    let eligibility = await relay.steeringEligibility("agent");
    while (!eligibility.canSteer && Date.now() < deadline) { await new Promise(resolve => setTimeout(resolve, 10)); eligibility = await relay.steeringEligibility("agent"); }
    assert.equal(eligibility.canSteer, true);
    if (!eligibility.canSteer) throw new Error("Verified Pi worker was not steerable");
    assert.deepEqual(await relay.steerReviewed("agent", eligibility.targetToken, "focus"), { state: "accepted" });
    await runtime.interrupt!(id);
    while (await runtime.status(id) === "working" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await relay.steerReviewed("agent", eligibility.targetToken, "stale")).state, "not_delivered");
    const calls = (await readFile(join(directory, "native.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(calls.filter(call => call.type === "steer").map(call => call.message), ["focus"]);
  } finally {
    await relay?.stop();
    if (id) await runtime.forceStopManaged(id, owner);
    await server.close();
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(directory, { recursive: true, force: true });
  }
});

test("Relay reviewed token reaches Claude native hook guidance without creating a later turn", { timeout: 40_000 }, async t => {
  const root = reviewedRuntimeRoot(process.env);
  if (!root) { t.skip("Set MINU_RUNTIME_ROOT to the exact built Runtime under review"); return; }
  const loaded = await import(pathToFileURL(resolve(root, "packages/claude-code/dist/src/index.js")).href);
  assert.equal(typeof loaded.ClaudeCodeAgentRuntime.prototype.steerTurn, "function", "Pinned Runtime must implement Claude exact-turn steering");
  const fixturePath = resolve(root, "packages/claude-code/dist/test/fixtures/steering-runtime.js");
  await access(fixturePath);
  const fixture = await import(pathToFileURL(fixturePath).href);
  const f = await fixture.steeringFixture();
  const server = await createConversationHttpServer();
  let relay: ConversationRuntimeRelay | undefined;
  try {
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    const conversation = await client.createConversation({ participants: [{ id: "human", type: "human" }, { id: "agent", type: "agent" }] });
    relay = new ConversationRuntimeRelay({ client, conversationId: conversation.id,
      bindings: [{ participantId: "agent", sessionId: f.id, runtime: f.runtime, verifyLease: async () => true }], turnPollIntervalMs: 5 });
    await relay.start();
    await client.postMessage(conversation.id, { participantId: "human", body: "@agent start", to: ["agent"] });
    const deadline = Date.now() + 15000;
    let eligibility = await relay.steeringEligibility("agent");
    while (!eligibility.canSteer && Date.now() < deadline) { await new Promise(resolve => setTimeout(resolve, 20)); eligibility = await relay.steeringEligibility("agent"); }
    assert.equal(eligibility.canSteer, true);
    if (!eligibility.canSteer) throw new Error("Verified Claude native hooks were not steerable");
    assert.deepEqual(await relay.steerReviewed("agent", eligibility.targetToken, "guidance for reviewed Claude turn"), { state: "accepted" });
    f.release();
    while (await f.runtime.status(f.id) === "working" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(await f.runtime.status(f.id), "idle");
    assert.equal((await relay.steerReviewed("agent", eligibility.targetToken, "must not retarget")).state, "not_delivered");
    assert.equal(f.provider.calls(), 2);
    assert.equal((await f.steeringCalls()).length, 1);
  } finally {
    await relay?.stop();
    await f.close();
    await server.close();
  }
});
