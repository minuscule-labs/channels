import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import test from "node:test";
import { createConversationHttpServer } from "@minu/channels-core";
import { ConversationClient } from "@minu/channels-core/client";
import { defaultRelayMigrationsFolder, DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { LocalControlClient } from "../src/client.ts";
import { createLocalControlDaemon } from "../src/daemon.ts";
import { RoutineService } from "../src/routines.ts";
import { createLocalControlHttpServer, LocalControlService } from "../src/server.ts";
import { LocalControlBrowserSessions } from "../src/session.ts";

const first = Date.parse("2026-12-01T09:00Z");
const minute = 60_000;

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "crew-routines-"));
  const databasePath = join(directory, "relay.db");
  const url = localRelayLibSqlUrl(databasePath);
  const core = await createConversationHttpServer();
  const client = new ConversationClient(core.endpoint, { serviceToken: core.serviceToken });
  const stores = new Set<DrizzleLibSqlRelayStorage>();
  t.after(async () => {
    for (const store of stores) await store.close();
    await core.close();
    await rm(directory, { recursive: true, force: true });
  });
  const workspace = await client.createWorkspace({ slug: "routines", name: "Routines" });
  const ws = workspace.id;
  const { id: owner } = await client.createIdentity({ type: "human" });
  const { id: admin } = await client.createIdentity({ type: "human" });
  const { id: member } = await client.createIdentity({ type: "human" });
  const { id: agent } = await client.createIdentity({ type: "agent" });
  for (const [identityId, mentionHandle, accessRole] of [
    [owner, "owner", "owner"], [admin, "admin", "admin"], [member, "member", "member"], [agent, "agent", "member"],
  ] as const) await client.addWorkspaceMember(ws, { identityId, mentionHandle, accessRole });
  const conversation = await client.createConversation({ workspaceId: ws, name: "Daily", actorIdentityId: owner,
    participantIds: [owner, member, agent] });
  let time = first - minute;
  const now = () => new Date(time);
  const delivery: Pick<ConstructorParameters<typeof RoutineService>[0], "agentStatus" | "createMessage"> = {
    agentStatus: async () => ({ state: "idle", wakePolicy: "mentions" }),
    createMessage: core.service.createMessage.bind(core.service),
  };
  const open = async () => {
    const db = await DrizzleLibSqlRelayStorage.open({ url });
    stores.add(db);
    return { db, service: new RoutineService({ client, store: db.routines, now,
      agentStatus: (...args) => delivery.agentStatus(...args), createMessage: (...args) => delivery.createMessage(...args) }) };
  };
  const definition = { name: "Stalled work", kind: "prompt" as const, instructions: "Check for stalled work.",
    firstDueAtMs: first, rrule: "FREQ=MINUTELY;INTERVAL=15", tzid: "UTC" };
  const input = { ...definition, paused: false, requestId: randomUUID(), conversationId: conversation.id, agentIdentityId: agent };
  return { ...await open(), open, client, core, databasePath, delivery, directory, now, ws, owner, admin, agent, member, conversation, input, definition,
    at(minutes: number) { time = first + minutes * minute; },
    async close(db: DrizzleLibSqlRelayStorage) { stores.delete(db); await db.close(); },
  };
}

test("two independent connections claim once, coalesce downtime and survive restart and rollback", async t => {
  const f = await fixture(t);
  const { ws, owner, service, input } = f;
  const { id } = await service.create(ws, owner, input);
  await assert.rejects(service.create(ws, owner, input), { status: 409 });
  await service.tick();
  assert.deepEqual(await service.history(ws, owner, id), []);
  const second = await f.open();
  f.at(0);
  await Promise.all([service.tick(), second.service.tick()]);
  assert.equal((await service.history(ws, owner, id)).length, 1);
  await f.close(f.db);
  await f.close(second.db);
  const restarted = await f.open();
  f.at(67);
  await restarted.service.tick();
  await restarted.service.tick();
  f.at(55);
  await restarted.service.tick();
  const history = await restarted.service.history(ws, owner, id);
  assert.deepEqual(history.map(r => [r.dueAtMs, r.skippedCount, r.outcome]), [
    [first + 60 * minute, 3, "sent"], [first, 0, "sent"],
  ]);
  assert.equal((await restarted.service.list(ws, owner))[0].nextDueAtMs, first + 75 * minute);
  assert.equal((await f.client.listMessages(input.conversationId)).length, 2);
});

test("claim failure rolls back its cursor, and a stale claim cannot survive pause, resume, edits or deletion", async t => {
  const { ws, owner, service, input, definition, db, at } = await fixture(t);
  const { id } = await service.create(ws, owner, input);
  const row = await db.routines.get(ws, owner, id);
  const claim = { deliveryKey: "stale", dueAtMs: first, observedAtMs: first, skippedCount: 0, nextDueAtMs: first + 15 * minute, outcome: "delivery_unknown" as const };
  await assert.rejects(db.routines.record(row, { ...claim, skippedCount: -1 }));
  assert.deepEqual(await db.routines.get(ws, owner, id), row);
  await service.change(ws, owner, id, { action: "turn_off", expectedRevision: 1 });
  assert.equal(await db.routines.record(row, claim), false);
  at(45);
  await service.tick();
  assert.deepEqual(await service.history(ws, owner, id), []);
  await service.change(ws, owner, id, { action: "turn_on", expectedRevision: 2 });
  assert.equal((await service.list(ws, owner))[0].nextDueAtMs, first + 60 * minute);
  const resumed = await db.routines.get(ws, owner, id);
  const edit = { action: "edit", expectedRevision: 3, definition: { ...definition, rrule: "FREQ=MINUTELY;INTERVAL=10", instructions: "New prompt" } };
  await service.change(ws, owner, id, edit);
  await assert.rejects(service.change(ws, owner, id, edit), { status: 409 });
  assert.equal(await db.routines.record(resumed, claim), false);
  at(50);
  await service.tick();
  const latest = await db.routines.get(ws, owner, id);
  assert.equal(latest.instructions, "New prompt");
  assert.equal((await service.history(ws, owner, id))[0].revision, 4);
  await service.change(ws, owner, id, { action: "delete", expectedRevision: 4 });
  assert.equal(await db.routines.record(latest, claim), false);
  assert.deepEqual(await db.routines.history(latest), []);
});

test("validates definitions, current admin, agent, participation and ownership", async t => {
  const { service, ws, owner, member, admin, input, client } = await fixture(t);
  for (const invalid of [{ paused: undefined }, { kind: "workflow" }, { instructions: " " }, { intervalMinutes: 0.1 }, { kind: "command" }, { firstDueAtMs: 8.64e15 },
    { rrule: "FREQ=MINUTELY;INTERVAL=0.1" }, { rrule: "FREQ=SECONDLY" }, { rrule: "FREQ=DAILY;COUNT=9" },
    { rrule: "FREQ=DAILY", tzid: "Unknown/Zone" }, { rrule: "FREQ=WEEKLY;BYDAY=FR" }, { tzid: "America/New_York" },
    { ownerIdentityId: member }, { live: true }, { conversationId: "../other" }]) {
    await assert.rejects(service.create(ws, owner, { ...input, ...invalid }), { status: 400 });
  }
  await assert.rejects(service.create(ws, owner, { ...input, agentIdentityId: member }), { status: 403 });
  await assert.rejects(service.create(ws, member, input), { status: 403 });
  await assert.rejects(service.create(ws, admin, input), { status: 403 });
  const other = await client.createWorkspace({ slug: "other", name: "Other" });
  await client.addWorkspaceMember(other.id, { identityId: owner, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(other.id, { identityId: input.agentIdentityId, mentionHandle: "agent" });
  await assert.rejects(service.create(other.id, owner, input), { status: 403 });
  const { id } = await service.create(ws, owner, input);
  assert.deepEqual(await service.list(ws, admin), []);
  await assert.rejects(service.history(ws, admin, id), { status: 404 });
  await assert.rejects(service.change(ws, admin, id, { action: "turn_off", expectedRevision: 1 }), { status: 404 });
});

test("expiry is exclusive, survives restart and blocks overdue, manual and resumed sends but not deletion", async t => {
  const f = await fixture(t);
  const { ws, owner, input, service, at, client } = f;
  const endsAtMs = first + 30 * minute;
  for (const invalid of [first - 1, first, first + 0.5, 8.64e15 + 1]) {
    await assert.rejects(service.create(ws, owner, { ...input, endsAtMs: invalid }), { status: 400 });
  }
  const { id } = await service.create(ws, owner, { ...input, endsAtMs });
  const paused = await service.create(ws, owner, { ...input, requestId: randomUUID(), endsAtMs, paused: true });
  const missed = await service.create(ws, owner, { ...input, requestId: randomUUID(), endsAtMs, firstDueAtMs: endsAtMs - 1 });
  at(30 - 2 / minute);
  await service.tick();
  assert.equal((await service.history(ws, owner, id))[0].dueAtMs, first + 15 * minute);
  assert.equal((await service.list(ws, owner)).find(r => r.id === id)?.ended, false);
  await f.close(f.db);
  at(30);
  const { service: restarted, db } = await f.open();
  for await (const row of db.routines.due(endsAtMs)) assert.fail(`expired routine ${row.id} was due`);
  await restarted.tick();
  assert.ok((await restarted.list(ws, owner)).every(r => r.ended && r.endsAtMs === endsAtMs));
  await assert.rejects(restarted.change(ws, owner, id, { action: "run_now", requestId: randomUUID(), expectedRevision: 1 }), { status: 409 });
  await assert.rejects(restarted.change(ws, owner, paused.id, { action: "turn_on", expectedRevision: 1 }), { status: 409 });
  at(90);
  await restarted.tick();
  assert.deepEqual(await restarted.history(ws, owner, missed.id), []);
  assert.equal((await restarted.history(ws, owner)).length, 1);
  await restarted.change(ws, owner, id, { action: "delete", expectedRevision: 1 });
  assert.deepEqual(await restarted.history(ws, owner), []);
  assert.equal((await client.listMessages(input.conversationId)).length, 1);
});

test("omitting a deadline preserves it; explicitly reopening an ended routine leaves it off", async t => {
  const { service, ws, owner, input, definition, at } = await fixture(t);
  const endsAtMs = first + minute;
  const { id } = await service.create(ws, owner, { ...input, endsAtMs });
  await service.change(ws, owner, id, { action: "edit", expectedRevision: 1, definition });
  assert.equal((await service.list(ws, owner))[0].endsAtMs, endsAtMs);
  at(1);
  await assert.rejects(service.change(ws, owner, id, { action: "edit", expectedRevision: 2, definition }), { status: 400 });
  await service.change(ws, owner, id, { action: "edit", expectedRevision: 2, definition: { ...definition, endsAtMs: null } });
  const [updated] = await service.list(ws, owner);
  assert.equal(updated.endsAtMs, null);
  assert.equal(updated.ended, false);
  assert.equal(updated.paused, true);
  await service.change(ws, owner, id, { action: "turn_on", expectedRevision: updated.revision });
  assert.equal((await service.list(ws, owner))[0].nextDueAtMs, first + 15 * minute);
});

test("crossing the deadline in final message admission cancels both manual and scheduled sends", async t => {
  const { service, ws, owner, input, client, delivery, at } = await fixture(t);
  const endsAtMs = first + minute;
  const { id } = await service.create(ws, owner, { ...input, endsAtMs });
  let checks = 0;
  delivery.agentStatus = async () => {
    if (++checks === 2) at(1);
    return { state: "idle", wakePolicy: "mentions" };
  };
  at(0);
  await service.tick();
  assert.equal((await service.history(ws, owner, id))[0].outcome, "canceled");
  const manual = await service.create(ws, owner, { ...input, requestId: randomUUID(), paused: true, endsAtMs: first + 2 * minute });
  delivery.agentStatus = async () => { at(2); return { state: "idle", wakePolicy: "mentions" }; };
  assert.deepEqual(await service.change(ws, owner, manual.id, { action: "run_now", requestId: randomUUID(), expectedRevision: 1 }),
    { outcome: "canceled" });
  assert.deepEqual(await client.listMessages(input.conversationId), []);
});

test("Manage Channels does not let an agent schedule as a human or control the owner's routines", async t => {
  const { service, ws, owner, agent, input, client } = await fixture(t);
  const approved = await client.updateWorkspaceMember(ws, agent, { actorIdentityId: owner, manageChannels: true });
  assert.equal(approved.manageChannels, true);
  await assert.rejects(service.create(ws, agent, input), { status: 403 });
  const routine = await service.create(ws, owner, { ...input, paused: true });
  await assert.rejects(service.list(ws, agent), { status: 403 });
  await assert.rejects(service.history(ws, agent, routine.id), { status: 403 });
  for (const change of [{ action: "turn_on" }, { action: "run_now", requestId: randomUUID() }, { action: "delete" }]) {
    await assert.rejects(service.change(ws, agent, routine.id, { ...change, expectedRevision: 1 }), { status: 403 });
  }
  assert.deepEqual(await service.list(ws, owner), [routine]);
  assert.deepEqual(await service.history(ws, owner), []);
  assert.deepEqual(await client.listMessages(input.conversationId), []);
});

test("settled conversations skip, revoked participation pauses, conversation purge removes all routine data", async t => {
  const { service, ws, owner, member, input, conversation, client, at, db } = await fixture(t);
  const { id } = await service.create(ws, owner, input);
  await client.updateConversationLifecycle(conversation.id, { state: "settled", actorIdentityId: owner });
  at(0);
  await service.tick();
  await client.updateConversationLifecycle(conversation.id, { state: "active", actorIdentityId: owner });
  await client.updateConversationParticipants(conversation.id, { actorIdentityId: owner, participantIds: [owner, member],
    expectedRosterRevision: conversation.rosterRevision });
  at(15);
  await service.tick();
  at(30);
  await service.tick();
  assert.deepEqual((await service.history(ws, owner, id)).map(r => r.outcome), ["access_revoked", "conversation_inactive"]);
  const row = await db.routines.get(ws, owner, id);
  assert.equal(row.paused, true);
  await assert.rejects(service.change(ws, owner, id, { action: "turn_on", expectedRevision: row.revision }), { status: 403 });
  await db.purgeConversationData([conversation.id]);
  assert.deepEqual(await db.routines.history(row), []);
  assert.deepEqual(await service.list(ws, owner), []);
});

test("local browser routes require a session, reject bearer credentials and keep manual runs off the schedule", async t => {
  const { service, ws, owner, admin, input, client, db } = await fixture(t);
  const sessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5174", currentHumanIdentityId: owner });
  const server = await createLocalControlHttpServer({ port: 0, browserSessions: sessions, routines: service,
    service: new LocalControlService({ conversations: client, bindings: db, runtimes: {} }) });
  t.after(() => server.close());
  const bootstrap = await fetch(sessions.issueLaunchUrl(server.endpoint), { redirect: "manual" });
  const cookie = bootstrap.headers.get("set-cookie")!.split(";", 1)[0]!;
  const url = `${server.endpoint}/local/workspaces/${ws}/routines`;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(`${url}/runs`)).status, 401);
  assert.equal((await fetch(url, { headers: { cookie, authorization: "Bearer example" } })).status, 401);
  const browser = new LocalControlClient(server.endpoint, {
    transport: (path, init) => fetch(server.endpoint + path, { ...init, headers: { ...init.headers, cookie } }),
  });
  const routine = await browser.createRoutine(ws, { ...input, paused: true });
  const manual = { action: "run_now" as const, requestId: randomUUID(), expectedRevision: 1 };
  assert.deepEqual(await browser.changeRoutine(ws, routine.id, manual), { outcome: "sent" });
  await assert.rejects(browser.changeRoutine(ws, routine.id, manual), { status: 409 });
  assert.deepEqual(await browser.listRoutines(ws), [routine]);
  const [run] = await browser.routineHistory(ws, routine.id);
  assert.equal(run.routineId, routine.id);
  assert.deepEqual(await browser.routineHistory(ws), [run]);
  assert.deepEqual(await service.history(ws, admin), []);
  const other = await client.createWorkspace({ slug: "separate", name: "Separate" });
  await client.addWorkspaceMember(other.id, { identityId: owner, mentionHandle: "owner", accessRole: "owner" });
  assert.deepEqual(await browser.routineHistory(other.id), []);
  assert.equal(run.dueAtMs, null);
  assert.equal(run.outcome, "sent");
  assert.equal("deliveryKey" in run, false);
  assert.equal((await fetch(url, { headers: { cookie } })).headers.get("cache-control"), "no-store");
  assert.equal((await client.listMessages(input.conversationId)).length, 1);
});

test("local daemon checks overdue routines on startup without a browser or Runtime", async t => {
  const f = await fixture(t);
  const routine = await f.service.create(f.ws, f.owner, f.input);
  await f.close(f.db);
  f.at(31);
  const daemon = await createLocalControlDaemon({
    currentHumanIdentityId: f.owner, conversationsEndpoint: f.core.endpoint, conversationsServiceToken: f.core.serviceToken,
    relayDatabasePath: f.databasePath, port: 0, now: f.now, runtimes: {}, recordAgentDiagnostics: false,
  });
  try {
    const reader = await f.open();
    const history = () => reader.service.history(f.ws, f.owner, routine.id);
    const deadline = Date.now() + 3_000;
    // The daemon records a claim before checking agent availability.
    let runs = await history();
    while ((!runs.length || runs[0].outcome === "delivery_unknown") && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 15));
      runs = await history();
    }
    assert.deepEqual(runs.map(run => [run.dueAtMs, run.skippedCount, run.outcome]), [
      [first + 30 * minute, 2, "agent_unavailable"],
    ]);
    assert.deepEqual(await f.client.listMessages(f.conversation.id), []);
  } finally {
    await daemon.close();
  }
});

async function managedRoutine(t: test.TestContext, paused: boolean) {
  const f = await fixture(t);
  const { db, directory, ws, owner, agent, input, core, client } = f;
  const now = new Date().toISOString();
  await db.putWorkspaceConfig({ workspaceId: ws, rootUri: directory, createdAt: now, updatedAt: now });
  await db.putAgentConfig({ id: "test", workspaceId: ws, agentIdentityId: agent, runtimeAdapter: "fake",
    status: "active", createdAt: now, updatedAt: now });
  const routine = await f.service.create(ws, owner, { ...input, name: "Health log", instructions: "Ask for a check-in.", paused });
  if (paused) f.at(1); // Already due, but Off must prevent the startup poll from sending.
  await f.close(db);
  const prompts: string[] = [];
  const replies: Array<{ role: "assistant"; content: string }> = [];
  const runtime = {
    async start() { throw new Error("Expected a managed session"); },
    async startManaged(_config: unknown, ownerId: string) { return { id: "fake-1", ownerId }; },
    async listManagedSessions(ownerId: string) { return [{ id: "fake-1", ownerId, state: "active" as const }]; },
    async status() { return "idle" as const; },
    async send(_id: string, prompt: string) {
      prompts.push(prompt);
      replies.push({ role: "assistant", content: "Ready to check in?" });
    },
    async messages() { return [...replies]; },
  };
  const start = () => createLocalControlDaemon({
    currentHumanIdentityId: owner, conversationsEndpoint: core.endpoint, conversationsServiceToken: core.serviceToken,
    createMessage: core.service.createMessage.bind(core.service), relayDatabasePath: f.databasePath, now: f.now,
    port: 0, webUrl: "http://127.0.0.1:5174", runtimes: { fake: runtime }, recordAgentDiagnostics: false,
  });
  const daemon = await start();
  try {
    const launch = await fetch(daemon.issueBrowserLaunchUrl(), { redirect: "manual" });
    const cookie = launch.headers.get("set-cookie")!.split(";", 1)[0]!;
    const browser = new LocalControlClient(daemon.endpoint, {
      transport: (path, init) => fetch(daemon.endpoint + path, { ...init, headers: { ...init.headers, cookie } }),
    });
    await browser.startConversationAgent(input.conversationId, agent);
    assert.deepEqual(await browser.routineHistory(ws, routine.id), []);
    const checkDelivery = async () => {
      const deadline = Date.now() + 5_000;
      while ((await client.listMessages(input.conversationId)).length < 2 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.equal(prompts.length, 1);
      assert.match(prompts[0], /Ask for a check-in/);
      const messages = await client.listMessages(input.conversationId);
      assert.deepEqual(messages.map(m => m.participantId), [owner, agent]);
      assert.deepEqual(messages[0].to, [agent]);
    };
    return { ...f, routine, daemon, start, browser, checkDelivery };
  } catch (error) { await daemon.close(); throw error; }
}

test("Off stops the schedule and Run now delivers once through the daemon to a fake managed agent", async t => {
  const { ws, routine, daemon, browser, checkDelivery } = await managedRoutine(t, true);
  try {
    await browser.changeRoutine(ws, routine.id, { action: "run_now", requestId: randomUUID(), expectedRevision: 1 });
    assert.equal((await browser.routineHistory(ws, routine.id))[0].outcome, "sent");
    await checkDelivery();
    assert.deepEqual(await browser.listRoutines(ws), [routine]);
  } finally { await daemon.close(); }
});

test("Off while delegated Run now is rechecking admission cancels the pending message", async t => {
  const { service, input, ws, owner, client } = await fixture(t);
  const row = await service.create(ws, owner, input);
  let checks = 0;
  const outcome = await service.change(ws, owner, row.id, { action: "run_now", requestId: randomUUID(), expectedRevision: 1 },
    undefined, { conversationId: input.conversationId, credentialId: "integration", displayName: "Monitor",
      async verify() {
        if (++checks === 2) await service.change(ws, owner, row.id, { action: "turn_off", expectedRevision: 1 });
      },
    });
  assert.deepEqual(outcome, { outcome: "canceled" });
  assert.deepEqual(await client.listMessages(input.conversationId), []);
});

test("delegated Run now sends once via the named integration without adopting the owner's schedule", async t => {
  const { ws, routine, daemon, browser, checkDelivery, client } = await managedRoutine(t, true);
  try {
    const { conversationId } = routine;
    const key = await browser.createAgentCredential(ws, { name: "Private label", externalAgentName: "Monitor",
      capabilities: ["routine.manage"], requestId: randomUUID(), scope: { mode: "locked", conversationId, includeThreads: false } });
    const requestId = randomUUID();
    const send = () => fetch(daemon.endpoint + "/api/agent/v1/routines/change", { method: "POST",
      headers: { authorization: "Bearer " + key.secret, "content-type": "application/json" },
      body: JSON.stringify({ conversationId, routineId: routine.id, change: { action: "run_now", requestId, expectedRevision: 1 } }) });
    const result = await send();
    assert.equal(result.status, 200);
    assert.equal((await result.json()).outcome, "sent");
    assert.equal((await send()).status, 409);
    await checkDelivery();
    assert.equal((await client.listMessages(conversationId))[0].body, "Routine via Monitor · Health log\n\nAsk for a check-in.");
    assert.deepEqual(await browser.listRoutines(ws), [routine]);
  } finally { await daemon.close(); }
});

test("startup delivers only the latest missed prompt to a restored fake agent without a browser", async t => {
  const f = await managedRoutine(t, false);
  await f.daemon.close();
  f.at(31);
  const restarted = await f.start();
  try {
    await f.checkDelivery();
    await restarted.waitForQuiesced();
    const { service } = await f.open();
    const runs = await service.history(f.ws, f.owner, f.routine.id);
    assert.deepEqual(runs.map(r => [r.dueAtMs, r.skippedCount, r.outcome]), [[first + 30 * minute, 2, "sent"]]);
    assert.equal((await service.list(f.ws, f.owner))[0].nextDueAtMs, first + 45 * minute);
  } finally { await restarted.close(); }
});

test("temporary metadata failure leaves a retryable occurrence and cleanup invalidates a concurrent create", async t => {
  const { service, ws, owner, input, client, at, db } = await fixture(t);
  const { id } = await service.create(ws, owner, input);
  const original = client.getConversationLifecycle.bind(client);
  client.getConversationLifecycle = async () => { throw new Error("transient"); };
  at(0);
  assert.equal(await service.tick(), 1);
  assert.equal((await service.list(ws, owner))[0].nextDueAtMs, first);
  client.getConversationLifecycle = original;
  assert.equal(await service.tick(), 0);
  assert.equal((await service.history(ws, owner, id)).length, 1);
  client.getConversationLifecycle = async conversationId => {
    const snapshot = await original(conversationId);
    service.invalidatePendingCreations();
    await db.purgeConversationData([conversationId]);
    return snapshot;
  };
  await assert.rejects(service.create(ws, owner, { ...input, requestId: randomUUID() }), { status: 409 });
  assert.deepEqual(await service.list(ws, owner), []);
});

test("busy, stopped and muted agents skip delivery, sleeping agents can receive an addressed prompt", async t => {
  const { ws, owner, service, input, at, delivery, client } = await fixture(t);
  const { id } = await service.create(ws, owner, input);
  for (const [index, state] of (["running", "stopped", "idle", "sleeping"] as const).entries()) {
    delivery.agentStatus = async () => ({ state, wakePolicy: state === "idle" ? "muted" : "mentions" });
    at(index * 15);
    assert.equal(await service.tick(), 0);
  }
  assert.deepEqual((await service.history(ws, owner, id)).map(r => r.outcome),
    ["sent", "agent_muted", "agent_unavailable", "agent_busy"]);
  assert.equal((await client.listMessages(input.conversationId)).length, 1);
});

test("a stop before commit blocks the prompt and an Off request wins even after the cursor advances", async t => {
  const { ws, owner, service, input, at, delivery, client, db } = await fixture(t);
  const { id } = await service.create(ws, owner, input);
  const before = await db.routines.get(ws, owner, id);
  let reads = 0;
  delivery.agentStatus = async () => ({ state: ++reads === 1 ? "idle" : "stopped", wakePolicy: "mentions" });
  at(0);
  await service.tick();
  assert.equal((await service.history(ws, owner, id))[0].outcome, "agent_unavailable");
  assert.deepEqual(await client.listMessages(input.conversationId), []);
  const off = await db.routines.update(before, { paused: true });
  assert.equal(off.paused, true);
  assert.equal(off.nextDueAtMs, first + 15 * minute);
});

test("a lost send receipt stays uncertain across restart, and turning off during admission cancels the next send", async t => {
  const f = await fixture(t);
  const { ws, owner, service, input, at, delivery, client } = f;
  const { id } = await service.create(ws, owner, input);
  const post = delivery.createMessage;
  delivery.createMessage = async (...args) => { await post(...args); throw new Error("receipt lost"); };
  at(0);
  await service.tick();
  await f.close(f.db);
  const restarted = (await f.open()).service;
  await restarted.tick();
  delivery.createMessage = post;
  let reads = 0;
  delivery.agentStatus = async () => {
    if (++reads === 2) await restarted.change(ws, owner, id, { action: "turn_off", expectedRevision: 1 });
    return { state: "idle", wakePolicy: "mentions" };
  };
  at(15);
  await restarted.tick();
  assert.deepEqual((await restarted.history(ws, owner, id)).map(r => r.outcome), ["canceled", "delivery_unknown"]);
  assert.equal((await client.listMessages(input.conversationId)).length, 1);
});

test("daily health log and twice-weekly workouts keep separate histories when due together for one agent", async t => {
  const { ws, owner, agent, client, service, input, at } = await fixture(t);
  const workouts = await client.createConversation({ workspaceId: ws, name: "Workouts", actorIdentityId: owner,
    participantIds: [owner, agent] });
  const health = await service.create(ws, owner, { ...input, name: "Health log", rrule: "FREQ=DAILY",
    instructions: "Ask for today's check-in if it is missing." });
  const workout = await service.create(ws, owner, { ...input, requestId: randomUUID(), conversationId: workouts.id,
    name: "Workouts", rrule: "FREQ=WEEKLY;BYDAY=TU,TH", instructions: "Show today's planned workout." });

  // Both start on Tuesday. Repeat each tick to exercise duplicate suppression per routine.
  const day = 24 * 60;
  for (const minutes of [0, day, 2 * day]) {
    at(minutes);
    assert.equal(await service.tick(), 0);
    assert.equal(await service.tick(), 0);
  }
  const history = async (id: string) => (await service.history(ws, owner, id)).map(run => [run.dueAtMs, run.outcome]);
  const tuesday = [first, "sent"];
  const wednesday = [first + day * minute, "sent"];
  const thursday = [first + 2 * day * minute, "sent"];
  assert.deepEqual(await history(health.id), [thursday, wednesday, tuesday]);
  assert.deepEqual(await history(workout.id), [thursday, tuesday]);
  const all = await service.history(ws, owner);
  assert.deepEqual(all.map(r => r.dueAtMs), [thursday[0], thursday[0], wednesday[0], tuesday[0], tuesday[0]]);
  assert.deepEqual(all.filter(r => r.routineId === workout.id), await service.history(ws, owner, workout.id));
  for (const [routine, count] of [[health, 3], [workout, 2]] as const) {
    const messages = await client.listMessages(routine.conversationId);
    assert.equal(messages.length, count);
    for (const message of messages) {
      assert.equal(message.participantId, owner);
      assert.deepEqual(message.to, [agent]);
      assert.equal(message.body, `Routine · ${routine.name}\n\n${routine.instructions}`);
    }
  }
});

test("calendar runs keep local time, coalesce missed weekdays and persist the cursor across restart", async t => {
  const f = await fixture(t);
  const { ws, owner, service, input } = f;
  const at = (iso: string) => f.at((Date.parse(iso) - first) / minute);
  const start = Date.parse("2026-03-06T14:00Z"); // Friday, before the spring DST transition.
  at("2026-03-06T13:59Z");
  const { id } = await service.create(ws, owner, { ...input, firstDueAtMs: start,
    rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", tzid: "America/New_York" });
  at("2026-03-10T13:01Z");
  const second = await f.open();
  await Promise.all([service.tick(), second.service.tick()]);
  await f.close(f.db);
  await f.close(second.db);
  const { service: restarted } = await f.open();
  at("2026-03-09T13:01Z");
  await restarted.tick();
  const [saved] = await restarted.list(ws, owner);
  assert.equal(saved.nextDueAtMs, Date.parse("2026-03-11T13:00Z"));
  assert.equal(saved.tzid, "America/New_York");
  assert.deepEqual((await restarted.history(ws, owner, id)).map(r => [r.dueAtMs, r.skippedCount]),
    [[Date.parse("2026-03-10T13:00Z"), 2]]);
  await restarted.change(ws, owner, id, { action: "turn_off", expectedRevision: 1 });
  at("2026-03-13T14:00Z");
  await restarted.change(ws, owner, id, { action: "turn_on", expectedRevision: 2 });
  assert.equal((await restarted.list(ws, owner))[0].nextDueAtMs, Date.parse("2026-03-16T13:00Z"));
  assert.equal((await f.client.listMessages(input.conversationId)).length, 1);
});

async function upgradeFrom(t: test.TestContext, version: 35 | 36 | 37 | 38, seed?: (legacy: DatabaseSync) => void) {
  const directory = await mkdtemp(join(tmpdir(), "crew-routine-migration-"));
  const migrations = defaultRelayMigrationsFolder();
  const previous = join(directory, "previous");
  await mkdir(join(previous, "meta"), { recursive: true });
  const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= version);
  for (const { tag } of journal.entries) await copyFile(join(migrations, tag + ".sql"), join(previous, tag + ".sql"));
  await writeFile(join(previous, "meta/_journal.json"), JSON.stringify(journal));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  let db = await DrizzleLibSqlRelayStorage.open({ url, migrationsFolder: previous });
  t.after(async () => { await db.close(); await rm(directory, { recursive: true, force: true }); });
  await db.putWorkspaceConfig({ workspaceId: "existing", rootUri: directory, createdAt: "now", updatedAt: "now" });
  const saved = await db.getWorkspaceConfig("existing");
  await db.close();
  if (seed) {
    const legacy = new DatabaseSync(join(directory, "relay.db"));
    try { seed(legacy); } finally { legacy.close(); }
  }
  db = await DrizzleLibSqlRelayStorage.open({ url });
  assert.deepEqual(await db.getWorkspaceConfig("existing"), saved);
  return db;
}

test("0039 leaves active 0038 schedules unbounded and preserves their cursor and delivery history", async t => {
  const db = await upgradeFrom(t, 38, legacy => {
    legacy.prepare(`INSERT INTO routines (id,workspace_id,owner_identity_id,request_id,conversation_id,agent_identity_id,
      name,kind,instructions,first_due_at_ms,revision,paused,next_due_at_ms,rrule,tzid)
      VALUES ('r','existing','owner','request','c','a','Daily','prompt','Check',?,4,0,?,'FREQ=DAILY','UTC')`)
      .run(first, first + 86_400_000);
    legacy.prepare(`INSERT INTO routine_runs VALUES (1,'r',4,?,?,0,'delivered','sent')`).run(first, first);
  });
  const [row] = await db.routines.list("existing", "owner");
  assert.equal(row.endsAtMs, null);
  assert.equal(row.delegation, null);
  assert.equal(row.revision, 4);
  assert.equal(row.nextDueAtMs, first + 86_400_000);
  assert.deepEqual((await db.routines.due(row.nextDueAtMs).next()).value, row);
  assert.equal((await db.routines.history(row))[0].outcome, "sent");
});

test("0038 switches scheduled dry runs off without losing the prompt or run history", async t => {
  const db = await upgradeFrom(t, 37, legacy => {
    legacy.prepare(`INSERT INTO routines (id,workspace_id,owner_identity_id,request_id,conversation_id,agent_identity_id,
      name,kind,instructions,first_due_at_ms,revision,paused,next_due_at_ms,rrule,tzid)
      VALUES ('r','existing','owner','request','c','a','Daily','prompt','Check',?,4,0,?,'FREQ=DAILY','UTC')`).run(first, first);
    legacy.prepare(`INSERT INTO routine_runs VALUES (1,'r',3,?,?,0,'dry_run')`).run(first, first);
  });
  const [row] = await db.routines.list("existing", "owner");
  assert.equal(row.paused, true);
  assert.equal(row.revision, 5);
  assert.equal(row.instructions, "Check");
  assert.deepEqual((await db.routines.history(row)).map(r => r.outcome), ["dry_run"]);
  for await (const _row of db.routines.due(first)) assert.fail("old preview was scheduled");
});

test("upgrade from 0035 preserves workspace configuration and starts with no routines", async t => {
  const db = await upgradeFrom(t, 35);
  assert.deepEqual(await db.routines.list("existing", "owner"), []);
});

test("0037 converts 0036 elapsed intervals without changing history, precision, paused state or configuration", async t => {
  const db = await upgradeFrom(t, 36, legacy => {
    legacy.prepare(`INSERT INTO routines VALUES ('r','existing','owner','request','c','a','Daily','prompt','Check',?,1440,4,1,?)`)
      .run(first + 123, first + 123 + 86_400_000);
    legacy.prepare(`INSERT INTO routine_runs VALUES (1,'r',3,?,?,0,'dry_run')`).run(first + 123, first + 500);
  });
  const [row] = await db.routines.list("existing", "owner");
  assert.equal(row.rrule, "FREQ=MINUTELY;INTERVAL=1440");
  assert.equal(row.tzid, "UTC");
  assert.equal(row.firstDueAtMs, first + 123);
  assert.equal(row.nextDueAtMs, first + 123 + 86_400_000);
  assert.equal(row.paused, true);
  assert.equal(row.revision, 4);
  assert.deepEqual((await db.routines.history(row)).map(r => [r.revision, r.dueAtMs]), [[3, first + 123]]);
});
