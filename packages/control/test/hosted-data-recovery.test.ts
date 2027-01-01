import { device } from "./host-device-fixture.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer, type AddressInfo } from "node:net";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { acquireConversationsDataDirectoryLock } from "../src/local-paths.ts";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { ConversationService, createResourceId } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage, localLibSqlUrl } from "@minu/channels-storage-drizzle";
import { createHostedProductApp, hostedStartupFailure, type HostedProductOptions } from "../src/hosted.ts";
import { backupHostedData, restoreHostedData, verifyHostedBackup } from "../src/hosted-data-recovery.ts";
import { createLocalProductApp } from "../src/local.ts";
import { recoverHostedAccount } from "../src/hosted-account-recovery.ts";
import type { LocalManagedRuntimePort } from "../src/agent-host.ts";
import type { TeamSession } from "../src/team-access-contracts.ts";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=", "base64");
const cookie = (response: Response) => response.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
async function until(check: () => Promise<boolean>) { const deadline = Date.now() + 6000; while (!await check()) { assert.ok(Date.now() < deadline, "recovery condition timed out"); await new Promise(resolve => setTimeout(resolve, 10)); } }
const sql = (data: string, name: string, work: (db: DatabaseSync) => void) => { const db = new DatabaseSync(join(data, name)); try { work(db); } finally { db.close(); } };
async function fixture(t: TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "crew-data-recovery-"))), data = join(directory, "state"), root = join(directory, "source"), replacement = join(directory, "replacement"), web = join(directory, "web");
  await mkdir(root); await mkdir(replacement); await mkdir(web); await writeFile(join(web, "team.html"), "Team fixture");
  const listener = createServer(); await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port; await new Promise<void>(resolve => listener.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`, calls: string[] = [], sessions = new Map<string, string>();
  const runtime: LocalManagedRuntimePort = {
    async start() { throw new Error("legacy start unexpected"); },
    async startManaged(_config, ownerId) { const id = randomUUID(); calls.push("start:" + ownerId); sessions.set(id, ownerId); return { id, ownerId }; },
    async status() { calls.push("status"); return "idle"; }, async messages() { calls.push("messages"); return []; }, async send() { throw new Error("legacy send unexpected"); },
    async getManagedSession(id, ownerId) { calls.push("get:" + id); return sessions.get(id) === ownerId ? { id, ownerId, state: "active" } : undefined; },
    async connectManaged(id, ownerId) { calls.push("connect:" + id); return { id, ownerId }; },
    async resume(id, ownerId) { calls.push("resume:" + id); return { id, ownerId }; }, async suspend(id) { calls.push("suspend:" + id); }, async forceStopManaged(id) { calls.push("destroy:" + id); }, async interrupt() {}, async turn() { return undefined; },
    async startTurn(_session, id, input) { calls.push("turn:" + input); const now = new Date().toISOString(); return { id, input, status: "completed", response: { role: "assistant", content: "New recovery result" }, createdAt: now, updatedAt: now }; },
  };
  const options: HostedProductOptions = { dataDirectory: data, workspaceRoot: root, webDirectory: web, origin, port, agents: [{ key: "builder", label: "Builder", adapter: "fake" }], runtimes: { fake: runtime } };
  const apps: Array<Awaited<ReturnType<typeof createHostedProductApp>>> = [];
  const open = async (overrides: Partial<HostedProductOptions> = {}) => { const app = await createHostedProductApp({ ...options, ...overrides }); apps.push(app); return app; };
  t.after(async () => { for (const app of apps) await app.close(); await rm(directory, { recursive: true, force: true }); });
  const call = (path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(origin + path, { method: body === undefined ? "GET" : "POST", headers: { origin, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const app = await open(), proof = new URLSearchParams(new URL(app.setupUrl!).hash.slice(1)).get("setup");
  const response = await call("/team/api/setup", { proof, accountName: "owner", password: "original owner password", displayName: "Owner", workspaceName: "Recovery team" }); assert.equal(response.status, 200);
  const owner = (await response.json()).session as TeamSession, headers = { cookie: cookie(response), "x-minu-team-account": owner.principal.accountId, "x-minu-team-service": owner.principal.serviceId };
  const profile = JSON.parse(await readFile(join(data, "hosted-profile.json"), "utf8")), agent = profile.slots[0].identityId, conversation = createResourceId("conversation"), path = `/api/crew/conversations/${conversation}`;
  assert.equal((await call(`/api/crew/workspaces/${profile.workspaceId}/conversations`, { id: conversation, name: "Preserved work", participantIds: [owner.principal.identityId, agent] }, headers)).status, 201);
  const upload = await fetch(origin + path + "/attachments?filename=proof.png", { method: "POST", headers: { ...headers, origin, "content-type": "image/png" }, body: png }); assert.equal(upload.status, 201);
  const attachment = (await upload.json()).attachment;
  assert.equal((await call(path + "/messages", { body: "Saved history", to: [], attachmentIds: [attachment.id] }, { ...headers, "idempotency-key": randomUUID() })).status, 201);
  return { directory, data, root, replacement, app, open, call, owner, headers, profile, agent, conversation, path, attachment, calls };
}

test("mistaken hosted and local startup leave the backup root and payload verifiable", async t => {
  const f = await fixture(t), backup = join(f.directory, "backup");
  await f.app.close();
  await backupHostedData(f.data, backup);
  const original = await verifyHostedBackup(backup);
  const local = async (dataDirectory: string) => {
    const app = await createLocalProductApp({
      dataDirectory, runtimeAdapter: "fake", runtime: { async status() { return "offline"; } }, conversationsPort: 0, controlPort: 0,
    });
    await app.close();
  };
  for (const dataDirectory of [backup, join(backup, "data")]) {
    await assert.rejects(f.open({ dataDirectory }), error => hostedStartupFailure(error).code === "wrong-data-directory");
    assert.deepEqual(await verifyHostedBackup(backup), original);
    await assert.rejects(local(dataDirectory), /backup/i);
    assert.deepEqual(await verifyHostedBackup(backup), original);
  }
  const cli = fileURLToPath(new URL("../src/local-cli.js", import.meta.url));
  const service = spawnSync(process.execPath, [cli, "--service-mode", "--data-dir", backup], { encoding: "utf8", timeout: 10_000 });
  assert.equal(service.status, 0); // No supervisor restart loop.
  assert.match(service.stderr, /backup directory/i);
  assert.deepEqual(await verifyHostedBackup(backup), original);
  await assert.rejects(local(f.data), /hosted/i);
  await restoreHostedData(backup, join(f.directory, "restore"), f.replacement);
});

test("offline backup and new-directory restore preserve history while revoking authority and require explicit fresh execution", { timeout: 30_000 }, async t => {
  const f = await fixture(t), bundle = join(f.directory, "bundle"), restored = join(f.directory, "restored");
  await assert.rejects(backupHostedData(f.data, bundle), /already using data directory/);
  const action = async (headers: Record<string, string>, kind: "start" | "stop", path = f.path, identityId = f.agent) => {
    const requestId = randomUUID(), accepted = await f.call(path + "/agent-actions", { requestId, identityId, action: kind }, headers); assert.equal(accepted.status, 202);
    let result: any; await until(async () => { result = await (await f.call(path + `/agent-actions/${requestId}`, undefined, headers)).json(); return result.receipt.state !== "pending"; }); return result.receipt;
  };
  assert.equal((await action(f.headers, "start")).state, "succeeded");
  const saved = await f.call("/team/api/account/recovery-code", { currentPassword: "original owner password" }, f.headers);
  assert.equal(saved.status, 200);
  const { recoveryCode } = await saved.json();
  assert.ok(recoveryCode);
  await f.app.registerAgent({ key: "laptop", label: "Device", adapter: "codex", connectedOnly: true });
  const remote = JSON.parse(await readFile(join(f.data, "hosted-profile.json"), "utf8")).slots[1];
  const remoteConversation = createResourceId("conversation"), remotePath = "/api/crew/conversations/" + remoteConversation;
  const created = await f.call("/api/crew/workspaces/" + f.profile.workspaceId + "/conversations", {
    id: remoteConversation, name: "Device queue", participantIds: [f.owner.principal.identityId, remote.identityId],
  }, f.headers);
  assert.equal(created.status, 201);
  const laptop = device(), management = async (command: unknown) => {
    const response = await f.call("/api/crew/execution-hosts", command, f.headers);
    assert.equal(response.status, 200);
    return response.json();
  };
  const { enrollment } = await management({ action: "begin", label: "Test laptop", publicKey: laptop.publicKey });
  await management(laptop.complete(enrollment));
  const serverSlot = await f.call("/api/crew/execution-hosts", { action: "request-assignment", hostId: enrollment.hostId,
    workspaceId: f.profile.workspaceId, configId: f.profile.slots[0].configId, policyDigest: "b".repeat(64) }, f.headers);
  assert.equal(serverSlot.status, 403, "a server agent cannot be assigned to a personal device");
  const { assignment } = await management({ action: "request-assignment", hostId: enrollment.hostId,
    workspaceId: f.profile.workspaceId, configId: remote.configId, policyDigest: "b".repeat(64) });
  await management({ action: "approve-assignment", workspaceId: f.profile.workspaceId, assignmentId: assignment.assignmentId });
  const { state, ...target } = assignment;
  assert.equal(state, "pending");
  const issued = await f.app.exchangeHostCredential(laptop.exchange({
    ...target, serviceId: enrollment.serviceId, generation: 0, issuedAt: Date.now(),
  }));
  await issued.check(issued.scope);
  assert.equal((await action(f.headers, "start", remotePath, remote.identityId)).state, "succeeded");
  const queued = await f.call(remotePath + "/messages", { body: "OLD_DEVICE_QUEUE", to: [remote.identityId] },
    { ...f.headers, "idempotency-key": randomUUID() });
  assert.equal(queued.status, 201);
  const queuedId = (await queued.json()).message.id;
  assert.ok(await issued.run(issued.scope, routes => routes.route(assignment.assignmentId, remoteConversation)));
  const inviteResponse = await f.call(`/team/api/workspaces/${f.profile.workspaceId}/invitations`, { requestId: randomUUID(), role: "member" }, f.headers), invite = (await inviteResponse.json()).invitationUrl;
  await f.app.close();
  const oldReset = await recoverHostedAccount(f.data, "owner");
  const store = await DrizzleLibSqlConversationStorage.open({ url: localLibSqlUrl(join(f.data, "channels.db")) });
  let backlog: { id: string; sequence: number }, oldTask: string, oldTaskInput: string;
  try {
    const service = new ConversationService(store);
    oldTaskInput = (await service.listMessages(f.conversation))[0]!.id;
    oldTask = (await service.createFocusedTask(f.conversation, { actorIdentityId: f.owner.principal.identityId, agentIdentityId: f.agent, rootMessageId: oldTaskInput, requestId: randomUUID(), title: "Interrupted child task" })).id;
    backlog = await service.createMessage(f.conversation, { participantId: f.owner.principal.identityId, body: "OLD_BACKLOG_MUST_NOT_REPLAY", to: [f.agent] }, randomUUID());
  } finally { await store.close(); }
  let oldOwner = "", oldBinding = "", oldSession = "";
  sql(f.data, "relay.db", db => {
    const binding = db.prepare("SELECT * FROM conversation_agent_bindings").get() as any; oldOwner = binding.runtime_owner_id; oldBinding = binding.id; oldSession = binding.runtime_session_id;
    db.exec("UPDATE conversation_agent_session_history SET cleanup_action='destroy',cleanup_status='pending';");
    db.prepare("INSERT INTO pending_message_batches VALUES(?,?,?,?)").run(f.conversation, f.agent, "conversation", JSON.stringify({ sentinel: "old-batch" }));
    db.prepare("INSERT INTO agent_credentials VALUES(?,?,?,?,?,?)").run("test-credential", f.profile.workspaceId, f.agent, "test-request", 1, JSON.stringify({ revision: 1, secretHash: "old-secret-hash", secretGeneration: 1 }));
    db.prepare("INSERT INTO authored_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("doc", f.profile.workspaceId, f.conversation, "skill", "Saved skill", "", "KEEP_AUTHORED_CONTENT", 1, 1, "published", f.owner.principal.identityId, f.owner.principal.identityId, "2026-01-01", "2026-01-01");
    db.prepare("INSERT INTO authored_skill_invocations(id,workspace_id,conversation_id,channel_id,actor_identity_id,request_id,request_hash,document_id,source,revision,content_hash,name,arguments,targets,accepted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("invocation", f.profile.workspaceId, f.conversation, f.conversation, f.owner.principal.identityId, "skill-request", "a".repeat(64), "doc", "workspace", 1, "a".repeat(64), "Saved skill", "", JSON.stringify([{ bindingId: oldBinding, bindingGeneration: 1 }]), "2026-01-01");
    db.prepare("INSERT INTO authored_invocation_message_links VALUES(?,?)").run("invocation", backlog.id);
  });
  sql(f.data, "channels.db", db => {
    db.prepare("INSERT INTO steering_intents VALUES(?,?,?,?,?)").run(f.conversation, f.owner.principal.identityId, "steer-request", backlog.id, JSON.stringify({ phase: "dispatching", targetToken: "old-live-token", body: "KEEP_STEERING_AUDIT" }));
  });
  const originalKey = await readFile(join(f.data, "hosted-auth.key"));
  await backupHostedData(f.data, bundle);
  const manifest = JSON.parse(await readFile(join(bundle, "manifest.json"), "utf8")); assert.equal(manifest.serviceId, f.owner.principal.serviceId); assert.match(manifest.product.runtimeCommit, /^[a-f0-9]{40}$/);
  await restoreHostedData(bundle, restored, f.replacement);
  assert.deepEqual(await readFile(join(f.data, "hosted-auth.key")), originalKey);
  assert.notDeepEqual(await readFile(join(restored, "hosted-auth.key")), originalKey);
  const reset = await recoverHostedAccount(restored, "owner"), proof = new URLSearchParams(new URL(reset.resetUrl).hash.slice(1)).get("reset");
  sql(restored, "relay.db", db => {
    for (const table of ["execution_host_routes", "execution_host_assignments", "execution_hosts", "conversation_agent_bindings", "shared_execution_sessions", "pending_message_batches", "local_runtime_owners"]) assert.equal((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as any).n, 0, table);
    const history = db.prepare("SELECT * FROM conversation_agent_session_history").get() as any; assert.equal(history.state, "retired"); assert.equal(history.conversation_sequence_at_retirement, backlog.sequence); assert.equal(history.cleanup_action, "none"); assert.equal(history.cleanup_status, "not_required");
    const credential = JSON.parse((db.prepare("SELECT definition FROM agent_credentials").get() as any).definition); assert.ok(credential.revokedAt); assert.notEqual(credential.secretHash, "old-secret-hash");
    assert.equal((db.prepare("SELECT content FROM authored_documents").get() as any).content, "KEEP_AUTHORED_CONTENT");
    assert.equal((db.prepare("SELECT message_id FROM authored_invocation_message_links").get() as any).message_id, backlog.id);
    assert.ok((db.prepare("SELECT last_processed_sequence AS n FROM agent_host_cursors WHERE participant_id=?").get(f.agent) as any).n >= backlog.sequence);
  });
  sql(restored, "channels.db", db => {
    assert.equal((db.prepare("SELECT delivery_state FROM messages WHERE id=?").get(queuedId) as any).delivery_state, "canceled");
    const task = JSON.parse((db.prepare("SELECT focused_task_json FROM conversations WHERE id=?").get(oldTask) as any).focused_task_json); assert.equal(task.state, "blocked"); assert.equal(task.inputMessageId, oldTaskInput); assert.equal(task.resultMessageId, undefined);
    assert.equal((db.prepare("SELECT delivery_state FROM messages WHERE id=?").get(backlog.id) as any).delivery_state, "canceled");
    const intent = JSON.parse((db.prepare("SELECT record_json FROM steering_intents").get() as any).record_json); assert.equal(intent.phase, "uncertain"); assert.notEqual(intent.targetToken, "old-live-token"); assert.equal(intent.body, "KEEP_STEERING_AUDIT");
    assert.ok((db.prepare("SELECT last_processed_sequence AS n FROM agent_cursors WHERE participant_id=?").get(f.agent) as any).n >= backlog.sequence);
  });
  f.calls.length = 0;
  const restoredApp = await f.open({ dataDirectory: restored, workspaceRoot: f.replacement });
  assert.equal(f.calls.length, 0, "restored startup performs no native work");
  await assert.rejects(restoredApp.exchangeHostCredential(laptop.exchange({
    ...issued.scope, generation: issued.generation, credential: issued.credential, issuedAt: Date.now(),
  })), /unavailable/);
  assert.equal((await f.call(f.path + "/messages", undefined, f.headers)).status, 401, "old cookie revoked");
  assert.equal((await f.call("/team/api/sign-in", { accountName: "owner", password: "original owner password" })).status, 401, "old password revoked");
  assert.equal((await f.call("/team/api/account/recover", { login: "owner", recoveryCode, newPassword: "old recovery attempted password" })).status, 400);
  assert.equal((await f.call("/team/api/account/reset", { token: proof, newPassword: "restored owner password" })).status, 200);
  const signed = await f.call("/team/api/sign-in", { accountName: "owner", password: "restored owner password" }); assert.equal(signed.status, 200);
  const owner = (await signed.json()).session as TeamSession; assert.deepEqual(owner.principal, f.owner.principal);
  const headers = { ...f.headers, cookie: cookie(signed) }, history = await (await f.call(f.path + "/messages", undefined, headers)).json(); assert.ok(history.messages.some((message: { body: string }) => message.body === "Saved history"));
  assert.deepEqual(Buffer.from(await (await f.call(f.path + `/attachments/${f.attachment.id}/content`, undefined, headers)).arrayBuffer()), png);
  const catalogPath = `/api/crew/workspaces/${f.profile.workspaceId}/workspace-agents`, catalog = await (await f.call(catalogPath, undefined, headers)).json(); assert.equal(catalog.agents[0].state, "disabled");
  const deviceAgent = catalog.agents.find((entry: { configId: string }) => entry.configId === remote.configId);
  assert.equal(deviceAgent.state, "disabled");
  assert.equal(deviceAgent.device, "unavailable");
  assert.equal(f.calls.length, 0);
  assert.equal((await f.call("/team/api/account/reset", { token: new URLSearchParams(new URL(oldReset.resetUrl).hash.slice(1)).get("reset"), newPassword: "old proof attempted password" })).status, 400);
  assert.notEqual((await f.call("/team/api/invitations/preview", { token: new URLSearchParams(new URL(invite).hash.slice(1)).get("invite") })).status, 200);
  const enabled = await f.call(`${catalogPath}/${catalog.agents[0].configId}/availability`, { expectedRevision: catalog.agents[0].revision, enabled: true }, headers); assert.equal(enabled.status, 200);
  assert.equal((await action(headers, "start")).state, "succeeded");
  assert.equal(f.calls.filter(value => value.startsWith("start:")).length, 1, "old child task does not start");
  assert.ok(f.calls.some(value => value.startsWith("start:") && value !== "start:" + oldOwner), "fresh runtime owner");
  assert.ok(!f.calls.some(value => value.includes(oldSession) || (value.startsWith("turn:") && value.includes("OLD_BACKLOG"))), "no old native session or queued work is replayed");
  const sent = await f.call(f.path + "/messages", { body: "NEW_EXPLICIT_WORK", to: [f.agent] }, { ...headers, "idempotency-key": randomUUID() }); assert.equal(sent.status, 201, await sent.text());
  await until(async () => f.calls.some(value => value.startsWith("turn:") && value.includes("NEW_EXPLICIT_WORK")));
  assert.ok(!f.calls.some(value => value.startsWith("turn:") && value.includes("OLD_BACKLOG")));
});

test("backup accepts deletion tombstones and upload leftovers, but refuses overlap, existing destinations, corruption and unsupported schemas", { timeout: 30_000 }, async t => {
  const f = await fixture(t); await f.app.close();
  // Core removes bytes before deleting a tombstone. Temporary/orphan uploads can survive a crash.
  sql(f.data, "channels.db", db => db.prepare("UPDATE conversation_attachments SET status='deleting'").run());
  await rm(join(f.data, "attachments", f.attachment.id));
  await writeFile(join(f.data, "attachments", ".attachment_" + "a".repeat(32) + ".deadbeef.tmp"), "ignored", { mode: 0o600 });
  await writeFile(join(f.data, "attachments", "attachment_" + "b".repeat(32)), "orphan", { mode: 0o600 });
  await assert.rejects(backupHostedData(f.data, join(f.data, "nested")), /overlap/);
  const existing = join(f.directory, "existing"); await mkdir(existing); await assert.rejects(backupHostedData(f.data, existing), /EEXIST/);
  const bundle = join(f.directory, "bundle"), fs = createRequire(import.meta.url)("node:fs/promises") as typeof import("node:fs/promises"), originalMkdir = fs.mkdir;
  let entered!: () => void, release!: () => void;
  const payloadCreated = new Promise<void>(resolve => { entered = resolve; }), proceed = new Promise<void>(resolve => { release = resolve; }); t.after(release);
  const held = t.mock.method(fs, "mkdir", async (...args: Parameters<typeof originalMkdir>) => {
    const result = await originalMkdir(...args); if (String(args[0]) === join(bundle, "data")) { entered(); await proceed; } return result;
  }); syncBuiltinESMExports();
  const capture = backupHostedData(f.data, bundle);
  try {
    await payloadCreated;
    for (const dataDirectory of [bundle, join(bundle, "data")]) {
      await assert.rejects(f.open({ dataDirectory }), /Backup capture is incomplete/);
    }
  }
  finally { release(); }
  try { await capture; } finally { held.mock.restore(); syncBuiltinESMExports(); }
  await assert.rejects(f.open({ dataDirectory: join(bundle, "data") }), /backup payload cannot run/); assert.equal(f.calls.length, 0);
  await assert.rejects(restoreHostedData(bundle, join(bundle, "nested"), f.replacement), /overlap/);
  await assert.rejects(restoreHostedData(bundle, existing, f.replacement), /EEXIST/);
  await assert.rejects(restoreHostedData(bundle, join(f.directory, "wrong-service"), f.replacement, { expectedServiceId: "another-service" }), /another service/);
  const manifestPath = join(bundle, "manifest.json"), original = await readFile(manifestPath), manifest = JSON.parse(original.toString());
  manifest.schemas.public.signature = "unknown"; await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(restoreHostedData(bundle, join(f.directory, "wrong-schema"), f.replacement), /Unsupported/);
  await writeFile(manifestPath, original);
  const key = join(bundle, "data", "hosted-auth.key"), before = await readFile(key); await writeFile(key, Buffer.alloc(32));
  await assert.rejects(restoreHostedData(bundle, join(f.directory, "corrupt"), f.replacement), /digest mismatch/); await writeFile(key, before);
  await rm(key); await symlink(join(f.data, "hosted-auth.key"), key);
  await assert.rejects(restoreHostedData(bundle, join(f.directory, "redirected"), f.replacement), /private state owned/);
  await rm(key); await writeFile(key, before, { mode: 0o600 });
  const profilePath = join(bundle, "data", "hosted-profile.json"), profileBytes = await readFile(profilePath), foreign = JSON.parse(profileBytes.toString()); foreign.serviceId = "foreign-service";
  await writeFile(profilePath, JSON.stringify(foreign));
  const { createHash } = await import("node:crypto"), mappedManifest = JSON.parse(original.toString()), changed = await readFile(profilePath), profileFile = mappedManifest.files.find((value: { path: string }) => value.path === "hosted-profile.json");
  profileFile.size = changed.length; profileFile.sha256 = createHash("sha256").update(changed).digest("hex"); await writeFile(manifestPath, JSON.stringify(mappedManifest));
  await assert.rejects(restoreHostedData(bundle, join(f.directory, "foreign-profile"), f.replacement), /mapping mismatch/);
  await writeFile(profilePath, profileBytes); await writeFile(manifestPath, original);
  await restoreHostedData(bundle, join(f.directory, "restored"), f.replacement);
  // The exact schema (including triggers) is checked, not just migration claims.
  sql(join(bundle, "data"), "channels.db", db => db.exec("CREATE TABLE unsupported_extra(value TEXT)"));
  const bytes = await readFile(join(bundle, "data", "channels.db")), file = manifest.files.find((value: { path: string }) => value.path === "channels.db");
  manifest.schemas = JSON.parse(original.toString()).schemas; file.size = bytes.length; file.sha256 = createHash("sha256").update(bytes).digest("hex");
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(restoreHostedData(bundle, join(f.directory, "unsupported"), f.replacement), /Unsupported database schema/);
});


test("restore holds its destination lock, rejects copy drift and leaves failed publication fenced before native startup", { timeout: 30_000 }, async t => {
  const f = await fixture(t); await f.app.close(); const backup = join(f.directory, "bundle"); await backupHostedData(f.data, backup);
  const fs = createRequire(import.meta.url)("node:fs/promises") as typeof import("node:fs/promises"), originalOpen = fs.open, originalLink = fs.link;
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const drift = join(f.directory, "drift"), sourceKey = join(backup, "data", "hosted-auth.key"), key = await readFile(sourceKey);
  const modified = t.mock.method(fs, "open", async (...args: Parameters<typeof originalOpen>) => {
    const handle = await originalOpen(...args);
    if (String(args[0]) === join(drift, "hosted-auth.key") && args[1] === "wx") await writeFile(sourceKey, Buffer.alloc(32));
    return handle;
  }); syncBuiltinESMExports();
  try { await assert.rejects(restoreHostedData(backup, drift, f.replacement), /changed during restore copy/); }
  finally { modified.mock.restore(); syncBuiltinESMExports(); await writeFile(sourceKey, key); }
  await assert.rejects(f.open({ dataDirectory: drift, workspaceRoot: f.replacement }), /restore is incomplete/);
  const failed = join(f.directory, "failed"); let entered!: () => void, release!: () => void;
  const copying = new Promise<void>(resolve => { entered = resolve; }), resume = new Promise<void>(resolve => { release = resolve; }); t.after(release);
  const held = t.mock.method(fs, "open", async (...args: Parameters<typeof originalOpen>) => {
    const handle = await originalOpen(...args);
    if (String(args[0]) === join(failed, "hosted-auth.key") && args[1] === "wx") { entered(); await resume; }
    return handle;
  });
  const publication = t.mock.method(fs, "link", async (...args: Parameters<typeof originalLink>) => {
    if (String(args[1]) === join(failed, "restore-complete.json")) throw new Error("injected publication failure");
    return originalLink(...args);
  }); syncBuiltinESMExports();
  const pending = restoreHostedData(backup, failed, f.replacement); const rejection = assert.rejects(pending, /injected publication failure/);
  try {
    await copying; await assert.rejects(acquireConversationsDataDirectoryLock(failed), /already using data directory/);
    await assert.rejects(f.open({ dataDirectory: failed, workspaceRoot: f.replacement }), /restore is incomplete/);
  } finally { release(); }
  await rejection; held.mock.restore(); publication.mock.restore(); syncBuiltinESMExports();
  await assert.rejects(f.open({ dataDirectory: failed, workspaceRoot: f.replacement }), /restore is incomplete/);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await readFile(sourceKey), key);
  // A startup that already passed the early guard must recheck under its lifetime lock.
  const complete = join(f.directory, "complete"); await restoreHostedData(backup, complete, f.replacement);
  const originalRealpath = fs.realpath; let inserted = false;
  const stale = t.mock.method(fs, "realpath", async (...args: Parameters<typeof originalRealpath>) => {
    if (!inserted && String(args[0]) === f.replacement) { inserted = true; await writeFile(join(complete, "restore-incomplete.json"), "{}", { mode: 0o600 }); }
    return originalRealpath(...args);
  }); syncBuiltinESMExports();
  try { await assert.rejects(f.open({ dataDirectory: complete, workspaceRoot: f.replacement }), /restore is incomplete/); }
  finally { stale.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(f.calls.length, 0);
});

test("restore preserves disabled people and slots without resurrecting access or default-enabled grants", { timeout: 30_000 }, async t => {
  const f = await fixture(t);
  const invitation = await (await f.call(`/team/api/workspaces/${f.profile.workspaceId}/invitations`, { requestId: randomUUID(), role: "member" }, f.headers)).json();
  const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("invite");
  const registered = await f.call("/team/api/register", { token, accountName: "disabled_member", password: "disabled member password", displayName: "Disabled member" }); assert.equal(registered.status, 200);
  const member = (await registered.json()).session as TeamSession, headers = { cookie: cookie(registered), "x-minu-team-account": member.principal.accountId, "x-minu-team-service": member.principal.serviceId };
  assert.equal((await f.call("/team/api/invitations/accept", { token }, headers)).status, 200); await f.app.close();
  sql(f.data, "relay.db", db => { db.prepare("UPDATE account_principals SET status='disabled' WHERE account_id=?").run(member.principal.accountId); db.exec("UPDATE workspace_agent_configs SET status='disabled'"); });
  sql(f.data, "channels.db", db => { db.prepare("UPDATE identities SET status='disabled' WHERE id=?").run(member.principal.identityId); db.prepare("UPDATE workspace_members SET status='disabled' WHERE identity_id IN (?,?)").run(member.principal.identityId, f.agent); });
  const bundle = join(f.directory, "bundle"), restored = join(f.directory, "restored"); await backupHostedData(f.data, bundle); await restoreHostedData(bundle, restored, f.replacement);
  await assert.rejects(recoverHostedAccount(restored, "disabled_member"));
  sql(restored, "relay.db", db => { assert.equal((db.prepare("SELECT status FROM account_principals WHERE account_id=?").get(member.principal.accountId) as any).status, "disabled"); assert.equal((db.prepare("SELECT status FROM workspace_agent_configs").get() as any).status, "disabled"); assert.equal(JSON.parse((db.prepare("SELECT definition FROM shared_execution_grants").get() as any).definition).state, "revoked"); });
  sql(restored, "channels.db", db => { assert.equal((db.prepare("SELECT status FROM identities WHERE id=?").get(member.principal.identityId) as any).status, "disabled"); assert.equal((db.prepare("SELECT status FROM workspace_members WHERE identity_id=?").get(f.agent) as any).status, "disabled"); });
  f.calls.length = 0; await f.open({ dataDirectory: restored, workspaceRoot: f.replacement }); assert.equal(f.calls.length, 0);
});
