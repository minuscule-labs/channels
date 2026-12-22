// Actual image/Compose contract. Every resource is under a unique disposable project.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
const execute = promisify(execFile), root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const project = `crew-smoke-${randomUUID().slice(0, 12)}`;
const listener = createServer(); await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const origin = `http://localhost:${port}`, image = process.env.CREW_IMAGE ?? "minucrew-preview:local";
let state = "state", container, ownerCookie, memberCookie;
const principals = new Map();
const password = `Disposable-${randomUUID()}`, newPassword = `Recovered-${randomUUID()}`;
const environment = () => ({ ...process.env, CREW_PORT: String(port), CREW_IMAGE: image, CREW_AGENTS: '["builder=pi"]', CREW_STATE: state });
async function docker(args, { allowFailure = false, timeout = 180_000, includeStderr = false } = {}) {
  try { const result = await execute("docker", args, { cwd: root, env: environment(), timeout, maxBuffer: 8 * 1024 * 1024 }); return (result.stdout + (includeStderr ? result.stderr : "")).trim(); }
  catch (error) { if (allowFailure) return { failed: true, stdout: error.stdout ?? "", stderr: error.stderr ?? "" }; throw Object.assign(new Error(`Docker smoke command failed: ${args.slice(0, 3).join(" ")}`), { cause: error }); }
}
const compose = (args, options) => docker(["compose", "--project-name", project, ...args], options);
const step = text => console.log(JSON.stringify({ dockerSmoke: text }));
async function waitFor(check, label, timeout = 40_000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) { try { const value = await check(); if (value) return value; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 300)); }
  throw new Error(`${label} did not become ready${last ? `: ${last.message}` : ""}`);
}
async function ready() {
  container = await compose(["ps", "-q", "crew"]);
  await waitFor(async () => (await docker(["inspect", "--format", "{{.State.Health.Status}}", container])) === "healthy", "Container health");
}
async function request(path, { cookie, body, bytes, expected = 200, headers = {} } = {}) {
  const principal = principals.get(cookie);
  const response = await fetch(`${origin}${path}`, { method: body === undefined && bytes === undefined ? "GET" : "POST", signal: AbortSignal.timeout(10_000), headers: { ...(cookie ? { cookie } : {}), ...(principal ? { "x-minu-team-account": principal.accountId, "x-minu-team-service": principal.serviceId } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(body !== undefined || bytes !== undefined ? { origin } : {}), ...headers }, body: bytes ?? (body === undefined ? undefined : JSON.stringify(body)) });
  assert.equal(response.status, expected, `Unexpected status for ${path}`);
  const content = response.headers.get("content-type") ?? "";
  const value = content.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer());
  const nextCookie = response.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  if (value.session?.principal && nextCookie) principals.set(nextCookie, value.session.principal);
  return { value, cookie: nextCookie };
}
const post = (path, body, cookie, expected = 200) => request(path, { body, cookie, expected });
const operator = (...args) => docker(["exec", container, "node", "/opt/crew/app/docker/operator.mjs", ...args]);
const offline = (...args) => compose(["run", "--rm", "--no-deps", "crew", "operator", ...args]);
async function model() {
  await docker(["exec", "-d", "-e", "CREW_SMOKE_MODEL=1", container, "node", "/opt/crew/app/docker/test/model.mjs"]);
  await waitFor(async () => {
    const result = await docker(["exec", container, "node", "-e", "fetch('http://127.0.0.1:11439/v1/chat/completions',{method:'POST',body:'{}'}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"], { allowFailure: true }); return typeof result === "string";
  }, "Controlled local model");
}
async function action(conversation, identityId, action) {
  const requestId = randomUUID(), path = `/api/crew/conversations/${conversation}/agent-actions`;
  await post(path, { requestId, action, identityId }, ownerCookie, 202);
  const receipt = await waitFor(async () => { const result = (await request(`${path}/${requestId}`, { cookie: ownerCookie })).value.receipt; return result.state !== "pending" && result; }, `Agent ${action}`);
  assert.equal(receipt.state, "succeeded", `Agent ${action} must finish successfully`);
}
async function agentReply(conversation, identityId) {
  const token = `TOKEN-${randomUUID().replaceAll("-", "")}`;
  await request(`/api/crew/conversations/${conversation}/messages`, { body: { body: `Reply pong ${token}`, to: [identityId] }, cookie: memberCookie ?? ownerCookie, expected: 201, headers: { "idempotency-key": randomUUID() } });
  await waitFor(async () => (await request(`/api/crew/conversations/${conversation}/messages`, { cookie: ownerCookie })).value.messages.some(message => message.participantId === identityId && message.body.includes(token)), "Genuine installed Pi reply", 60_000);
  const proof = JSON.parse(await docker(["exec", container, "cat", "/var/lib/crew/logs/model-proof.json"])); assert.equal(proof.token, token); assert.equal(proof.model, "smoke-model");
}
try {
  step("missing-mount refusal");
  const bare = await docker(["run", "--rm", "--network", "none", image], { allowFailure: true }); assert.equal(bare.failed, true); assert.match(bare.stderr, /configuration\/storage validation failed/);
  await compose(["up", "--no-build", "-d"]); await ready();
  const inspect = JSON.parse(await docker(["inspect", container]))[0];
  const imageInspect = JSON.parse(await docker(["image", "inspect", image]))[0];
  assert.equal(inspect.Image, imageInspect.Id);
  assert.equal(inspect.Config.User, "10001:10001"); assert.equal(inspect.HostConfig.ReadonlyRootfs, true); assert.deepEqual(inspect.HostConfig.CapDrop, ["ALL"]); assert.equal(inspect.HostConfig.Privileged, false);
  assert.equal(inspect.HostConfig.PortBindings["47415/tcp"][0].HostIp, "127.0.0.1"); assert.equal(inspect.Mounts.find(mount => mount.Destination === "/var/lib/crew").Type, "volume");
  const versions = JSON.parse(await operator("info")); assert.equal(versions.codex, "0.167.0"); assert.equal(versions.pi, "0.84.3");
  assert.match(await docker(["exec", container, "codex", "--version"]), /0\.167\.0/); assert.match(await docker(["exec", container, "pi", "--version"]), /0\.84\.3/);
  await request("/api/crew/workspaces", { expected: 401 }); await request("/workspaces", { expected: 404 });
  const page = await request("/team/setup"); assert.match(page.value.toString(), /<html/i);
  const setup = await operator("setup"), proof = new URLSearchParams(new URL(setup).hash.slice(1)).get("setup"); assert.ok(proof);
  const owner = await post("/team/api/setup", { proof, accountName: "owner", password, displayName: "Preview owner", workspaceName: "Disposable crew" }); ownerCookie = owner.cookie;
  const workspace = owner.value.workspace.id, ownerId = owner.value.session.principal.identityId;
  const invitation = (await post(`/team/api/workspaces/${workspace}/invitations`, { requestId: randomUUID(), role: "member" }, ownerCookie)).value;
  const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("invite");
  const member = await post("/team/api/register", { token, accountName: "coworker", password, displayName: "Preview coworker" }); memberCookie = member.cookie;
  await post("/team/api/invitations/accept", { token }, memberCookie);
  const identities = (await request("/api/crew/identities", { cookie: ownerCookie })).value.identities;
  const agent = identities.find(identity => identity.type !== "human"); assert.ok(agent);
  const conversation = `conversation_${randomUUID().replaceAll("-", "")}`;
  await post(`/api/crew/workspaces/${workspace}/conversations`, { id: conversation, name: "Container proof", participantIds: [ownerId, member.value.session.principal.identityId, agent.id] }, ownerCookie, 201);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const attachment = (await request(`/api/crew/conversations/${conversation}/attachments?filename=tiny.png`, { cookie: memberCookie, bytes: png, expected: 201, headers: { "content-type": "image/png" } })).value.attachment;
  await request(`/api/crew/conversations/${conversation}/messages`, { body: { body: "Persisted image", to: [], attachmentIds: [attachment.id] }, cookie: memberCookie, expected: 201, headers: { "idempotency-key": randomUUID() } });
  const contentPath = `/api/crew/conversations/${conversation}/attachments/${attachment.id}/content`;
  assert.deepEqual((await request(contentPath, { cookie: ownerCookie })).value, png);
  await model(); await action(conversation, agent.id, "start"); await agentReply(conversation, agent.id); await action(conversation, agent.id, "stop");
  const firstBootLogs = await docker(["logs", container], { includeStderr: true }); assert.equal(firstBootLogs.includes(proof), false); assert.equal(firstBootLogs.includes("#setup="), false);
  step("two-account conversation, attachment and genuine Pi CLI against controlled model passed");
  const before = container; await compose(["up", "--no-build", "-d", "--force-recreate"]); await ready(); assert.notEqual(container, before);
  ownerCookie = (await post("/team/api/sign-in", { accountName: "owner", password })).cookie;
  memberCookie = (await post("/team/api/sign-in", { accountName: "coworker", password })).cookie;
  assert.deepEqual((await request(contentPath, { cookie: memberCookie })).value, png);
  assert.ok((await request(`/api/crew/conversations/${conversation}/messages`, { cookie: ownerCookie })).value.messages.some(message => message.participantId === agent.id));
  const consumed = await docker(["exec", container, "node", "/opt/crew/app/docker/operator.mjs", "setup"], { allowFailure: true }); assert.equal(consumed.failed, true);
  const ordinaryLogs = await docker(["logs", container], { includeStderr: true }); assert.equal(ordinaryLogs.includes(proof), false); assert.equal(ordinaryLogs.includes("#setup="), false);
  step("container replacement retained accounts, history, attachment and private setup output");
  // A live writer must refuse offline capture; it must not stop/restart the service.
  const liveBackup = await compose(["run", "--rm", "--no-deps", "crew", "operator", "backup", "--name", "live-refused"], { allowFailure: true }); assert.equal(liveBackup.failed, true);
  await compose(["stop", "crew"]);
  await offline("backup", "--name", "snapshot"); await offline("restore", "--name", "snapshot", "--target", "proof");
  state = "state-restored-proof";
  const resetText = await offline("recover-account", "--account", "owner"), resetLink = resetText.match(/http:\/\/\S+/)?.[0]; assert.ok(resetLink);
  await compose(["up", "--no-build", "-d", "--force-recreate"]); await ready();
  await request("/api/crew/workspaces", { cookie: ownerCookie, expected: 401 });
  await post("/team/api/sign-in", { accountName: "owner", password }, undefined, 401);
  await post("/team/api/account/reset", { token: new URLSearchParams(new URL(resetLink).hash.slice(1)).get("reset"), newPassword });
  ownerCookie = (await post("/team/api/sign-in", { accountName: "owner", password: newPassword })).cookie; memberCookie = undefined;
  assert.deepEqual((await request(contentPath, { cookie: ownerCookie })).value, png);
  const catalogPath = `/api/crew/workspaces/${workspace}/workspace-agents`;
  const catalog = (await request(catalogPath, { cookie: ownerCookie })).value.agents; assert.equal(catalog.length, 1); assert.equal(catalog[0].enabled, false);
  await post(`${catalogPath}/${catalog[0].configId}/availability`, { expectedRevision: catalog[0].revision, enabled: true }, ownerCookie);
  await model(); await action(conversation, agent.id, "start"); await agentReply(conversation, agent.id); await action(conversation, agent.id, "stop");
  step("stopped backup, new-state restore, invalidated access and explicit fresh agent start passed");
  console.log(JSON.stringify({ dockerSmoke: "passed", image, architecture: imageInspect.Architecture, provider: "installed Pi CLI with controlled loopback model; no external provider credential", defaultPreviewTouched: false }));
} catch (error) {
  mkdirSync(resolve(root, ".docker-evidence"), { recursive: true, mode: 0o700 });
  writeFileSync(resolve(root, ".docker-evidence/smoke-error.log"), `${error.stack}\n${error.cause?.stderr ?? ""}\n`, { mode: 0o600 });
  console.error("Docker smoke failed; inspect private .docker-evidence/smoke-error.log."); process.exitCode = 1;
} finally { await compose(["down", "--volumes", "--remove-orphans"], { allowFailure: true }); }
