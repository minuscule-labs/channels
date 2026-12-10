import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import type { ConversationEvent } from "@minu/channels-core";
import { HostedEventStream } from "../src/hosted-events.ts";
import { deferred, hostedFixture } from "./hosted-http-fixture.ts";

class ResponseFixture extends EventEmitter {
  destroyed = false; headersSent = false; accepting = true; frames: string[] = [];
  writeHead() { this.headersSent = true; return this; }
  write(frame: string) { this.frames.push(frame); return this.accepting; }
  destroy() { if (!this.destroyed) { this.destroyed = true; this.emit("close"); } return this; }
}
const event = (body = "PRIVATE_EVENT", conversationId = "c"): ConversationEvent => ({ id: "event_1", type: "message.created", conversationId, createdAt: "2026-12-02", message: { body } } as ConversationEvent);
const waitFor = async (predicate: () => boolean) => { const deadline = Date.now() + 2000; while (!predicate()) { assert.ok(Date.now() < deadline, "condition timed out"); await new Promise(resolve => setTimeout(resolve, 5)); } };

async function drainUntilClosed(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const drain = async () => {
    for (;;) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try { result = await reader.read(); }
      catch (error) {
        // Node fetch reports an abruptly closed HTTP response as this transport error.
        if (error instanceof TypeError && error.message === "terminated") return;
        throw error;
      }
      if (result.done) return;
    }
  };
  try {
    await Promise.race([drain(), new Promise<never>((_, reject) => {
      deadline = setTimeout(() => reject(new Error("stream stayed open")), 2000);
    })]);
  } finally { clearTimeout(deadline); }
}

test("stream setup releases late subscriptions on early close and suppresses revoked setup data", async () => {
  for (const revoke of [false, true]) {
    const response = new ResponseFixture(), entered = deferred(), resume = deferred();
    let allowed = true, released = 0;
    const stream = new HostedEventStream({ response: response as unknown as ServerResponse, conversationId: "c", check: async () => { if (!allowed) throw new Error("revoked"); },
      subscribe: async listener => { listener(event()); entered.release(); await resume.promise; return () => { released++; }; } });
    const opening = stream.open(); await entered.promise;
    if (revoke) allowed = false; else stream.close();
    resume.release();
    if (revoke) await assert.rejects(opening); else await opening;
    assert.equal(released, 1); assert.equal(response.frames.length, 0); assert.equal(response.destroyed, true);
  }
});

test("pending event bytes remain bounded while an asynchronous authorization check is blocked", async () => {
  for (const bounds of [{ maxQueuedEvents: 2 }, { maxQueuedBytes: 250 }]) {
    const response = new ResponseFixture(), entered = deferred(), resume = deferred();
    let listener!: (event: ConversationEvent) => void, block = false, released = 0;
    const stream = new HostedEventStream({ response: response as unknown as ServerResponse, conversationId: "c", ...bounds,
      check: async () => { if (block) { entered.release(); await resume.promise; } },
      subscribe: async value => { listener = value; return () => { released++; }; } });
    await stream.open(); block = true; listener(event()); await entered.promise;
    listener(event()); listener(event());
    assert.equal(response.destroyed, true); assert.equal(released, 1);
    resume.release(); await new Promise(resolve => setImmediate(resolve));
    assert.ok(!response.frames.join("").includes("PRIVATE_EVENT"));
  }
});

test("idle authorization heartbeats revoke streams even under transport backpressure", async () => {
  const response = new ResponseFixture(); response.accepting = false;
  let allowed = true, listener!: (event: ConversationEvent) => void, released = 0;
  const stream = new HostedEventStream({ response: response as unknown as ServerResponse, conversationId: "c", heartbeatIntervalMs: 10,
    check: async () => { if (!allowed) throw new Error("revoked"); }, subscribe: async value => { listener = value; return () => { released++; }; } });
  await stream.open(); listener(event()); allowed = false;
  await waitFor(() => response.destroyed);
  response.accepting = true; response.emit("drain");
  assert.equal(released, 1); assert.ok(!response.frames.join("").includes("PRIVATE_EVENT"));
});

test("streams reject mixed-resource envelopes and clean subscriptions on shutdown", async () => {
  const response = new ResponseFixture(); let listener!: (event: ConversationEvent) => void, released = 0;
  const stream = new HostedEventStream({ response: response as unknown as ServerResponse, conversationId: "c", subscribe: async value => { listener = value; return () => { released++; }; }, check: async () => undefined });
  await stream.open(); listener(event("FOREIGN", "other"));
  assert.equal(response.destroyed, true); assert.equal(released, 1); assert.ok(!response.frames.join("").includes("FOREIGN"));
  stream.close(); assert.equal(released, 1);
});

test("real-session hosted SSE sends reload readiness and live events then closes on membership revocation", async t => {
  const f = await hostedFixture(t, { heartbeatIntervalMs: 20 });
  const response = await f.call(`${f.api}/events`, undefined, f.coworkerHeaders);
  assert.equal(response.status, 200); assert.match(response.headers.get("content-type")!, /text\/event-stream/);
  const reader = response.body!.getReader();
  const first = await reader.read(); assert.match(new TextDecoder().decode(first.value), /"resync":"reload"/);
  await f.send("Live shared event");
  let live = "";
  while (!live.includes("Live shared event")) { const value = await reader.read(); assert.equal(value.done, false); live += new TextDecoder().decode(value.value); }
  await f.membership.remove(new Headers(f.ownerHeaders), f.owner.value.workspace.id, f.coworkerId);
  await drainUntilClosed(reader);
  assert.equal((await f.call(`${f.api}/events`, undefined, f.coworkerHeaders)).status, 403);
  const ownerStream = await f.call(`${f.api}/events`), ownerReader = ownerStream.body!.getReader();
  await ownerReader.read(); await f.server.close();
  await drainUntilClosed(ownerReader);
});
