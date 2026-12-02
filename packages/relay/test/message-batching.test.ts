import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  ConversationClient, ConversationService, InMemoryConversationStorage, createConversationHttpServer,
  type ConversationMessage, type CreateResponseInput,
} from "@minu/channels-core";
import { InMemoryRelayBindingStore } from "../src/binding-store.ts";
import { selectMessageBatch } from "../src/message-batches.ts";
import { ConversationRuntimeRelay, type AgentConversationBinding, type AgentRuntimePort, type RuntimePortTurn } from "../src/relay.ts";

class Runtime implements AgentRuntimePort {
  readonly turns: RuntimePortTurn[] = [];
  startCount = 0;
  async send(): Promise<void> { throw new Error("Unexpected legacy dispatch"); }
  async messages() { return []; }
  async status(): Promise<"working" | "idle"> { return this.turns.some(turn => turn.status === "running") ? "working" : "idle"; }
  async turn(_session: string, id: string) { return this.turns.find(turn => turn.id === id); }
  async startTurn(_session: string, id: string, input: string) {
    this.startCount += 1;
    const existing = this.turns.find(turn => turn.id === id);
    if (existing) return existing;
    const now = new Date().toISOString();
    const turn: RuntimePortTurn = { id, input, status: "running", createdAt: now, updatedAt: now };
    this.turns.push(turn);
    return turn;
  }
  complete() {
    const turn = this.turns.find(turn => turn.status === "running");
    assert.ok(turn, "Expected a running turn");
    turn.status = "completed";
    turn.response = { role: "assistant", content: `reply ${this.turns.indexOf(turn) + 1}` };
  }
  async interrupt() {
    const turn = this.turns.find(turn => turn.status === "running");
    if (turn) turn.status = "interrupted";
  }
}
async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Condition not met");
}
async function fixture(t: TestContext) {
  const publicStore = new InMemoryConversationStorage();
  const server = await createConversationHttpServer({ service: new ConversationService(publicStore) });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const conversation = await client.createConversation({ participants: [
    { id: "user", type: "human" }, { id: "agent", type: "agent" }, { id: "peer", type: "agent" },
  ] });
  const store = new InMemoryRelayBindingStore(), runtime = new Runtime();
  const relays: ConversationRuntimeRelay[] = [];
  t.after(async () => { for (const relay of relays) await relay.stop(); await server.close(); });
  return {
    client, publicStore, server, conversation, store, runtime,
    post: (body: string, to = ["agent"], participantId = "user") => client.postMessage(conversation.id, { participantId, body, to }),
    relay: (binding: Partial<AgentConversationBinding> = {}, relayClient = client, persistent = true) => {
      const relay = new ConversationRuntimeRelay({ client: relayClient, conversationId: conversation.id,
        cursorStore: persistent ? store : undefined, catchUpPageSize: 2, turnPollIntervalMs: 5,
        bindings: [{ participantId: "agent", sessionId: "session", runtime, ...binding }],
      });
      relays.push(relay); return relay;
    },
  };
}
const input = { conversationId: "chat", participantId: "agent", scope: "session", afterSequence: 0 };
function message(sequence: number, patch: Partial<ConversationMessage> = {}): ConversationMessage {
  return { id: `m${sequence}`, conversationId: "chat", participantId: "user", body: `body ${sequence}`,
    sequence, to: ["agent"], createdAt: new Date().toISOString(), ...patch };
}
const wakes = (message: ConversationMessage) => message.to.includes("agent") && message.delivery?.state !== "canceled";

test("selection preserves intervening context and stops at skill/steering boundaries", () => {
  for (const patch of [
    { authoredInvocationId: "invocation" },
    { authoredSkill: { name: "Skill", documentId: "skill", source: "channel" as const, revision: 1 } },
    { delivery: { kind: "steering" as const, state: "sealed" as const, revision: 1, editable: false } },
  ]) {
    const group = selectMessageBatch(input, [message(1), message(2, { to: [] }), message(3), message(4, patch), message(5)], wakes, 20, 4000)!;
    assert.deepEqual(group.batch.requestIds, ["m1", "m3"]);
    assert.deepEqual(group.messages.map(message => message.sequence), [1, 2, 3]);
    assert.equal(group.batch.triggerSequence, 3);
    assert.equal(selectMessageBatch(input, [message(4, patch), message(5)], wakes, 20, 4000), undefined);
  }
});
test("selection bounds count/token usage without dropping a single oversized input", () => {
  assert.deepEqual(selectMessageBatch(input, [message(1), message(2), message(3)], wakes, 2, 4000)!.batch.requestIds, ["m1", "m2"]);
  assert.deepEqual(selectMessageBatch(input, [message(1, { body: "x".repeat(500) }), message(2)], wakes, 20, 10)!.batch.requestIds, ["m1"]);
  const group = selectMessageBatch(input, [message(1), message(2), message(3)], wakes, 20, 30)!;
  assert.deepEqual(group.batch.requestIds, ["m1"]);
  assert.equal(group.batch.maxMessages, 20);
  const canceled = message(2, { delivery: { kind: "queued", state: "canceled", revision: 2, editable: false } });
  assert.deepEqual(selectMessageBatch(input, [message(1), canceled, message(3)], wakes, 20, 4000)!.batch.requestIds, ["m1", "m3"]);
});

test("backlog spans catch-up pages, retains every required input and keeps original messages", async t => {
  const f = await fixture(t);
  const first = await f.post("FIRST_PENDING");
  await f.post("INTERVENING_UPDATE", [], "peer");
  const last = await f.post("LATEST_PENDING");
  await f.post("LATEST_CONTEXT", [], "peer");
  const relay = f.relay({ maxMessages: 4 });
  await relay.start();
  await until(() => f.runtime.turns.length === 1);
  const prompt = f.runtime.turns[0]!.input;
  assert.match(prompt, /Pending messages 2/);
  assert.ok(prompt.indexOf("FIRST_PENDING") < prompt.indexOf("INTERVENING_UPDATE"));
  assert.ok(prompt.indexOf("INTERVENING_UPDATE") < prompt.indexOf("LATEST_PENDING"));
  assert.match(prompt, /LATEST_CONTEXT/);
  assert.equal((prompt.match(/← PENDING INPUT/g) ?? []).length, 2);
  assert.equal(relay.workSnapshot().queuedTurns, 0);
  f.runtime.complete();
  await until(async () => await f.store.getCursor(f.conversation.id, "agent") === last.sequence);
  await relay.waitForIdle();
  const messages = await f.client.listMessages(f.conversation.id);
  assert.equal(messages.length, 5);
  assert.equal(messages[0]!.id, first.id);
  assert.equal(messages[2]!.id, last.id);
  assert.equal(f.runtime.turns.length, 1);
});

test("messages arriving during work form the next snapshot and never wake on unaddressed peer replies", async t => {
  const f = await fixture(t);
  await f.post("FIRST");
  const relay = f.relay({ wakePolicy: "all_messages" });
  await relay.start(); await until(() => f.runtime.turns.length === 1);
  await f.post("QUEUED_ONE");
  await f.post("PEER_CONTEXT", [], "peer");
  await f.post("QUEUED_TWO");
  f.runtime.complete(); await until(() => f.runtime.turns.length === 2);
  assert.match(f.runtime.turns[1]!.input, /QUEUED_ONE[\s\S]*PEER_CONTEXT[\s\S]*QUEUED_TWO/);
  assert.equal((f.runtime.turns[1]!.input.match(/← PENDING INPUT/g) ?? []).length, 2);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /QUEUED_ONE/);
  const later = await f.post("AFTER_SNAPSHOT");
  assert.doesNotMatch(f.runtime.turns[1]!.input, /AFTER_SNAPSHOT/);
  f.runtime.complete(); await until(() => f.runtime.turns.length === 3);
  assert.match(f.runtime.turns[2]!.input, /AFTER_SNAPSHOT/);
  f.runtime.complete();
  await until(async () => await f.store.getCursor(f.conversation.id, "agent") === later.sequence);
  await relay.waitForIdle();
  assert.equal(f.runtime.turns.length, 3);
});

test("context limits split excess backlog into bounded groups", async t => {
  const f = await fixture(t);
  for (let i = 1; i <= 5; i++) await f.post(`PENDING_${i}`);
  const relay = f.relay({ maxMessages: 2 });
  await relay.start(); await until(() => f.runtime.turns.length === 1);
  assert.match(f.runtime.turns[0]!.input, /PENDING_1[\s\S]*PENDING_2/);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /PENDING_3/);
  f.runtime.complete(); await until(() => f.runtime.turns.length === 2);
  assert.match(f.runtime.turns[1]!.input, /PENDING_3[\s\S]*PENDING_4/);
  f.runtime.complete(); await until(() => f.runtime.turns.length === 3);
  assert.match(f.runtime.turns[2]!.input, /PENDING_5/);
  f.runtime.complete(); await relay.waitForIdle();
  assert.equal(await f.store.getCursor(f.conversation.id, "agent"), 5);
});

test("restart reattaches to the persisted turn despite new arrivals and changed context settings", async t => {
  const f = await fixture(t);
  await f.post("ORIGINAL_ONE"); const last = await f.post("ORIGINAL_TWO");
  const first = f.relay(); await first.start(); await until(() => f.runtime.turns.length === 1);
  const originalInput = f.runtime.turns[0]!.input;
  await first.stop();
  const later = await f.post("AFTER_RESTART");
  const restarted = f.relay({ maxMessages: 1, maxTokens: 1 });
  await restarted.start();
  await until(() => restarted.workSnapshot().activeTurns === 1);
  assert.equal(f.runtime.turns.length, 1);
  assert.equal(f.runtime.turns[0]!.input, originalInput);
  assert.equal(f.runtime.startCount, 1);
  f.runtime.complete();
  await until(() => f.runtime.turns.length === 2);
  assert.equal(await f.store.getCursor(f.conversation.id, "agent"), last.sequence);
  assert.match(f.runtime.turns[1]!.input, /AFTER_RESTART/);
  f.runtime.complete();
  await until(async () => await f.store.getCursor(f.conversation.id, "agent") === later.sequence);
  await restarted.waitForIdle();
  assert.equal((await f.client.listMessages(f.conversation.id)).filter(message => message.participantId === "agent").length, 2);
});

test("a reserved group survives restart before Runtime dispatch", async t => {
  const f = await fixture(t);
  const first = await f.post("BEFORE_DISPATCH_ONE"); const last = await f.post("BEFORE_DISPATCH_TWO");
  const reserve = f.store.reservePendingMessageBatch.bind(f.store);
  let release!: () => void, reserved = false;
  f.store.reservePendingMessageBatch = async batch => {
    const saved = await reserve(batch); reserved = true;
    await new Promise<void>(resolve => { release = resolve; }); return saved;
  };
  const relay = f.relay(); await relay.start(); await until(() => reserved);
  const stop = relay.stop(); release(); await stop;
  assert.equal(f.runtime.turns.length, 0);
  await f.post("NEXT_GROUP");
  f.store.reservePendingMessageBatch = reserve;
  const restarted = f.relay({ maxMessages: 1 }); await restarted.start();
  await until(() => f.runtime.turns.length === 1);
  assert.match(f.runtime.turns[0]!.input, /BEFORE_DISPATCH_ONE[\s\S]*BEFORE_DISPATCH_TWO/);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /NEXT_GROUP/);
  assert.equal(f.runtime.turns[0]!.id, `conversation:${f.conversation.id}:agent:${last.id}`);
  assert.notEqual(first.id, last.id);
  f.runtime.complete(); await until(() => f.runtime.turns.length === 2);
  f.runtime.complete(); await restarted.waitForIdle();
});

test("lost response acknowledgement commits one reply and advances through the entire group", async t => {
  const f = await fixture(t);
  await f.post("ONE"); const last = await f.post("TWO");
  let lost = false;
  class LostAcknowledgement extends ConversationClient {
    override async postResponse(id: string, input: CreateResponseInput) {
      const result = await super.postResponse(id, input);
      if (!lost) { lost = true; throw new Error("connection dropped after commit"); }
      return result;
    }
  }
  const client = new LostAcknowledgement(f.server.endpoint, { serviceToken: f.server.serviceToken });
  const relay = f.relay({}, client); await relay.start(); await until(() => f.runtime.turns.length === 1);
  f.runtime.complete(); await until(async () => await f.store.getCursor(f.conversation.id, "agent") === last.sequence);
  await relay.waitForIdle(); await relay.stop();
  assert.equal(lost, true); assert.equal(f.runtime.turns.length, 1);
  assert.equal(f.runtime.startCount, 1);
  assert.equal((await f.client.listMessages(f.conversation.id)).length, 3);
  const restarted = f.relay(); await restarted.start(); await restarted.waitForIdle();
  assert.equal(f.runtime.turns.length, 1);
});

test("a revision race before admission selects edited messages afresh without dispatching stale input", async t => {
  const f = await fixture(t);
  const first = await f.post("STALE_BODY"); await f.post("SECOND_INPUT");
  const admit = f.client.admitMessageContext.bind(f.client);
  let raced = false;
  f.client.admitMessageContext = async (...args) => {
    if (!raced) {
      raced = true;
      assert.equal(await f.publicStore.mutatePendingMessage({ conversationId: f.conversation.id, messageId: first.id, revision: 1 }, "user", { type: "edit", body: "EDITED_BODY" }), true);
    }
    return admit(...args);
  };
  const relay = f.relay(); await relay.start(); await until(() => f.runtime.turns.length === 1);
  assert.match(f.runtime.turns[0]!.input, /EDITED_BODY[\s\S]*SECOND_INPUT/);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /STALE_BODY/);
  assert.equal(await f.publicStore.mutatePendingMessage({ conversationId: f.conversation.id, messageId: first.id, revision: 2 }, "user", { type: "cancel" }), false, "Admitted inputs are sealed");
  f.runtime.complete(); await relay.waitForIdle();
});

test("canceling an active grouped turn settles the group while later messages stay queued", async t => {
  const f = await fixture(t);
  await f.post("CANCEL_ONE"); const last = await f.post("CANCEL_TWO");
  const relay = f.relay(); await relay.start(); await until(() => f.runtime.turns.length === 1);
  await f.post("KEEP_QUEUED");
  await relay.cancelCurrent("agent", "user");
  await until(() => f.runtime.turns.length === 2);
  assert.equal(await f.store.getCursor(f.conversation.id, "agent"), last.sequence);
  assert.match(f.runtime.turns[1]!.input, /KEEP_QUEUED/);
  assert.equal((f.runtime.turns[1]!.input.match(/← PENDING INPUT/g) ?? []).length, 1);
  f.runtime.complete(); await relay.waitForIdle();
  assert.equal((await f.client.listMessages(f.conversation.id)).filter(message => message.body.includes("Current request was canceled")).length, 1);
});

test("custom cursor stores without durable selection retain sequential delivery", async t => {
  const f = await fixture(t);
  await f.post("ONE"); await f.post("TWO");
  const relay = f.relay({}, f.client, false); await relay.start(); await until(() => f.runtime.turns.length === 1);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /TWO/);
  f.runtime.complete(); await until(() => f.runtime.turns.length === 2);
  f.runtime.complete(); await relay.waitForIdle();
});


test("messages appended between the head read and selection stay outside the snapshot", async t => {
  const f = await fixture(t);
  await f.post("SNAPSHOT_ONE"); await f.post("SNAPSHOT_TWO");
  const list = f.client.listMessages.bind(f.client);
  let appended = false;
  f.client.listMessages = async (...args) => {
    const messages = await list(...args);
    if (!appended && args[1]?.beforeSequence === Number.MAX_SAFE_INTEGER) {
      appended = true;
      await f.post("AFTER_HEAD_READ");
    }
    return messages;
  };
  const relay = f.relay(); await relay.start(); await until(() => f.runtime.turns.length === 1);
  assert.match(f.runtime.turns[0]!.input, /SNAPSHOT_ONE[\s\S]*SNAPSHOT_TWO/);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /AFTER_HEAD_READ/);
  f.runtime.complete(); await until(() => f.runtime.turns.length === 2);
  assert.match(f.runtime.turns[1]!.input, /AFTER_HEAD_READ/);
  f.runtime.complete(); await relay.waitForIdle();
});

test("canceling a pending input during selection neither dispatches it nor leaves a phantom queue count", async t => {
  const f = await fixture(t);
  const canceled = await f.post("CANCELED_INPUT");
  const kept = await f.post("REMAINING_INPUT");
  const admit = f.client.admitMessageContext.bind(f.client);
  let raced = false;
  f.client.admitMessageContext = async (...args) => {
    if (!raced) {
      raced = true;
      assert.equal(await f.publicStore.mutatePendingMessage({ conversationId: f.conversation.id, messageId: canceled.id, revision: 1 }, "user", { type: "cancel" }), true);
    }
    return admit(...args);
  };
  const relay = f.relay(); await relay.start(); await until(() => f.runtime.turns.length === 1);
  assert.match(f.runtime.turns[0]!.input, /REMAINING_INPUT/);
  assert.doesNotMatch(f.runtime.turns[0]!.input, /CANCELED_INPUT/);
  assert.equal(relay.workSnapshot().queuedTurns, 0);
  f.runtime.complete(); await until(async () => await f.store.getCursor(f.conversation.id, "agent") === kept.sequence);
  await relay.waitForIdle();
  assert.equal(relay.workSnapshot().queuedTurns, 0);
});
