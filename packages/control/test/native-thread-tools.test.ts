import assert from "node:assert/strict";
import { request } from "node:http";
import { setImmediate as immediate } from "node:timers/promises";
import test from "node:test";
import { createNativeThreadTools, nativeTaskToolOptions } from "../src/native-thread-tools.ts";

const input = { toolName: "channels_delegate_task", toolCallId: "native-call", operationId: "actual-turn",
  arguments: { requestId: "native-request-0001", title: "Check" } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function invoke(target: { origin: string; token: string }, complete = true, value: unknown = input) {
  const result = deferred<{ status: number; body: unknown }>();
  const req = request(target.origin + "/invoke", { method: "POST", agent: false,
    headers: { authorization: `Bearer ${target.token}`, "content-type": "application/json" } }, res => {
    const chunks: Buffer[] = [];
    res.on("data", chunk => chunks.push(chunk));
    res.once("end", () => result.resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString()) }));
  });
  const promise = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    void result.promise.then(resolve); req.once("error", reject);
  });
  if (complete) req.end(JSON.stringify(value));
  else { req.write("{"); req.flushHeaders(); }
  return { req, promise };
}

test("admitted native task outlives the parsing deadline; the host owns execution timing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bridge = await createNativeThreadTools(); t.after(() => bridge.close());
  const entered = deferred<AbortSignal>(), finish = deferred<unknown>();
  const target = bridge.register("binding", async (_call, signal) => { entered.resolve(signal); return finish.promise; });
  const pending = invoke(target);
  const signal = await entered.promise;
  t.mock.timers.tick(4 * 60_000 + 1);
  assert.equal(signal.aborted, false);
  finish.resolve({ outcome: "passed" });
  assert.deepEqual(await pending.promise, { status: 200, body: { outcome: "passed" } });
});

test("an older session gets replacement guidance without creating work or accepting its old arguments", async t => {
  const bridge = await createNativeThreadTools(); t.after(() => bridge.close());
  let calls = 0;
  const target = bridge.register("old-session", async () => { calls++; return {}; }, true);
  const response = await invoke(target, true, { ...input, arguments: { requestId:"native-request-0001", brief:{ objective:"Legacy assignment" } } }).promise;
  assert.equal(response.status, 200);
  assert.equal((response.body as { error: string }).error, "native_task_session_refresh_required");
  assert.match((response.body as { message: string }).message, /New session with context/);
  assert.equal(calls, 0);
  assert.equal((await invoke({ ...target, token: "unauthorized" }).promise).status, 401);
});

test("an incomplete native request still has a bounded parsing deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bridge = await createNativeThreadTools(); t.after(() => bridge.close());
  let calls = 0;
  const pending = invoke(bridge.register("binding", async () => { calls++; return {}; }), false);
  const rejected = assert.rejects(pending.promise);
  // Let loopback admission install its timer without advancing wall-clock time.
  for (let i = 0; i < 20; i++) await immediate();
  t.mock.timers.tick(4 * 60_000 + 1);
  await rejected;
  assert.equal(calls, 0);
});

test("revoking one binding cancels its admitted task without revoking another binding", async t => {
  const bridge = await createNativeThreadTools(); t.after(() => bridge.close());
  const entered = deferred<AbortSignal>();
  const target = bridge.register("old", async (_call, signal) => {
    entered.resolve(signal);
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return {};
  });
  const other = bridge.register("other", async () => ({ ok: true }));
  const pending = invoke(target);
  const signal = await entered.promise;
  bridge.revoke("old");
  assert.equal(signal.aborted, true);
  assert.equal((await pending.promise).status, 503);
  assert.equal((await invoke(target).promise).status, 401);
  assert.deepEqual(await invoke(other).promise, { status: 200, body: { ok: true } });
});

test("caller disconnect cancels an admitted native task", async t => {
  const bridge = await createNativeThreadTools(); t.after(() => bridge.close());
  const entered = deferred<void>(), cancelled = deferred<void>();
  const pending = invoke(bridge.register("binding", async (_call, signal) => {
    entered.resolve();
    await new Promise<void>(resolve => signal.addEventListener("abort", () => { cancelled.resolve(); resolve(); }, { once: true }));
    return {};
  }));
  const rejected = assert.rejects(pending.promise);
  await entered.promise; pending.req.destroy();
  await rejected; await cancelled.promise;
});

test("bounded harness declarations disclose their native limit while keeping the host-owned deadline", () => {
  const tool = nativeTaskToolOptions({ hostToolCapabilities: { unboundedWait: false, maxCallMs: 2_147_483_647 } }).hostTools![0];
  assert.equal(tool.timeoutMs, 0);
  assert.match(tool.description, /24\.9 days/);
  assert.match(tool.description, /does not remove this native limit/);
  for (const maxCallMs of [undefined, 0, -1, NaN, Infinity, 2_147_483_648]) {
    assert.equal(nativeTaskToolOptions({ hostToolCapabilities: { unboundedWait: false, maxCallMs } }).hostTools, undefined);
  }
});

test("four waiting delegations leave bounded native read capacity for child sessions", async t => {
  const bridge = await createNativeThreadTools();
  const release = deferred<void>();
  t.after(async () => { release.resolve(); await bridge.close(); });
  let tasksEntered = 0, readsEntered = 0;
  const tasks = Array.from({ length: 4 }, (_, index) => invoke(bridge.register(`parent-${index}`, async () => {
    tasksEntered++; await release.promise; return { done: true };
  })).promise);
  while (tasksEntered < 4) await immediate();
  const extraTask = await invoke(bridge.register("extra-parent", async () => { assert.fail("fifth task must not execute"); })).promise;
  assert.equal(extraTask.status, 503);
  const readInput = { toolName: "channels_read_messages", toolCallId: "child-read", operationId: "child-turn", arguments: { conversationId: "allowed" } };
  const child = await invoke(bridge.register("child", async () => ({ messages: [{ body: "permitted child evidence" }] })), true, readInput).promise;
  assert.equal(child.status, 200, "waiting parent transports do not starve a child read");
  const reads = Array.from({ length: 4 }, (_, index) => invoke(bridge.register(`reader-${index}`, async () => {
    readsEntered++; await release.promise; return {};
  }), true, readInput).promise);
  while (readsEntered < 4) await immediate();
  assert.equal((await invoke(bridge.register("extra-reader", async () => { assert.fail("read pool remains bounded"); }), true, readInput).promise).status, 503);
  release.resolve();
  for (const response of await Promise.all([...tasks, ...reads])) assert.equal(response.status, 200);
});


test("four collaboration writes leave read capacity and excess writes do not enter", async t => {
  const bridge=await createNativeThreadTools(), release=deferred<void>();
  t.after(async()=>{release.resolve();await bridge.close();});
  let entered=0;
  const write={toolName:"channels_post_message",toolCallId:"write",operationId:"turn",arguments:{conversationId:"target",requestId:"write-request-0001",body:"Update"}};
  const writes=Array.from({length:4},(_,i)=>invoke(bridge.register(`writer-${i}`,async()=>{entered++;await release.promise;return {messageId:"committed"};}),true,write).promise);
  while(entered<4)await immediate();
  assert.equal((await invoke(bridge.register("excess-write",async()=>assert.fail("write pool bounded")),true,write).promise).status,503);
  const read={toolName:"channels_read_messages",toolCallId:"read",operationId:"other-turn",arguments:{conversationId:"target"}};
  assert.equal((await invoke(bridge.register("reader",async()=>({messages:[]})),true,read).promise).status,200);
  release.resolve();for(const response of await Promise.all(writes))assert.equal(response.status,200);
});
