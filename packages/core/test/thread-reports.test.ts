import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { ConversationClient } from "../src/client.ts";
import { ConversationService } from "../src/conversation-service.ts";
import { InMemoryConversationStorage } from "../src/storage.ts";
import { createConversationHttpServer } from "../src/http-server.ts";

async function fixture(t: test.TestContext) {
  const storage = new InMemoryConversationStorage();
  const server = await createConversationHttpServer({ service: new ConversationService(storage) }); t.after(() => server.close());
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const human = await client.createIdentity({ type: "human" });
  const agent = await client.createIdentity({ type: "agent" });
  const outsider = await client.createIdentity({ type: "human" });
  const workspace = await client.createWorkspace({ slug: "reports", name: "Reports" });
  for (const [id, handle, accessRole] of [[human.id, "owner", "owner"], [agent.id, "tester", "member"], [outsider.id, "outsider", "member"]] as const)
    await client.addWorkspaceMember(workspace.id, { identityId: id, mentionHandle: handle, accessRole });
  const parent = await client.createConversation({ workspaceId: workspace.id, participantIds: [human.id, agent.id] });
  const root = await client.postMessage(parent.id, { participantId: human.id, body: "Feature to test", to: [] });
  const thread = await client.createThread(parent.id, { actorIdentityId: human.id, rootMessageId: root.id });
  const result = await client.postMessage(thread.id, { participantId: agent.id, body: "Tests passed. Private child discussion stays here.", to: [] });
  return { server, storage, client, human, agent, outsider, workspace, parent, thread, result };
}

test("manual report: reviewed body, human attribution, source link, one parent event and exact retry", async t => {
  const f = await fixture(t);
  const events: unknown[] = []; const unsubscribe = await f.server.service.subscribe(f.parent.id, event => events.push(event)); t.after(unsubscribe);
  const input = { actorIdentityId: f.human.id, requestId: randomUUID(), body: "@tester Feature verified with two focused checks.", sourceMessageId: f.result.id };
  const first = await f.client.reportThread(f.thread.id, input);
  const retry = await f.client.reportThread(f.thread.id, input);
  assert.deepEqual(retry, first); assert.equal(first.parentConversationId, f.parent.id);
  assert.equal(first.message.participantId, f.human.id); assert.deepEqual(first.message.to, [f.agent.id]);
  assert.ok(first.message.body.startsWith("[View thread](")); assert.ok(first.message.body.endsWith(input.body));
  assert.ok(first.message.body.includes(`threadId=${f.thread.id}&threadMessage=${f.result.sequence}`));
  assert.ok(!first.message.body.includes("Private child discussion"));
  assert.equal(events.length, 1); assert.equal((await f.client.listMessages(f.parent.id)).length, 2);
  assert.equal((await f.client.listMessages(f.thread.id)).length, 1);
  await assert.rejects(f.client.reportThread(f.thread.id, { ...input, body: "Changed report" }), /different payload/);
  assert.equal((await f.client.listMessages(f.parent.id)).length, 2);
});

test("manual report: strict arguments, browser identity, source/parent scope and current access fail closed", async t => {
  const f = await fixture(t);
  const input = { actorIdentityId: f.human.id, requestId: randomUUID(), body: "Ready" };
  for (const invalid of [null, {}, { ...input, parentConversationId: "other" }, { ...input, requestId: "short" }, { ...input, body: " " },
    { ...input, body: "é".repeat(8001) }, { ...input, actorIdentityId: f.agent.id }, { ...input, actorIdentityId: f.outsider.id },
    { ...input, sourceMessageId: f.thread.thread.rootMessageId }]) await assert.rejects(f.client.reportThread(f.thread.id, invalid as never));
  await assert.rejects(f.client.reportThread(f.parent.id, input), /thread is required/);
  const browser = new ConversationClient(f.server.endpoint, { serviceToken: f.server.serviceToken, actorIdentityId: f.human.id });
  await assert.rejects(browser.reportThread(f.thread.id, { ...input, actorIdentityId: f.agent.id }), /authenticated browser/);
  const posted = await f.client.reportThread(f.thread.id, input);
  await f.client.updateConversationLifecycle(f.parent.id, { actorIdentityId: f.human.id, state: "settled" });
  await assert.rejects(f.client.reportThread(f.thread.id, input), /frozen/);
  await f.client.updateConversationLifecycle(f.parent.id, { actorIdentityId: f.human.id, state: "active" });
  const storage = f.storage;
  const identity = (await storage.getIdentity(f.human.id))!;
  await storage.updateIdentity({ ...identity, status: "disabled" });
  await assert.rejects(f.client.reportThread(f.thread.id, input));
  assert.equal((await f.client.listMessages(f.parent.id)).filter(m => m.id === posted.message.id).length, 1);
});
