import assert from "node:assert/strict";
import test from "node:test";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { InMemoryRelayBindingStore } from "../src/binding-store.ts";
import { ConversationRuntimeRelay, type AgentRuntimePort } from "../src/relay.ts";

async function until(check: () => Promise<boolean> | boolean) {
  const deadline = Date.now() + 5000;
  while (!await check()) { assert.ok(Date.now() < deadline, "condition timed out"); await new Promise(resolve => setTimeout(resolve, 10)); }
}
for (const { recoverable, mode } of [{recoverable:true,mode:"denied"},{recoverable:false,mode:"denied"},{recoverable:true,mode:"cancel"},{recoverable:false,mode:"timeout"}]) test(`shared execution final admission fences ${recoverable ? "stable turn" : "legacy send"} on ${mode}`, async t => {
  const server = await createConversationHttpServer({ port: 0 });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const owner = await client.createIdentity({ type: "human" }), agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "fenced", name: "Fenced" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
  const conversation = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
  const store = new InMemoryRelayBindingStore();
  let dispatches = 0, checked = 0, tools = 0, release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const runtime: AgentRuntimePort = { async status() { return "idle"; }, async messages() { return []; }, async interrupt() {}, async send() { dispatches++; },
    ...(recoverable ? { async turn() { return undefined; }, async startTurn() { dispatches++; throw new Error("Must not dispatch"); } } : {}) };
  const relay = new ConversationRuntimeRelay({ client, conversationId: conversation.id, cursorStore: store, ...(mode === "timeout" ? {turnTimeoutMs:50} : {}), bindings: [{ participantId: agent.id, sessionId: "session", runtime,
    async prepareNativeTurn() { tools++; }, async authorizeExecution(actor) { assert.equal(actor, owner.id); checked++; if (mode === "denied") throw new Error("Revoked"); await pending; } }] });
  t.after(async () => { release(); await relay.stop(); await server.close(); });
  await relay.start();
  const trigger = await client.postMessage(conversation.id, { participantId: owner.id, body: "Do work", to: [agent.id] });
  if (mode === "cancel") { await until(() => checked === 1); await relay.cancelCurrent(agent.id,owner.id); release(); }
  await until(async () => await store.getCursor(conversation.id, agent.id) === trigger.sequence);
  assert.equal(dispatches, 0); assert.equal(checked, 1);
  assert.equal(tools, recoverable ? 1 : 0);
});
