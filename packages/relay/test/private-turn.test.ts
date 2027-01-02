import assert from "node:assert/strict";
import test from "node:test";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { ConversationRuntimeRelay, type AgentConversationBinding, type AgentRuntimePort, type RuntimePortTurn } from "../src/relay.ts";

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 3_000;
  while (!await check()) {
    assert.ok(Date.now() < deadline, "condition did not settle");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function fixture(t: test.TestContext) {
  const server = await createConversationHttpServer();
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const conversation = await client.createConversation({ participants: [{ id: "human", type: "human" }, { id: "agent", type: "agent" }] });
  const calls: Array<{ sessionId: string; turnId: string; input: string }> = [];
  const turns = new Map<string, RuntimePortTurn>();
  let hold = false, reply = "NO_UPDATE", interrupts = 0, wakes = 0, prepared = 0;
  let verifyNative: (() => Promise<void>) | undefined;
  const runtime: AgentRuntimePort = {
    async send() { throw new Error("No legacy send fallback"); },
    async messages() { throw new Error("No transcript result fallback"); },
    async status() { return [...turns.values()].some(turn => turn.status === "running") ? "working" : "idle"; },
    async startTurn(sessionId, turnId, input) {
      calls.push({ sessionId, turnId, input });
      const at = new Date().toISOString();
      const turn: RuntimePortTurn = { id: turnId, input, status: hold && input === "PRIVATE CHECK" ? "running" : "completed",
        response: { role: "assistant", content: input === "PRIVATE CHECK" ? reply : "Visible chat reply" }, createdAt: at, updatedAt: at };
      turns.set(turnId, turn);
      return { ...turn };
    },
    async turn(_sessionId, turnId) { return turns.get(turnId); },
    async interrupt() { interrupts++; for (const turn of turns.values()) if (turn.status === "running") turn.status = "interrupted"; },
  };
  const binding: AgentConversationBinding = { participantId: "agent", sessionId: "existing-session", runtime, verifyLease: async () => true,
    async ensureAwake() { wakes++; },
    async prepareNativeTurn(_trigger, _id, verify) { prepared++; verifyNative = verify; },
    clearNativeTurn() { verifyNative = undefined; },
  };
  const relay = new ConversationRuntimeRelay({ client, conversationId: conversation.id, bindings: [binding],
    cursorStore: server.service.storage, turnPollIntervalMs: 5 });
  await relay.start(); await relay.waitForIdle();
  t.after(async () => { await relay.stop(); await server.close(); });
  const controller = new AbortController();
  const run = (admit: (executing?: boolean) => Promise<void> = async () => {}) => relay.runPrivateTurn("agent", {
    id: `check-${calls.length}`, actorIdentityId: "human", signal: controller.signal, input: async () => "PRIVATE CHECK", admit,
  });
  return { relay, binding, runtime, calls, turns, server, client, conversation, controller, run,
    hold() { hold = true; }, reply(value: string) { reply = value; }, wakes: () => wakes, prepared: () => prepared,
    interrupts: () => interrupts, nativeVerify: () => verifyNative,
    complete() { for (const turn of turns.values()) if (turn.status === "running") { turn.status = "completed"; turn.response = { role: "assistant", content: reply }; } },
  };
}

test("private check shares the normal session/tools, stays out of chat/cursors and serializes queued live messages", async t => {
  const f = await fixture(t);
  f.hold();
  const pending = f.run();
  await until(() => f.calls.length === 1);
  assert.equal(f.calls[0].sessionId, "existing-session");
  assert.equal(f.relay.workSnapshot().activeTurns, 1);
  assert.equal(f.prepared(), 1);
  assert.ok(f.nativeVerify());
  await f.nativeVerify()!();
  await assert.rejects(f.run(), { reason: "agent_busy" });
  assert.deepEqual(await f.client.listMessages(f.conversation.id), []);
  assert.equal(await f.server.service.storage.getCursor(f.conversation.id, "agent"), 0);
  const live = await f.client.postMessage(f.conversation.id, { participantId: "human", body: "@agent Live question" });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.calls.length, 1, "live delivery must not overlap the check");
  f.complete();
  assert.equal((await pending).response?.content, "NO_UPDATE");
  await until(async () => (await f.client.listMessages(f.conversation.id)).length === 2);
  assert.equal(f.calls.length, 2);
  const messages = await f.client.listMessages(f.conversation.id);
  assert.deepEqual(messages.map(message => message.body), ["@agent Live question", "Visible chat reply"]);
  await until(async () => (await f.server.service.storage.getCursor(f.conversation.id, "agent")) === live.sequence);
});

test("private check uses the ordinary wake path and execution authorization without allocating a session", async t => {
  const f = await fixture(t);
  f.binding.isSleeping = true;
  let actor: string | undefined, admissions = 0, toolEvents = 0;
  f.runtime.activityEvents = async function* () {
    await until(() => f.calls.length > 0);
    yield { phase: "using_tools", observedAt: "2024-01-01T00:00:00Z" };
    yield { phase: "using_tools", observedAt: new Date().toISOString() };
  };
  f.hold();
  f.binding.authorizeExecution = async id => { actor = id; };
  const checking = f.relay.runPrivateTurn("agent", {
    id: "monitor", actorIdentityId: "human", signal: f.controller.signal, input: async () => "PRIVATE CHECK",
    async admit(executing) { assert.equal(executing, true); admissions++; },
    onToolActivity() { toolEvents++; },
  });
  await until(() => toolEvents > 0);
  f.complete();
  const result = await checking;
  assert.equal(toolEvents, 1);
  assert.equal(result.response?.content, "NO_UPDATE");
  assert.equal(f.wakes(), 1);
  assert.equal(actor, "human");
  assert.ok(admissions >= 2);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].sessionId, "existing-session");
  assert.deepEqual(await f.client.listMessages(f.conversation.id), []);
});

test("private check rejects empty/failed exact results and never substitutes transcript text or legacy send", async t => {
  const f = await fixture(t);
  f.reply("");
  await assert.rejects(f.run());
  await f.relay.waitForIdle();
  f.runtime.startTurn = async (_session, id, input) => ({ id, input, status: "failed", response: { role: "assistant", content: "REPORT\nstale text" }, createdAt: "now", updatedAt: "now" });
  await assert.rejects(f.run());
  await f.relay.waitForIdle();
  f.runtime.startTurn = undefined;
  await assert.rejects(f.run(), { reason: "agent_unavailable" });
  assert.deepEqual(await f.client.listMessages(f.conversation.id), []);
  assert.equal(await f.server.service.storage.getCursor(f.conversation.id, "agent"), 0);
});

test("cancellation during native-tool preparation fences a late handshake before live work can reuse the route", async t => {
  const f = await fixture(t);
  let entered = false, resolve!: () => void;
  const preparation = new Promise<void>(done => { resolve = done; });
  f.binding.prepareNativeTurn = async () => { entered = true; await preparation; };
  const pending = f.run();
  const rejected = assert.rejects(pending, { reason: "delivery_unknown" });
  await until(() => entered);
  f.controller.abort();
  await rejected;
  resolve();
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.run(), { reason: "agent_unavailable" });
  assert.equal(f.relay.agentWorkSnapshot("agent")?.stopRequested, true);
});

test("a rejected private dispatch never interrupts another turn", async t => {
  const f = await fixture(t);
  f.runtime.startTurn = async () => { throw new Error("Session already busy"); };
  await assert.rejects(f.run(), { reason: "delivery_unknown" });
  assert.equal(f.interrupts(), 0);
  assert.equal(f.relay.agentWorkSnapshot("agent")?.stopRequested, true);
});

test("uncertain private interruption fences the existing route instead of overlapping live or scheduled work", async t => {
  const f = await fixture(t);
  f.hold();
  f.runtime.interrupt = async () => { throw new Error("unconfirmed interrupt"); };
  const pending = f.run();
  const rejected = assert.rejects(pending, { reason: "delivery_unknown" });
  await until(() => f.calls.length === 1);
  f.controller.abort();
  await rejected;
  await assert.rejects(f.run(), { reason: "agent_unavailable" });
  await f.client.postMessage(f.conversation.id, { participantId: "human", body: "@agent Do not overlap" });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.calls.length, 1);
  assert.equal(f.relay.agentWorkSnapshot("agent")?.stopRequested, true);
  assert.equal((await f.client.listMessages(f.conversation.id)).length, 1);
});

test("Stop and cancellation interrupt only the reserved check and do not emit public notices", async t => {
  for (const stop of [false, true]) {
    const f = await fixture(t);
    f.hold();
    const pending = f.run();
    const rejected = assert.rejects(pending);
    await until(() => f.calls.length === 1);
    if (stop) await f.relay.stopBinding("agent", "human"); else f.controller.abort();
    await rejected;
    await f.relay.waitForIdle();
    assert.equal(f.interrupts(), 1);
    assert.equal(f.nativeVerify(), undefined);
    assert.deepEqual(await f.client.listMessages(f.conversation.id), []);
    assert.equal(await f.server.service.storage.getCursor(f.conversation.id, "agent"), 0);
  }
});
