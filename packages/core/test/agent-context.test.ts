import assert from "node:assert/strict";
import test from "node:test";
import { ConversationClient, ConversationService, InMemoryConversationStorage, createConversationHttpServer, type AgentContextInput } from "../src/index.ts";

test("native context HTTP is internal-token only, validates strict input, and returns public data", async () => {
  const service = new ConversationService();
  const human = await service.createIdentity({ type: "human" });
  const agent = await service.createIdentity({ type: "agent" });
  const workspace = await service.createWorkspace({ slug: "native", name: "Native" });
  await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
  await service.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "reader", profileOverride: "PRIVATE_AGENT_PROFILE" });
  const parent = await service.createConversation({ workspaceId: workspace.id, name: "Native work", participantIds: [human.id, agent.id] });
  const message = await service.createMessage(parent.id, { participantId: human.id, body: "verified public history", to: [] });
  const server = await createConversationHttpServer({ service, port: 0 });
  try {
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    const result = await client.readAgentContext(workspace.id, agent.id, { operation: "messages", conversationId: parent.id });
    assert.equal(result.messages?.[0]?.body, message.body);
    assert.equal(result.messages?.[0]?.link, `/workspaces/${workspace.id}/conversations/${parent.id}#message-${message.sequence}`);
    const inspected = await client.readAgentContext(workspace.id, agent.id, { operation: "inspect", conversationId: parent.id });
    assert.ok(!JSON.stringify(inspected).includes("PRIVATE_AGENT_PROFILE"));
    const actorClient = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken, actorIdentityId: human.id });
    await assert.rejects(actorClient.readAgentContext(workspace.id, agent.id, { operation: "conversations" }), error => error instanceof Error && "status" in error && error.status === 403);
    await assert.rejects(new ConversationClient(server.endpoint).readAgentContext(workspace.id, agent.id, { operation: "conversations" }), error => error instanceof Error && "status" in error && error.status === 401);
    for (const input of [
      { operation: "messages", conversationId: parent.id, principal: human.id },
      { operation: "messages", conversationId: parent.id, beforeSequence: 2, afterSequence: 1 },
      { operation: "search", query: "" }, { operation: "conversations", limit: 0 },
      { operation: "inspect", conversationId: parent.id, query: "private" },
    ]) await assert.rejects(client.readAgentContext(workspace.id, agent.id, input as AgentContextInput), error => error instanceof Error && "status" in error && error.status === 400);
    await assert.rejects(client.readAgentContext(workspace.id, human.id, { operation: "conversations" }), /unavailable/);
    const response = await fetch(`${server.endpoint}/internal/workspaces/${workspace.id}/agent-context`, {
      method: "POST", headers: { authorization: `Bearer ${server.serviceToken}`, "content-type": "application/json" },
      body: JSON.stringify({ agentIdentityId: agent.id, input: { operation: "conversations" }, actorIdentityId: human.id }),
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  } finally { await server.close(); }
});

test("native context cancellation before final admission withholds data and leaves pending revisions editable", async () => {
  const storage = new InMemoryConversationStorage();
  const service = new ConversationService(storage);
  const human = await service.createIdentity({ type: "human" });
  const agent = await service.createIdentity({ type: "agent" });
  const workspace = await service.createWorkspace({ slug: "cancel", name: "Cancel" });
  await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
  await service.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
  const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [human.id, agent.id] });
  const message = await storage.appendMessage({ id: "message_cancel", conversationId: parent.id, participantId: human.id, to: [], body: "private pending marker", createdAt: new Date().toISOString(), delivery: { revision: 1, kind: "queued", state: "pending", editable: true } });
  const original = storage.listAgentMessages.bind(storage);
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  storage.listAgentMessages = async query => { const rows = await original(query); reached(); await held; return rows; };
  let observeAbort!: () => void, observeFinish!: () => void;
  const aborted = new Promise<void>(resolve => { observeAbort = resolve; });
  const finished = new Promise<void>(resolve => { observeFinish = resolve; });
  const read = service.readAgentContext.bind(service);
  service.readAgentContext = async (workspaceId, agentIdentityId, input, options = {}) => {
    options.signal?.addEventListener("abort", observeAbort, { once: true });
    try { return await read(workspaceId, agentIdentityId, input, options); }
    finally { observeFinish(); }
  };
  const server = await createConversationHttpServer({ service, port: 0 });
  try {
    const cancellation = new AbortController();
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    const pending = client.readAgentContext(workspace.id, agent.id, { operation: "messages", conversationId: parent.id }, { signal: cancellation.signal });
    await entered;
    cancellation.abort();
    await assert.rejects(pending, error => error instanceof Error && error.name === "AbortError");
    await aborted;
    release();
    await finished;
    assert.equal((await storage.listMessages(parent.id))?.find(item => item.id === message.id)?.delivery?.state, "pending");
    assert.equal(await storage.mutatePendingMessage({ conversationId: parent.id, messageId: message.id, revision: 1 }, human.id, { type: "edit", body: "still editable" }), true);
  } finally { release(); await server.close(); }
});

test("native context final authorization rechecks every target and rejects revoked or browser authority", async () => {
  const service = new ConversationService();
  const human = await service.createIdentity({ type: "human" });
  const agent = await service.createIdentity({ type: "agent" });
  const workspace = await service.createWorkspace({ slug: "release", name: "Release" });
  await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
  await service.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "reader" });
  const invoking = await service.createConversation({ workspaceId: workspace.id, name: "caller", participantIds: [human.id, agent.id] });
  const target = await service.createConversation({ workspaceId: workspace.id, name: "target", participantIds: [human.id, agent.id] });
  const denied = await service.createConversation({ workspaceId: workspace.id, name: "denied", participantIds: [human.id] });
  await service.createMessage(target.id, { participantId: human.id, to: [], body: "previously fetched content" });
  const server = await createConversationHttpServer({ service, port: 0 });
  try {
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    await client.readAgentContext(workspace.id, agent.id, { operation: "messages", conversationId: target.id });
    await client.authorizeAgentContext(workspace.id, agent.id, [invoking.id, target.id]);
    await assert.rejects(client.authorizeAgentContext(workspace.id, agent.id, [invoking.id, target.id, denied.id]), error => error instanceof Error && "status" in error && error.status === 404);
    await service.updateConversationParticipants(target.id, { actorIdentityId: human.id, expectedRosterRevision: target.rosterRevision, participantIds: [human.id] });
    await assert.rejects(client.authorizeAgentContext(workspace.id, agent.id, [target.id]), error => error instanceof Error && "status" in error && error.status === 404);
    await assert.rejects(client.authorizeAgentContext(workspace.id, agent.id, [invoking.id, target.id]), error => error instanceof Error && "status" in error && error.status === 404);
    await client.authorizeAgentContext(workspace.id, agent.id, [invoking.id]);
    for (const invalid of [[invoking.id, invoking.id], ["bad/id"], Array.from({ length: 42 }, (_, index) => `conversation_${index}`)]) {
      await assert.rejects(client.authorizeAgentContext(workspace.id, agent.id, invalid), error => error instanceof Error && "status" in error && error.status === 400);
    }
    const actorClient = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken, actorIdentityId: human.id });
    await assert.rejects(actorClient.authorizeAgentContext(workspace.id, agent.id, [invoking.id]), error => error instanceof Error && "status" in error && error.status === 403);
    await assert.rejects(new ConversationClient(server.endpoint).authorizeAgentContext(workspace.id, agent.id, [invoking.id]), error => error instanceof Error && "status" in error && error.status === 401);
    const response = await fetch(`${server.endpoint}/internal/workspaces/${workspace.id}/agent-context-authorize`, {
      method: "POST", headers: { authorization: `Bearer ${server.serviceToken}`, "content-type": "application/json" },
      body: JSON.stringify({ agentIdentityId: agent.id, conversationIds: [invoking.id], principal: human.id }),
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  } finally { await server.close(); }
});
