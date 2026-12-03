import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { DrizzleLibSqlConversationStorage } from "@minu/channels-storage-drizzle";
import { DrizzleLibSqlRelayStorage } from "@minu/channels-relay-storage-drizzle";
import { createLocalProductApp } from "../src/local.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { ConversationService, ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { LocalControlService, LocalControlBrowserSessions, createLocalControlHttpServer, type LocalControlBindingRecord } from "../src/server.ts";

async function fixture(t: test.TestContext, fenceConversationDeletion?: (ids: string[]) => () => void) {
  const core = new ConversationService();
  const server = await createConversationHttpServer({ service: core });
  t.after(() => server.close());
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const owner = await client.createIdentity({ type: "human" });
  const member = await client.createIdentity({ type: "human" });
  const agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "delete", name: "Delete" });
  for (const [identity, handle, role] of [[owner, "owner", "owner"], [member, "member", "member"], [agent, "agent", "member"]] as const) {
    await client.addWorkspaceMember(workspace.id, { identityId: identity.id, mentionHandle: handle, accessRole: role });
  }
  const parent = await client.createConversation({ workspaceId: workspace.id, actorIdentityId: owner.id, participantIds: [owner.id, agent.id], name: "Scratchpad" });
  const root = await client.postMessage(parent.id, { participantId: owner.id, body: "Root" });
  const thread = await client.createThread(parent.id, { actorIdentityId: owner.id, rootMessageId: root.id });
  const binding: LocalControlBindingRecord = { agentIdentityId: agent.id, runtimeAdapter: "fake", runtimeSessionId: "child-session", state: "connected", wakePolicy: "mentions" };
  let status: "working" | "idle" | "offline" = "working";
  let queued = 0;
  let exact = true;
  let stops = 0;
  let fences = 0;
  const service = new LocalControlService({ conversations: client, fenceConversationDeletion,
    withConversationMessageAdmission: (id, operation) => core.withConversationMessageAdmission(id, operation),
    bindings: { async listConversationBindings(id) { return id === thread.id ? [binding] : []; } },
    runtimes: { fake: { async status() { return status; } } },
    lifecycle: { available: true,
      fenceConversationAdmission() { fences++; return () => { fences--; }; },
      isAttached: () => true,
      agentWorkSnapshot: () => ({ activeTurns: status === "working" ? 1 : 0, queuedTurns: queued, queuedTurnsExact: exact }),
      async refreshConversationWorkSnapshot() {},
      async startConversationAgent() {}, async replaceConversationAgent() {}, async cancelCurrentConversationAgent() {},
      async stopConversationAgent() { stops++; binding.state = "paused"; },
    },
  });
  return { core, client, service, owner, member, parent, thread,
    status(value: typeof status) { status = value; }, queue(value: number, isExact = true) { queued = value; exact = isExact; }, stats: () => ({ stops, fences }) };
}

test("deletion authorizes the human and exact name before stopping or fencing any session", async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.deleteConversation(f.parent.id, f.member.id, f.parent.name), /owner or admin/);
  await assert.rejects(f.service.deleteConversation(f.parent.id, f.owner.id, "outdated name"), /name changed/);
  assert.deepEqual(f.stats(), { stops: 0, fences: 0 });
  assert.equal((await f.client.getConversationLifecycle(f.parent.id)).state, "active");
});

test("delete rejects working, offline, queued and uncertain child work, then stops idle agents and deletes all threads", async t => {
  const f = await fixture(t);
  for (const status of ["working", "offline"] as const) {
    f.status(status);
    await assert.rejects(f.service.deleteConversation(f.parent.id, f.owner.id, f.parent.name), /idle or stopped/);
    assert.deepEqual(f.stats(), { stops: 0, fences: 0 });
    assert.deepEqual(await f.client.listPendingConversationDeletions(), []);
  }
  f.status("idle");
  for (const [queued, exact] of [[1, true], [0, false]] as const) {
    f.queue(queued, exact);
    await assert.rejects(f.service.deleteConversation(f.parent.id, f.owner.id, f.parent.name), /idle or stopped/);
  }
  f.queue(0);
  await Promise.all([f.service.deleteConversation(f.parent.id, f.owner.id, f.parent.name), f.service.deleteConversation(f.parent.id, f.owner.id, f.parent.name)]);
  assert.deepEqual(f.stats(), { stops: 1, fences: 0 });
  await assert.rejects(f.client.getConversation(f.parent.id), { status: 410 });
  await assert.rejects(f.client.getConversation(f.thread.id), { status: 410 });
  await f.service.deleteConversation(f.parent.id, f.owner.id, f.parent.name);
});

test("browser deletion requires sign-in, same origin and name confirmation, and rejects actor impersonation", async t => {
  const f = await fixture(t); f.status("idle");
  const sessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5199/", currentHumanIdentityId: f.owner.id });
  const server = await createLocalControlHttpServer({ service: f.service, browserSessions: sessions, allowedOrigins: [sessions.browserOrigin], port: 0 });
  t.after(() => server.close());
  const boot = await fetch(sessions.issueLaunchUrl(server.endpoint), { redirect: "manual" });
  const cookie = boot.headers.get("set-cookie")!.split(";", 1)[0]!;
  const headers = { cookie, origin: sessions.browserOrigin, "content-type": "application/json" };
  const path = `${server.endpoint}/local/conversations/${f.parent.id}`;
  assert.equal((await fetch(path, { method: "DELETE", headers: { ...headers, origin: "https://foreign.example" }, body: JSON.stringify({ confirmedName: f.parent.name }) })).status, 403);
  assert.equal((await fetch(path, { method: "DELETE", headers, body: JSON.stringify({ confirmedName: f.parent.name, actorIdentityId: f.member.id }) })).status, 400);
  assert.equal((await fetch(path, { method: "DELETE", headers: { ...headers, cookie: "" }, body: JSON.stringify({ confirmedName: f.parent.name }) })).status, 401);
  assert.equal((await fetch(path, { method: "DELETE", headers, body: JSON.stringify({ confirmedName: f.parent.name }) })).status, 200);
  assert.equal((await fetch(path, { method: "DELETE", headers, body: JSON.stringify({ confirmedName: f.parent.name }) })).status, 200);
});


test("product restart completes only accepted deletion, destroys owned managed sessions and clears private history", async t => {
  const directory = await mkdtemp(join(tmpdir(), "delete-product-"));
  const managed = new Map([["owned-session", { id: "owned-session", ownerId: "owner", state: "suspended" as const }]]);
  const destroyed: string[] = [];
  const runtime = { async start() { throw new Error("Deletion must never launch an agent"); }, async status() { return "idle" as const; },
    async send() {}, async messages() { return []; }, async stop() {},
    async getManagedSession(id: string, ownerId: string) { const value = managed.get(id); return value?.ownerId === ownerId ? value : undefined; },
    async destroy(id: string, ownerId: string) { assert.equal(ownerId, "owner"); destroyed.push(id); managed.delete(id); } };
  const options = { dataDirectory: directory, conversationsPort: 0, controlPort: 0, webUrl: "http://127.0.0.1:5199/", runtimeAdapter: "fake", runtime };
  let app = await createLocalProductApp(options);
  let closed = false;
  t.after(async () => { if (!closed) await app.close(); await rm(directory, { recursive: true, force: true }); });
  let client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  const owner = app.humanIdentityId;
  const workspace = await client.createWorkspace({ slug: "delete", name: "Delete" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner, mentionHandle: "owner", accessRole: "owner" });
  const parent = await client.createConversation({ workspaceId: workspace.id, actorIdentityId: owner, participantIds: [owner], name: "Delete me" });
  const permanent = await client.createConversation({ workspaceId: workspace.id, actorIdentityId: owner, participantIds: [owner], name: "Keep me" });
  await app.close(); closed = true;
  const storage = await DrizzleLibSqlConversationStorage.open({ url: `file:${join(directory, "channels.db")}` });
  const core = new ConversationService(storage, undefined, { beforeConversationDeletion: async () => { throw new Error("Disconnected"); } });
  await core.updateConversationLifecycle(parent.id, { actorIdentityId: owner, state: "settled" });
  await assert.rejects(core.deleteConversation(parent.id, owner, parent.name), /Disconnected/);
  await storage.close();
  const privateUrl = `file:${join(directory, "relay.db")}`;
  let privateStore = await DrizzleLibSqlRelayStorage.open({ url: privateUrl });
  const now = new Date().toISOString();
  await privateStore.putConversationCreationSetup({ workspaceId: workspace.id, conversationId: parent.id, actorIdentityId: owner, name: parent.name, participants: [] });
  await privateStore.putAgentConfig({ id: "config", workspaceId: workspace.id, agentIdentityId: "historical-agent", status: "active", createdAt: now, updatedAt: now });
  await privateStore.putBinding({ id: "binding", workspaceAgentConfigId: "config", workspaceId: workspace.id, conversationId: parent.id,
    agentIdentityId: "historical-agent", runtimeAdapter: "fake", runtimeSessionId: "owned-session", runtimeOwnerId: "owner", generation: 1,
    state: "connected", wakePolicy: "mentions", createdAt: now, updatedAt: now }, { origin: "started" });
  await privateStore.pauseBinding("binding", 1, 0, now);
  await privateStore.close();
  app = await createLocalProductApp(options); closed = false;
  client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  let gone = false;
  for (let tries = 0; tries < 100 && !gone; tries++) {
    await client.getConversation(parent.id).catch(error => { if (error.status === 410) gone = true; else throw error; });
    if (!gone) await delay(20);
  }
  assert.equal(gone, true);
  assert.deepEqual(destroyed, ["owned-session"]);
  assert.equal((await client.getConversation(permanent.id)).id, permanent.id);
  await app.close(); closed = true;
  privateStore = await DrizzleLibSqlRelayStorage.open({ url: privateUrl });
  assert.equal(await privateStore.getConversationCreationSetup(workspace.id, parent.id), undefined);
  assert.deepEqual(await privateStore.listSessionHistory(parent.id), []);
  assert.deepEqual(await privateStore.listConversationBindings(parent.id), []);
  await privateStore.close();
});


test("deleting an older profile's startup conversation preserves launch and does not recreate it on reopen", async t => {
  const directory = await mkdtemp(join(tmpdir(), "delete-legacy-profile-"));
  const runtime = { async start() { throw new Error("Unexpected launch"); }, async status() { return "idle" as const; }, async send() {}, async messages() { return []; }, async stop() {} };
  const options = { dataDirectory: directory, workspaceRoot: directory, conversationsPort: 0, controlPort: 0,
    webUrl: "http://127.0.0.1:5199/", runtimeAdapter: "fake", runtime };
  let app = await createLocalProductApp(options);
  let closed = false;
  t.after(async () => { if (!closed) await app.close(); await rm(directory, { recursive: true, force: true }); });
  const profilePath = join(directory, "local-profile.json");
  const original = await readFile(profilePath, "utf8");
  assert.equal(JSON.parse(original).version, 1);
  const id = app.conversationId!;
  const owner = app.humanIdentityId;
  let client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  const conversation = await client.getConversation(id);
  const bootstrap = await fetch(app.issueBrowserLaunchUrl(), { redirect: "manual" });
  const cookie = bootstrap.headers.get("set-cookie")!.split(";", 1)[0]!;
  const result = await fetch(`${app.controlEndpoint}/local/conversations/${id}`, { method: "DELETE", headers: {
    cookie, origin: "http://127.0.0.1:5199", "content-type": "application/json",
  }, body: JSON.stringify({ confirmedName: conversation.name }) });
  assert.equal(result.status, 200, await result.text());
  assert.deepEqual(JSON.parse(await readFile(profilePath, "utf8")), { version: 2, currentHumanIdentityId: owner });
  await app.close(); closed = true;
  // Upgrade recovery also tolerates an old profile that still references a
  // confirmed deleted ID, while unknown/missing IDs retain their old checks.
  await writeFile(profilePath, original);
  app = await createLocalProductApp(options); closed = false;
  assert.equal(app.conversationId, undefined);
  assert.equal(app.humanIdentityId, owner);
  client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  await assert.rejects(client.getConversation(id), { status: 410 });
  assert.deepEqual(JSON.parse(await readFile(profilePath, "utf8")), { version: 2, currentHumanIdentityId: owner });
});


test("local terminal deletion guard runs after authorization and before any agent stops or archive", async t => {
  let guarded: string[] | undefined;
  const f = await fixture(t, ids => { guarded = ids; throw new Error("Stop terminals first"); });
  f.status("idle");
  await assert.rejects(f.service.deleteConversation(f.parent.id, f.member.id, f.parent.name), /owner or admin/);
  assert.equal(guarded, undefined);
  await assert.rejects(f.service.deleteConversation(f.parent.id, f.owner.id, f.parent.name), /Stop terminals first/);
  assert.deepEqual(guarded, [f.parent.id, f.thread.id]);
  assert.deepEqual(f.stats(), { stops: 0, fences: 0 });
  assert.equal((await f.client.getConversationLifecycle(f.parent.id)).state, "active");
  assert.deepEqual(await f.client.listPendingConversationDeletions(), []);
});

test("product deletion requires explicit terminal Stop and completes cleanup through the wired daemon", async t => {
  const directory = await mkdtemp(join(tmpdir(), "delete-terminal-product-"));
  const app = await createLocalProductApp({ dataDirectory: join(directory, "data"), workspaceRoot: directory,
    conversationsPort: 0, controlPort: 0, webUrl: "http://127.0.0.1:5199/", runtimeAdapter: "fake",
    runtime: { async status() { return "offline"; } } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  const workspace = (await client.listWorkspaces())[0]!;
  const conversation = (await client.listWorkspaceConversations(workspace.id))[0]!;
  const launch = new URL(app.issueBrowserLaunchUrl());
  launch.host = new URL(app.controlEndpoint).host;
  const boot = await fetch(launch, { redirect: "manual" });
  const cookie = boot.headers.get("set-cookie")!.split(";", 1)[0]!;
  const headers = { cookie, origin: "http://127.0.0.1:5199", "content-type": "application/json" };
  const base = `${app.controlEndpoint}/local/conversations/${conversation.id}`;
  const created = await fetch(`${base}/terminals`, { method: "POST", headers, body: "{}" });
  assert.equal(created.status, 201);
  const { session } = await created.json() as { session: { id: string } };
  const remove = () => fetch(base, { method: "DELETE", headers, body: JSON.stringify({ confirmedName: conversation.name }) });
  const rejected = await remove();
  assert.equal(rejected.status, 409);
  assert.match((await rejected.json() as { error: string }).error, /Stop this Conversation's terminals/);
  assert.equal((await client.getConversationLifecycle(conversation.id)).state, "active");
  assert.equal((await fetch(`${base}/terminals/${session.id}/stop`, { method: "POST", headers })).status, 200);
  const deadline = Date.now() + 8_000;
  while (true) {
    const result = await remove();
    if (result.status === 200) break;
    assert.equal(result.status, 409);
    assert.ok(Date.now() < deadline, "Stopped terminal cleanup must permit deletion");
    await delay(25);
  }
  await assert.rejects(client.getConversation(conversation.id), { status: 410 });
});
