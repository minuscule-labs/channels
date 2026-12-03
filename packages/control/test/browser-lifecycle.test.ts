import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, readdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import type { BrowserContext, BrowserType, Page } from "playwright-core";
import { BrowserSessions } from "../src/browser-sessions.ts";

test("concurrent creation waits for the previous profile context to finish closing", async t => {
  const root = await mkdtemp("/tmp/crew-profile-lifecycle-");
  let releaseClose!: () => void, enteredClose!: () => void;
  const closeGate = new Promise<void>(resolve => { releaseClose = resolve; });
  const closing = new Promise<void>(resolve => { enteredClose = resolve; });
  let launches = 0, liveContexts = 0, maximumLive = 0;
  const adapter = () => ({ state: "available" as const, chromium: {
    async launchPersistentContext() {
      launches++;
      assert.equal(liveContexts, 0, "the same profile must not have overlapping owners");
      maximumLive = Math.max(maximumLive, ++liveContexts);
      const first = launches === 1;
      let closed = false, closingNow = false;
      const context = new EventEmitter() as EventEmitter & Record<string, unknown>;
      context.setDefaultTimeout = () => {};
      context.setDefaultNavigationTimeout = () => {};
      context.route = async () => {};
      context.pages = () => [];
      context.newPage = async () => {
        assert.equal(closingNow || closed, false, "a closing context cannot accept a new page");
        const page = new EventEmitter() as EventEmitter & { close(): Promise<void> };
        page.close = async () => { page.emit("close"); };
        return page as unknown as Page;
      };
      context.close = async () => {
        if (closed) return;
        closingNow = true;
        if (first) { enteredClose(); await closeGate; }
        if (!closed) { closed = true; liveContexts--; }
      };
      return context as unknown as BrowserContext;
    },
  } as unknown as BrowserType });
  const host = new BrowserSessions(root, adapter);
  t.after(async () => { releaseClose(); await host.close(); await rm(root, { recursive: true, force: true }); });
  const scope = { identityId: "owner", workspaceId: "workspace", conversationId: "conversation" };
  const original = await host.create(scope, async () => {});
  await host.act(scope, original.id, { action: "close" });
  const replacement = host.create(scope, async () => {});
  await closing;
  const concurrent = host.create(scope, async () => {});
  const results = Promise.allSettled([replacement, concurrent]);
  await setImmediate();
  assert.equal(launches, 1, "replacement cannot launch while close is deferred");
  releaseClose();
  const settled = await results;
  assert.deepEqual(settled.map(value => value.status), ["fulfilled", "fulfilled"]);
  assert.equal(launches, 2);
  assert.equal(maximumLive, 1);
  assert.equal(host.list(scope).filter(value => value.state === "running").length, 2);
});

test("deletion fences page creation and purges only owned profiles after host recreation", async t => {
  const root = await mkdtemp("/tmp/crew-browser-deletion-");
  const adapter = () => ({ state: "available" as const, chromium: {
    async launchPersistentContext() {
      const context = new EventEmitter() as EventEmitter & Record<string, unknown>;
      context.setDefaultTimeout = context.setDefaultNavigationTimeout = () => {};
      context.route = async () => {}; context.pages = () => []; context.close = async () => {};
      context.newPage = async () => {
        const page = new EventEmitter() as EventEmitter & { close(): Promise<void> };
        page.close = async () => { page.emit("close"); };
        return page as unknown as Page;
      };
      return context as unknown as BrowserContext;
    },
  } as unknown as BrowserType });
  let host = new BrowserSessions(root, adapter);
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  const scope = { identityId: "owner", workspaceId: "workspace", conversationId: "target" };
  const first = await host.create(scope, async () => {});
  assert.throws(() => host.fenceConversationDeletion([scope.conversationId]), /Close this Conversation/);
  await host.act(scope, first.id, { action: "close" });
  const beforeFence = host.creationVersion(), release = host.fenceConversationDeletion([scope.conversationId]);
  await assert.rejects(host.create(scope, async () => {}), /scope changed/);
  release();
  await assert.rejects(host.create(scope, async () => {}, beforeFence), /scope changed/);
  const other = await host.create({ ...scope, conversationId: "outside" }, async () => {});
  await host.act({ ...scope, conversationId: "outside" }, other.id, { action: "close" });
  const profiles = await Promise.all((await readdir(root)).filter(name => name.endsWith(".scope.json")).map(async name => ({ name, scope: JSON.parse(await readFile(join(root, name), "utf8")) })));
  for (const profile of profiles) await writeFile(join(root, profile.name.replace(".scope.json", ""), "fixture-private-state"), "owned profile state");
  await host.close();
  host = new BrowserSessions(root, adapter);
  await host.purgeConversations([scope.conversationId]);
  const remaining = await readdir(root);
  assert.equal(remaining.length, 2);
  const outside = profiles.find(profile => profile.scope.conversationId === "outside")!;
  assert.ok(remaining.includes(outside.name));
  assert.equal(await readFile(join(root, outside.name.replace(".scope.json", ""), "fixture-private-state"), "utf8"), "owned profile state");
});
