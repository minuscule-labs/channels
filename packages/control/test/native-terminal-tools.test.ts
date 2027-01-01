import { strict as assert } from "node:assert";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { NativeTerminalTools, type TerminalCaller } from "../src/native-terminal-tools.ts";
import { TerminalSessions } from "../src/terminal-sessions.ts";

const scope = { workspaceId: "work", conversationId: "chat", identityId: "owner" };
const human = { kind: "human" as const, id: scope.identityId };
function fixture(t: TestContext) {
  const sessions = new TerminalSessions();
  const tools = new NativeTerminalTools(sessions, async () => ({ ...scope, cwd: process.cwd() }));
  const controller = new AbortController();
  const caller: TerminalCaller = { scope, agentId: "agent", agentName: "Builder", binding: "binding", signal: controller.signal, async authorize() {} };
  t.after(async () => { controller.abort(); tools.close(); await sessions.close(); });
  const invoke = (args: Record<string, unknown>) => tools.invoke(caller, args);
  async function open() {
    const pending = invoke({ action: "open" });
    await delay(0);
    const { id } = tools.list(scope)[0];
    assert.equal(sessions.list(scope).length, 0);
    tools.decide(scope, id, "approve", () => true);
    assert.deepEqual(await pending, { opened: true });
    return tools.list(scope)[0];
  }
  return { tools, sessions, caller, controller, invoke, open };
}

test("a pending terminal is private, single use, and canceled on denial, abort or expired login", async t => {
  const { tools, sessions, invoke, controller } = fixture(t);
  const pending = invoke({ action: "open" });
  await delay(0);
  const id = tools.list(scope)[0].id;
  for (const other of [{ ...scope, identityId: "other" }, { ...scope, workspaceId: "other" }, { ...scope, conversationId: "other" }]) {
    assert.deepEqual(tools.list(other), []);
    assert.throws(() => tools.decide(other, id, "approve", () => true));
  }
  assert.throws(() => tools.decide(scope, id, "approve", () => false));
  tools.decide(scope, id, "deny", () => true);
  assert.match(JSON.stringify(await pending), /declined/);
  assert.throws(() => tools.decide(scope, id, "approve", () => true));
  const expired = invoke({ action: "open" });
  await delay(0);
  let loggedIn = true;
  tools.decide(scope, tools.list(scope)[0].id, "approve", () => loggedIn);
  loggedIn = false;
  await assert.rejects(expired);
  const aborted = invoke({ action: "open" });
  await delay(0);
  controller.abort();
  await aborted;
  assert.deepEqual(tools.list(scope), []);
  assert.deepEqual(sessions.list(scope), []);
  for (const args of [{ action: "open", cwd: "/" }, { action: "read", sessionId: "other" }, { action: "send", data: "hi" }]) {
    await assert.rejects(invoke(args), /Invalid terminal arguments/);
  }
});

test("shared shell deduplicates sends, accepts human input and withholds stale agent actions and reads", async t => {
  const { tools, sessions, caller, invoke, open } = fixture(t);
  const share = await open();
  const id = share.sessionId!;
  assert.deepEqual(await invoke({ action: "open" }), { opened: true, awaitingHandback: false });
  assert.equal(sessions.list(scope).length, 1);
  let sends = 0;
  const input = sessions.input.bind(sessions);
  sessions.input = (...args) => { sends++; input(...args); };
  const send = { action: "send", requestId: "send-1", data: "printf '%s%s\\n' AGENT_1 _DONE\n" };
  assert.deepEqual(await invoke(send), { sent: true });
  assert.deepEqual(await invoke(send), { sent: true, replay: true });
  assert.match(JSON.stringify(await invoke({ ...send, data: "wrong" })), /different data/);
  assert.equal(sends, 1);
  const control = sessions.control(scope, id);
  const lease = control.claim(human, true);
  input(scope, id, "printf '%s%s\\n' HUMAN_1 _DONE\n");
  for (let i = 0; i < 100 && !sessions.snapshot(scope, id).output.includes("HUMAN_1_DONE"); i++) await delay(25);
  const page = await invoke({ action: "read" });
  assert.ok("output" in page);
  assert.match(page.output, /AGENT_1_DONE/);
  assert.match(page.output, /HUMAN_1_DONE/);
  assert.doesNotMatch(JSON.stringify(page), /token|binding|sessionId|identityId/);
  control.release(human, lease.token, lease.epoch, true);
  assert.match(JSON.stringify(await invoke({ action: "claim" })), /explicit release/);
  assert.match(JSON.stringify(await invoke({ ...send, requestId: "send-2" })), /explicit release/);
  assert.equal(sends, 1);
  control.handBack(human);
  assert.deepEqual(await invoke({ action: "claim" }), { claimed: true });
  assert.deepEqual(await invoke({ action: "release" }), { released: true });
  for (const other of [{ binding: "replacement" }, { agentId: "another" }, { scope: { ...scope, identityId: "other" } }]) {
    assert.match(JSON.stringify(await tools.invoke({ ...caller, ...other }, { action: "read" })), /No shared terminal/);
  }
  let attempts = 0;
  sessions.input = () => { attempts++; throw new Error("uncertain write"); };
  const lost = { ...send, requestId: "lost" };
  await assert.rejects(invoke(lost), /uncertain write/);
  assert.match(JSON.stringify(await invoke(lost)), /uncertain/);
  assert.equal(attempts, 1);
  let checks = 0;
  caller.authorize = async () => { if (++checks === 2) tools.decide(scope, share.id, "revoke", () => true); };
  await assert.rejects(invoke({ action: "read" }), /Sharing ended/);
  assert.equal(sessions.list(scope)[0].state, "running");
  assert.match(JSON.stringify(await invoke({ action: "read" })), /No shared terminal/);
});

test("revoking a pending dispatch prevents execution and clears control without closing the human shell", async t => {
  const { tools, caller, sessions, invoke, open } = fixture(t);
  const share = await open();
  let checks = 0;
  sessions.input = () => assert.fail("input escaped");
  caller.authorize = async () => { if (++checks === 2) tools.retire(scope.conversationId, caller.agentId); };
  await assert.rejects(invoke({ action: "send", requestId: "stale", data: "stale" }), /Sharing ended/);
  assert.equal(sessions.control(scope, share.sessionId!).state(), undefined);
  assert.deepEqual(tools.list(scope), []);
  assert.deepEqual(new NativeTerminalTools(sessions, async () => scope).list(scope), []);
});
