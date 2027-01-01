import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { device } from "./host-device-fixture.ts";
import { HostEnrollment } from "../src/host-enrollment.ts";
import type { AssignmentSummary, EnrollmentChallenge, ExecutionScope } from "../src/host-enrollment-contracts.ts";
import { digest } from "../src/host-proof.ts";
import { deferred, hostedFixture } from "./hosted-http-fixture.ts";

const path = "/api/crew/execution-hosts";
const policyDigest = digest("approved local source and tool policy");
async function fixture(t: TestContext) {
  const f = await hostedFixture(t, {}, true);
  const enrollment = new HostEnrollment(f.auth), key = device();
  const workspaceId = f.owner.value.workspace.id, serviceId = f.owner.value.session.principal.serviceId;
  const agent = await f.service.createIdentity({ type: "agent", displayName: "Builder" });
  await f.service.addWorkspaceMember(workspaceId, { identityId: agent.id, mentionHandle: "builder" });
  const now = new Date().toISOString(), configId = "builder-config";
  const config = { id: configId, workspaceId, agentIdentityId: agent.id, runtimeAdapter: "codex",
    status: "active" as const, createdAt: now, updatedAt: now };
  await f.privateStore.putWorkspaceConfig({ workspaceId, rootUri: f.directory, createdAt: now, updatedAt: now });
  await f.privateStore.putAgentConfig(config);
  const manage = (body?: unknown) => f.call(path, body, f.coworkerHeaders);
  async function begin(machine = key) {
    const response = await manage({ action: "begin", label: "Work laptop", publicKey: machine.publicKey });
    assert.equal(response.status, 200);
    return (await response.json()).enrollment as EnrollmentChallenge;
  }
  async function enroll(machine = key) {
    const proof = await begin(machine);
    assert.equal((await manage(machine.complete(proof))).status, 200);
    return proof.hostId;
  }
  const request = (hostId: string) => ({ action: "request-assignment", hostId, workspaceId, configId, policyDigest });
  async function propose(hostId: string) {
    const response = await manage(request(hostId));
    assert.equal(response.status, 200);
    const { assignmentId } = (await response.json()).assignment as AssignmentSummary;
    return { hostId, assignmentId, workspaceId, configId, serviceId, agentIdentityId: agent.id,
      runtimeAdapter: config.runtimeAdapter, policyDigest };
  }
  const approval = (scope: ExecutionScope) => ({ action: "approve-assignment", workspaceId, assignmentId: scope.assignmentId });
  const revoke = (scope: ExecutionScope) => ({ ...approval(scope), action: "revoke-assignment" });
  async function approve(hostId: string) {
    const scope = await propose(hostId);
    assert.equal((await f.call(path, approval(scope))).status, 200);
    return scope;
  }
  const claim = (scope: ExecutionScope, generation = 0, credential?: string) =>
    key.exchange({ ...scope, generation, credential, issuedAt: f.auth.now() });
  return { ...f, enrollment, config, key, begin, enroll, request, propose, approve, approval, revoke,
    workspaceId, manage, claim, workspacePath: "/api/crew/workspaces/" + workspaceId + "/execution-hosts" };
}

test("device proof is owner-bound, key-bound, expiring and consumed once under competing requests", async t => {
  const f = await fixture(t);
  assert.equal((await f.call(path, undefined, {})).status, 401);
  assert.equal((await f.manage({ action: "begin", publicKey: f.key.publicKey, label: "x", ownerId: f.ownerId })).status, 400);
  const old = await f.begin();
  f.advance(5 * 60_000);
  assert.equal((await f.manage(f.key.complete(old))).status, 403);
  const proof = await f.begin(), complete = f.key.complete(proof);
  assert.equal((await f.call(path, complete)).status, 403);
  assert.equal((await f.manage(device().complete(proof))).status, 403);
  assert.equal((await f.manage(f.key.complete({ ...proof, serviceId: "other" }))).status, 403);
  assert.equal((await f.manage(f.request(proof.hostId))).status, 403);
  const results = await Promise.all([f.manage(complete), f.manage(complete)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 403]);
  const row = await f.privateStore.teamAuth.database.query.executionHosts.findFirst();
  assert.equal(row?.proofHash, null);
  assert.equal(row?.proofExpiresAt, null);
  const mine = await (await f.manage()).json();
  assert.equal(mine.hosts[0].hostId, proof.hostId);
  assert.equal((await (await f.call(path)).json()).hosts.length, 0);
  assert.doesNotMatch(JSON.stringify(mine), /publicKey|credential|proof|challenge|ownerAccountId|sessionId/);
});

test("owner and admin approve one immutable assignment, with no browser credential exchange", async t => {
  const f = await fixture(t), hostId = await f.enroll();
  assert.equal((await f.manage(f.key.complete(await f.begin()))).status, 409);
  assert.equal((await f.call(path, f.request(hostId))).status, 403);
  assert.equal((await f.manage({ ...f.request(hostId), workspaceId: "other" })).status, 403);
  const scope = await f.propose(hostId);
  await assert.rejects(f.enrollment.exchange(f.claim(scope)), /unavailable/);
  assert.equal((await f.manage(f.approval(scope))).status, 403);
  assert.equal((await f.call(path, { ...f.approval(scope), workspaceId: "other" })).status, 403);
  assert.equal((await f.call(path, { ...f.approval(scope), policyDigest: digest("new") })).status, 400);
  assert.equal((await f.call(f.workspacePath, undefined, f.coworkerHeaders)).status, 403);
  const review = await (await f.call(f.workspacePath)).json();
  assert.equal(review.assignments[0].state, "pending");
  assert.equal(review.assignments[0].hostLabel, "Work laptop");
  assert.equal(review.assignments[0].ownerDisplayName, "Coworker");
  assert.equal(review.assignments[0].ownerIdentityId, f.coworkerId);
  assert.equal((await f.call(path, f.approval(scope))).status, 200);
  assert.equal((await f.call(path, f.approval(scope))).status, 403);
  const duplicate = await f.propose(hostId);
  assert.equal((await f.call(path, f.approval(duplicate))).status, 409);
  assert.equal((await f.manage(f.claim(scope))).status, 400);
  assert.equal((await f.call(path + "/exchange", f.claim(scope))).status, 404);
  const claim = await f.enrollment.exchange(f.claim(scope));
  const list = await (await f.call(f.workspacePath)).text();
  assert.ok(!list.includes(claim.credential));
  assert.doesNotMatch(list, /credential|proof|session|ownerAccount|publicKey|rootUri/);
});

test("device credential rotates on reconnect across restart and rejects replay, stale scope and key changes", async t => {
  const f = await fixture(t), scope = await f.approve(await f.enroll()), request = f.claim(scope);
  await assert.rejects(f.enrollment.exchange(device().exchange(request)), /unavailable/);
  await assert.rejects(f.enrollment.exchange(f.key.exchange({ ...request, issuedAt: f.auth.now() - 61_000 })), /unavailable/);
  const first = await f.enrollment.exchange(request);
  await first.check(scope);
  await assert.rejects(f.enrollment.exchange(request), /unavailable/);
  const restarted = new HostEnrollment((await f.open()).auth);
  for (const patch of [{ hostId: "other" }, { workspaceId: "other" }, { serviceId: "other" },
    { configId: "other" }, { agentIdentityId: "other" }, { assignmentId: "other" },
    { runtimeAdapter: "other" }, { policyDigest: digest("other") }]) {
    await assert.rejects(first.check({ ...scope, ...patch }), /unavailable/);
    await assert.rejects(restarted.exchange(f.claim({ ...scope, ...patch }, 1, first.credential)), /unavailable/);
  }
  await assert.rejects(restarted.exchange(f.claim(scope, 1, "a".repeat(43))), /unavailable/);
  const next = f.claim(scope, first.generation, first.credential);
  const [success, failure] = (await Promise.allSettled([restarted.exchange(next), restarted.exchange(next)]))
    .sort((a, b) => a.status.localeCompare(b.status));
  assert.equal(success.status, "fulfilled");
  assert.equal(failure.status, "rejected");
  assert.notEqual(success.value.credential, first.credential);
  await assert.rejects(first.check(scope), /unavailable/);
  await success.value.check(scope);
  const row = await f.privateStore.teamAuth.database.query.executionHostAssignments.findFirst();
  assert.equal(row?.credentialHash, digest(success.value.credential));
  assert.ok(!JSON.stringify(row).includes(success.value.credential));
  f.advance(30 * 24 * 60 * 60_000);
  await assert.rejects(success.value.check(scope), /unavailable/);
  await assert.rejects(restarted.exchange(f.claim(scope, 2, success.value.credential)), /unavailable/);
});

test("assignment and host revocations fence existing authority and offline reconnect independently", async t => {
  const f = await fixture(t), hostId = await f.enroll(), scope = await f.approve(hostId);
  const first = await f.enrollment.exchange(f.claim(scope));
  assert.equal((await f.call(path, f.revoke(scope))).status, 200);
  await assert.rejects(first.check(scope), /unavailable/);
  await assert.rejects(f.enrollment.exchange(f.claim(scope, 1, first.credential)), /unavailable/);
  const second = await f.approve(hostId), connection = await f.enrollment.exchange(f.claim(second));
  assert.equal((await f.call(path, { action: "revoke-host", hostId })).status, 403);
  assert.equal((await f.manage({ action: "revoke-host", hostId })).status, 200);
  await assert.rejects(connection.check(second), /unavailable/);
  await assert.rejects(f.enrollment.exchange(f.claim(second, 1, connection.credential)), /unavailable/);
  assert.equal((await f.manage(f.request(hostId))).status, 403);
  assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.coworkerId))?.status, "active");
});

test("configuration drift blocks approval and existing device access", async t => {
  const f = await fixture(t), hostId = await f.enroll(), scope = await f.approve(hostId);
  const connection = await f.enrollment.exchange(f.claim(scope)), pending = await f.propose(hostId);
  await f.privateStore.putAgentConfig({ ...f.config, runtimeAdapter: "other" });
  await assert.rejects(connection.check(scope), /unavailable/);
  assert.equal((await f.call(path, f.approval(pending))).status, 403);
  await assert.rejects(f.enrollment.exchange(f.claim(scope, 1, connection.credential)), /unavailable/);
});

test("a removed member loses execution access but can still withdraw their own assignment", async t => {
  const f = await fixture(t), scope = await f.approve(await f.enroll());
  const connection = await f.enrollment.exchange(f.claim(scope));
  await f.membership.remove(new Headers(f.ownerHeaders), f.workspaceId, f.coworkerId);
  await assert.rejects(connection.check(scope), /unavailable/);
  await assert.rejects(f.enrollment.exchange(f.claim(scope, 1, connection.credential)), /unavailable/);
  assert.equal((await f.manage(f.revoke(scope))).status, 200);
});

test("a queued workspace approval rechecks the original durable login before writing", async t => {
  const f = await fixture(t), scope = await f.propose(await f.enroll());
  const storage = f.privateStore.teamAuth, transaction = storage.transaction.bind(storage);
  const waiting = deferred(), proceed = deferred();
  storage.transaction = async operation => {
    storage.transaction = transaction;
    waiting.release();
    await proceed.promise;
    return transaction(operation);
  };
  const response = f.call(path, f.approval(scope));
  try {
    await waiting.promise;
    await f.auth.signOut(new Headers(f.ownerHeaders));
  } finally { proceed.release(); }
  assert.equal((await response).status, 403);
  const row = await storage.database.query.executionHostAssignments.findFirst();
  assert.equal(row?.approvedBy, null);
  await assert.rejects(f.enrollment.exchange(f.claim(scope)), /unavailable/);
});

test("moving approval to a second enrolled device with the same label and adapter rejects the old key", async t => {
  const f = await fixture(t), original = await f.approve(await f.enroll());
  const old = await f.enrollment.exchange(f.claim(original));
  const replacement = device(), secondId = await f.enroll(replacement);
  assert.equal((await f.manage(f.revoke(original))).status, 200);
  const second = await f.approve(secondId);
  await assert.rejects(f.enrollment.exchange(f.claim(second)), /unavailable/);
  const current = await f.enrollment.exchange(replacement.exchange({ ...second, generation: 0, issuedAt: f.auth.now() }));
  await current.check(second);
  await assert.rejects(old.check(original), /unavailable/);
  await assert.rejects(current.check(original), /unavailable/);
  await assert.rejects(f.enrollment.exchange(f.claim(second, 1, current.credential)), /unavailable/);
});

test("re-enabling a workspace agent never revives an earlier device grant", async t => {
  const f = await fixture(t), scope = await f.approve(await f.enroll());
  const connection = await f.enrollment.exchange(f.claim(scope));
  for (const [revision, state] of [[1, "revoked"], [2, "approved"]] as const) {
    assert.ok(await f.privateStore.sharedExecution.putGrant({ workspaceId: scope.workspaceId, configId: scope.configId,
      revision, state, fingerprint: digest("shared"), actorIdentityId: f.ownerId, nativeAccess: "full-os-user",
      updatedAt: new Date().toISOString() }, revision - 1));
    await assert.rejects(connection.check(scope), /unavailable/);
    await assert.rejects(f.enrollment.exchange(f.claim(scope, 1, connection.credential)), /unavailable/);
  }
});
