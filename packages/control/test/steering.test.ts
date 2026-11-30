import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationClient, ConversationService, createConversationHttpServer, createResourceId } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "@minu/channels-storage-drizzle";
import { ConversationRuntimeRelay, type AgentRuntimePort, type RuntimePortTurn } from "@minu/channels-relay";
import { LocalControlService, LocalControlBrowserSessions, createLocalControlHttpServer } from "../src/server.ts";
import { SteeringControl } from "../src/steering-control.ts";

async function until<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  const end = Date.now() + 4000;
  while (Date.now() < end) { const value = await read(); if (ready(value)) return value; await new Promise(resolve => setTimeout(resolve, 5)); }
  throw new Error("Steering test timed out");
}
class HeldRuntime implements AgentRuntimePort {
  turns = new Map<string, RuntimePortTurn>();
  steers: string[] = [];
  prompts: string[] = [];
  active?: RuntimePortTurn;
  uncertain = false;
  hold = true;
  exact = true;
  async startTurn(_session: string, id: string, input: string) {
    this.prompts.push(input);
    const turn: RuntimePortTurn = { id, input, status: "running", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    this.turns.set(id, turn); this.active = turn;
    if (!this.hold) this.complete();
    return { ...turn };
  }
  complete() { if (this.active) { this.active.status = "completed"; this.active.response = { role: "assistant", content: "done" }; this.active = undefined; } }
  async turn(_session: string, id: string) { const turn = this.turns.get(id); return turn && { ...turn }; }
  async send() { throw new Error("session-only send not expected"); }
  async messages() { return []; }
  async status() { return this.active ? "working" as const : "idle" as const; }
  async interrupt() { this.complete(); }
  async sessionCapabilities() { return { version: 1 as const, safeActivityEvents: false, interrupt: true,
    reconnectExisting: false, interactiveAttach: false, openDiagnostic: false, liveSkillVerification: false, exactTurnSteering: this.exact }; }
  async steerTurn(_session: string, id: string, input: string) {
    assert.equal(this.active?.id, id);
    this.steers.push(input);
    if (this.uncertain) throw new Error("ack lost after write");
  }
}

test("authenticated steering APIs preserve pending edits, one-shot conversion and reviewed scope", async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-steering-"));
  const storage = await DrizzleLibSqlConversationStorage.open({ url: `file:${join(directory, "data.db")}` });
  const core = await createConversationHttpServer({ service: new ConversationService(storage) });
  const client = new ConversationClient(core.endpoint, { serviceToken: core.serviceToken });
  const author = await client.createIdentity({ type: "human" });
  const other = await client.createIdentity({ type: "human" });
  const agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "steering", name: "Steering" });
  for (const [identity, handle] of [[author, "owner"], [other, "other"], [agent, "agent"]] as const)
    await client.addWorkspaceMember(workspace.id, { identityId: identity.id, mentionHandle: handle, accessRole: identity === author ? "owner" : "member" });
  const conversation = await client.createConversation({ workspaceId: workspace.id, participantIds: [author.id, other.id, agent.id] });
  const runtime = new HeldRuntime();
  const relay = new ConversationRuntimeRelay({ client, conversationId: conversation.id,
    bindings: [{ participantId: agent.id, sessionId: "private-session", runtime, verifyLease: async () => true }], turnPollIntervalMs: 5 });
  const lifecycle = { available: true, startConversationAgent: async () => {}, replaceConversationAgent: async () => {}, stopConversationAgent: async () => {}, cancelCurrentConversationAgent: async () => {},
    steeringEligibility: async (id: string, participant: string) => id === conversation.id ? relay.steeringEligibility(participant)
      : { participantId: participant, turnScope: id, canSteer: false as const, reason: "unavailable" as const },
    steerReviewed: async (_id: string, participant: string, token: string, body: string) => relay.steerReviewed(participant, token, body) };
  const control = new LocalControlService({ conversations: client, bindings: { listConversationBindings: async () => [] }, runtimes: {}, lifecycle });
  const sessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5174/", currentHumanIdentityId: author.id, sessionKey: Buffer.alloc(32, 1) });
  const server = await createLocalControlHttpServer({ service: control, port: 0, browserSessions: sessions, allowedOrigins: [sessions.browserOrigin] });
  const bootstrap = await fetch(sessions.issueLaunchUrl(server.endpoint), { redirect: "manual" });
  const cookie = bootstrap.headers.get("set-cookie")!.split(";", 1)[0]!;
  const base = `/local/conversations/${conversation.id}`;
  const request = async (path: string, method = "GET", body?: unknown) => fetch(`${server.endpoint}${path}`, {
    method, headers: { cookie, origin: sessions.browserOrigin, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  try {
    const background = await client.postMessage(conversation.id, { participantId: author.id, body: "context for a different recipient", to: [other.id] });
    await relay.start();
    await client.postMessage(conversation.id, { participantId: author.id, body: "@agent start", to: [agent.id] });
    const eligible = await until(async () => (await request(`${base}/agents/${agent.id}/steering-eligibility`)).json(), value => value.canSteer);
    assert.equal(eligible.turnScope, conversation.id);
    const sealedContext = await request(`${base}/messages/${background.id}`, "PATCH", { expectedRevision: 1, body: "too late" });
    assert.equal(sealedContext.status, 409);
    assert.equal((await sealedContext.json()).current.state, "sealed");
    runtime.exact = false;
    assert.equal((await (await request(`${base}/agents/${agent.id}/steering-eligibility`)).json()).reason, "unverified");
    runtime.exact = true;
    const images = await request(`${base}/steering`, "POST", { participantId: agent.id, requestId: "images_request_0001", targetToken: eligible.targetToken, body: "image", attachmentIds: ["image"] });
    assert.equal(images.status, 400); assert.equal((await images.json()).code, "attachments_unsupported");
    assert.equal(JSON.stringify(eligible).includes("private-session"), false);
    const queued = await client.postMessage(conversation.id, { participantId: author.id, body: "queued", to: [agent.id] }, { idempotencyKey: "original-queue" });
    const rows = (await (await request(`${base}/messages`)).json()).messages;
    assert.equal(rows.find((value: any) => value.id === queued.id).delivery.editable, true);
    const notAuthor = await client.deliveryOperation(conversation.id, { operation: "list", actorId: other.id });
    assert.equal(notAuthor.messages!.find(value => value.id === queued.id)!.delivery!.editable, false);
    const forbidden = await client.deliveryOperation(conversation.id, { operation: "mutate", actorId: other.id, messageId: queued.id, mutation: "cancel", expectedRevision: 1 });
    assert.equal(forbidden.error?.code, "forbidden");
    const edited = await request(`${base}/messages/${queued.id}`, "PATCH", { body: "edited @other", expectedRevision: 1 });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).message.sequence, queued.sequence);
    const replay = await client.postMessage(conversation.id, { participantId: author.id, body: "queued", to: [agent.id] }, { idempotencyKey: "original-queue" });
    assert.equal(replay.body, "edited @other");
    const input = { participantId: agent.id, targetToken: eligible.targetToken, requestId: "steering_request_0001", body: "edited @other", pendingMessage: { messageId: queued.id, expectedRevision: 2 } };
    const accepted = await request(`${base}/steering`, "POST", input);
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), { requestId: input.requestId, messageId: queued.id, participantId: agent.id, state: "accepted" });
    assert.equal((await (await request(`${base}/steering`, "POST", input)).json()).state, "accepted");
    assert.deepEqual(runtime.steers, ["edited @other"]);
    const conflict = await request(`${base}/steering`, "POST", { ...input, body: "changed retry" });
    assert.equal(conflict.status, 409); assert.equal((await conflict.json()).code, "request_id_conflict");
    const attachmentId = createResourceId("attachment");
    await storage.stageAttachment({ id: attachmentId, conversationId: conversation.id, uploaderIdentityId: author.id,
      filename: "image.png", mimeType: "image/png", size: 1, contentHash: "a".repeat(64), status: "staged", createdAt: new Date().toISOString() });
    const imageMessage = await client.postMessage(conversation.id, { participantId: author.id, body: "image", to: [agent.id], attachmentIds: [attachmentId] });
    const imageEdit = await request(`${base}/messages/${imageMessage.id}`, "PATCH", { expectedRevision: 1, body: "image edited" });
    assert.equal(imageEdit.status, 200);
    assert.equal((await imageEdit.json()).message.attachments[0].id, attachmentId);
    const imageConversion = await request(`${base}/steering`, "POST", { participantId: agent.id, targetToken: eligible.targetToken,
      requestId: "image_conversion_0001", body: "image edited", pendingMessage: { messageId: imageMessage.id, expectedRevision: 2 } });
    assert.equal(imageConversion.status, 409); assert.equal((await imageConversion.json()).code, "attachments_unsupported");
    assert.equal((await request(`${base}/messages/${imageMessage.id}/cancel`, "POST", { expectedRevision: 2 })).status, 200);
    const skill = await client.postMessage(conversation.id, { participantId: author.id, body: "skill arguments", to: [],
      authoredInvocationId: "private-invocation", authoredSkill: { name: "skill", documentId: "document", source: "workspace", revision: 1 } });
    const skillRows = (await (await request(`${base}/messages`)).json()).messages;
    assert.equal(skillRows.find((value: any) => value.id === skill.id).delivery.editable, false);
    assert.equal((await request(`${base}/messages/${skill.id}/cancel`, "POST", { expectedRevision: 1 })).status, 409);
    const canceled = await client.postMessage(conversation.id, { participantId: author.id, body: "never delivered", to: [agent.id] });
    assert.equal((await request(`${base}/messages/${canceled.id}/cancel`, "POST", { expectedRevision: 1 })).status, 200);
    const lateEdit = await request(`${base}/messages/${queued.id}`, "PATCH", { expectedRevision: 3, body: "late" });
    assert.equal(lateEdit.status, 409);
    const thread = await client.createThread(conversation.id, { actorIdentityId: author.id, rootMessageId: (await client.listMessages(conversation.id))[0]!.id });
    const scoped = await request(`/local/conversations/${thread.id}/agents/${agent.id}/steering-eligibility`);
    assert.equal((await scoped.json()).canSteer, false);
    runtime.uncertain = true;
    const unknownInput = { participantId: agent.id, targetToken: eligible.targetToken, requestId: "steering_request_0002", body: "uncertain" };
    assert.equal((await (await request(`${base}/steering`, "POST", unknownInput)).json()).state, "uncertain");
    await request(`${base}/steering`, "POST", unknownInput);
    assert.equal(runtime.steers.length, 2);
    runtime.uncertain = false;
    runtime.hold = false; runtime.complete();
    await until(async () => (await client.listMessages(conversation.id)).filter(message => message.participantId === agent.id).length, count => count >= 1);
    assert.equal(runtime.prompts.length, 1, "converted/canceled/steering messages never become normal turns");
    const stale = await request(`${base}/steering`, "POST", { participantId: agent.id, targetToken: eligible.targetToken, requestId: "steering_request_0003", body: "stale" });
    assert.equal((await stale.json()).state, "not_delivered");
    assert.equal(runtime.steers.length, 2);
    assert.equal((await fetch(`${server.endpoint}${base}/messages`)).status, 401);
  } finally {
    runtime.hold = false; runtime.complete();
    await relay.stop(); await server.close(); await core.close(); await storage.close(); await rm(directory, { recursive: true, force: true });
  }
});

test("persisted unfinished steering recovers uncertain without replay after SQLite reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "steering-recovery-"));
  const url = `file:${join(directory, "data.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url });
  let service = new ConversationService(storage);
  try {
    const author = await service.createIdentity({ type: "human" });
    const agent = await service.createIdentity({ type: "agent" });
    const workspace = await service.createWorkspace({ slug: "recovery", name: "Recovery" });
    await service.addWorkspaceMember(workspace.id, { identityId: author.id, mentionHandle: "owner", accessRole: "owner" });
    await service.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
    const conversation = await service.createConversation({ workspaceId: workspace.id, participantIds: [author.id, agent.id] });
    const input = { operation: "create", actorId: author.id, participantId: agent.id, requestId: "recovery_request_0001", targetToken: "reviewed-original-token", body: "once" };
    assert.equal((await service.deliveryOperation(conversation.id, input)).created, true);
    assert.equal((await service.deliveryOperation(conversation.id, { operation: "claim", actorId: author.id, requestId: input.requestId })).claimed, true);
    assert.equal((await service.deliveryOperation(conversation.id, { operation: "claim", actorId: author.id, requestId: input.requestId })).claimed, false);
    await storage.close(); storage = await DrizzleLibSqlConversationStorage.open({ url }); service = new ConversationService(storage);
    let calls = 0;
    const recovered = new SteeringControl({ getConversation: id => service.getConversation(id), deliveryOperation: (id, value) => service.deliveryOperation(id, value) }, {
      available: true, startConversationAgent: async () => {}, replaceConversationAgent: async () => {}, stopConversationAgent: async () => {}, cancelCurrentConversationAgent: async () => {},
      steerReviewed: async () => { calls += 1; return { state: "accepted" }; },
    });
    assert.equal((await recovered.receipt(conversation.id, author.id, input.requestId)).state, "uncertain");
    assert.equal((await recovered.submit(conversation.id, author.id, { participantId: agent.id, requestId: input.requestId, targetToken: input.targetToken, body: input.body })).state, "uncertain");
    assert.equal(calls, 0);
    assert.equal((await service.listMessages(conversation.id)).length, 1);
  } finally { await storage.close(); await rm(directory, { recursive: true, force: true }); }
});
