import type { TeamJoinRequest } from "@minu/channels-core";
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { TeamAccessError } from "../src/team-auth.ts";
import { ownerInput, cookie, teamFixture } from "./team-access-fixture.ts";

const token = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("invite")!;
const code = (value: string) => (error: unknown) => error instanceof TeamAccessError && error.code === value;
const credentials = (accountName: string) => ({ accountName, password: `${accountName} secure account password 123`, displayName: accountName });

test("registration is proof-gated but joining is explicit; one shared link grants one account", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), ownerHeaders = f.auth.headers(cookie(owner));
  const invite = await f.membership.create(ownerHeaders, owner.value.workspace.id, { requestId: randomUUID(), role: "member" });
  const proof = token(invite.invitationUrl), alice = await f.auth.register({ ...credentials("alice"), token: proof }), bob = await f.auth.register({ ...credentials("bob"), token: proof });
  const aliceHeaders = f.auth.headers(cookie(alice)), bobHeaders = f.auth.headers(cookie(bob));
  assert.deepEqual((await f.membership.workspaces(aliceHeaders)).workspaces, []);
  assert.equal((await f.membership.preview(proof)).invitation.workspace.id, owner.value.workspace.id);
  const results = await Promise.allSettled([f.membership.accept(aliceHeaders, proof), f.membership.accept(bobHeaders, proof)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const members = await f.publicStore.listWorkspaceMembers(owner.value.workspace.id);
  assert.equal(members.filter(member => member.status === "active").length, 2);
  assert.notEqual(alice.value.session.principal.identityId, bob.value.session.principal.identityId);
  const accepted = results[0].status === "fulfilled" ? aliceHeaders : bobHeaders;
  const other = results[0].status === "fulfilled" ? bobHeaders : aliceHeaders;
  assert.equal((await f.membership.accept(accepted, proof)).alreadyAccepted, true);
  await assert.rejects(f.membership.accept(other, proof), code("invitation-used"));
});

test("same-account recovery converges after public failure and lost acknowledgement; replay cannot restore removed membership", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), headers = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
  const invite = await f.membership.create(headers, workspaceId, { requestId: randomUUID(), role: "member" }), proof = token(invite.invitationUrl);
  const alice = await f.auth.register({ ...credentials("alice"), token: proof }), aliceHeaders = f.auth.headers(cookie(alice));
  const original = f.publicStore.commitTeamJoin.bind(f.publicStore);
  const fail = t.mock.method(f.publicStore, "commitTeamJoin", async () => { throw new Error("public storage unavailable"); });
  await assert.rejects(f.membership.accept(aliceHeaders, proof), /public storage unavailable/); fail.mock.restore();
  assert.equal((await f.membership.list(headers, workspaceId)).invitations[0].status, "joining");
  await assert.rejects(f.membership.revoke(headers, workspaceId, invite.invitation.id), code("conflict"));
  const loseAck = t.mock.method(f.publicStore, "commitTeamJoin", async (request: TeamJoinRequest) => { await original(request); throw new Error("lost public acknowledgement"); });
  await assert.rejects(f.membership.accept(aliceHeaders, proof), /lost public acknowledgement/); loseAck.mock.restore();
  assert.equal((await f.membership.accept(aliceHeaders, proof)).alreadyAccepted, true);
  await f.membership.remove(headers, workspaceId, alice.value.session.principal.identityId);
  // Reconstruct the durable state when public join committed but its final private completion write was lost.
  await f.privateStore.teamAuth.updateInvitation(invite.invitation.id, { completedAt: null });
  await assert.rejects(f.membership.resumePreview(aliceHeaders, proof), code("invitation-used"));
  await assert.rejects(f.membership.accept(aliceHeaders, proof), code("invitation-used"));
  assert.equal((await f.publicStore.getWorkspaceMember(workspaceId, alice.value.session.principal.identityId))?.status, "disabled");
});

test("creation retries recover the same available link and freeze role/TTL without recreating grants", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), headers = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
  const intent = { requestId: randomUUID(), role: "member" as const, expiresInHours: 2 };
  const first = await f.membership.create(headers, workspaceId, intent);
  const reopened = await f.open(), replay = await reopened.membership.create(headers, workspaceId, intent);
  assert.deepEqual(first, replay);
  assert.equal((await f.membership.list(headers, workspaceId)).invitations.length, 1);
  assert.ok(!JSON.stringify(await f.membership.list(headers, workspaceId)).includes(token(first.invitationUrl)));
  const stored = await f.privateStore.teamAuth.invitation(first.invitation.id);
  assert.ok(stored); assert.notEqual(stored.tokenHash, token(first.invitationUrl));
  await assert.rejects(f.membership.create(headers, workspaceId, { ...intent, role: "admin" }), code("conflict"));
  await f.membership.revoke(headers, workspaceId, first.invitation.id);
  await assert.rejects(f.membership.create(headers, workspaceId, intent), code("conflict"));
  await assert.rejects(f.membership.preview(token(first.invitationUrl)), code("invitation-revoked"));
  const expiring = await f.membership.create(headers, workspaceId, { requestId: randomUUID(), role: "member", expiresInHours: 1 });
  f.advance(60 * 60_000 + 1);
  await assert.rejects(f.membership.preview(token(expiring.invitationUrl)), code("invitation-expired"));
});

test("current issuer and member roles govern invitations/removal; owner cannot be removed", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), ownerHeaders = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
  const adminInvite = await f.membership.create(ownerHeaders, workspaceId, { requestId: randomUUID(), role: "admin" }), adminProof = token(adminInvite.invitationUrl);
  const admin = await f.auth.register({ ...credentials("adminuser"), token: adminProof }), adminHeaders = f.auth.headers(cookie(admin));
  await f.membership.accept(adminHeaders, adminProof);
  await assert.rejects(f.membership.create(adminHeaders, workspaceId, { requestId: randomUUID(), role: "admin" }), code("forbidden"));
  await assert.rejects(f.membership.remove(adminHeaders, workspaceId, owner.value.session.principal.identityId), code("forbidden"));
  await assert.rejects(f.membership.remove(ownerHeaders, workspaceId, owner.value.session.principal.identityId), code("forbidden"));
  const memberInvite = await f.membership.create(adminHeaders, workspaceId, { requestId: randomUUID(), role: "member" }), memberProof = token(memberInvite.invitationUrl);
  const member = await f.auth.register({ ...credentials("memberuser"), token: memberProof }), memberHeaders = f.auth.headers(cookie(member));
  await f.membership.accept(memberHeaders, memberProof);
  await assert.rejects(f.membership.create(memberHeaders, workspaceId, { requestId: randomUUID(), role: "member" }));
  await assert.rejects(f.membership.remove(memberHeaders, workspaceId, admin.value.session.principal.identityId));
  const pending = await f.membership.create(adminHeaders, workspaceId, { requestId: randomUUID(), role: "member" }), pendingProof = token(pending.invitationUrl);
  await f.membership.remove(ownerHeaders, workspaceId, admin.value.session.principal.identityId);
  await assert.rejects(f.membership.preview(pendingProof), code("forbidden"));
  await assert.rejects(f.auth.register({ ...credentials("outsider"), token: pendingProof }), code("forbidden"));
  await assert.rejects(f.membership.accept(memberHeaders, pendingProof), code("forbidden"));
  assert.equal((await f.privateStore.teamAuth.invitation(pending.invitation.id))?.claimedUserId, null);
});


test("expired public previews disclose no completed/pending grant metadata while authenticated recovery remains bounded", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), headers = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
  const invite = await f.membership.create(headers, workspaceId, { requestId: randomUUID(), role: "member", expiresInHours: 1 }), proof = token(invite.invitationUrl);
  const alice = await f.auth.register({ ...credentials("alice"), token: proof }), aliceHeaders = f.auth.headers(cookie(alice));
  f.advance(60 * 60_000 - 1_000);
  const fail = t.mock.method(f.publicStore, "commitTeamJoin", async () => { throw new Error("public admission interrupted"); });
  await assert.rejects(f.membership.accept(aliceHeaders, proof), /public admission interrupted/); fail.mock.restore();
  f.advance(1_001);
  await assert.rejects(f.membership.preview(proof), code("invitation-expired"));
  await assert.rejects(f.membership.resumePreview(f.auth.headers(), proof));
  await assert.rejects(f.membership.resumePreview(headers, proof), code("forbidden"));
  assert.equal((await f.membership.resumePreview(aliceHeaders, proof)).invitation.status, "joining");
  assert.equal((await f.membership.accept(aliceHeaders, proof)).workspace.id, workspaceId, "the admitted same-account effect can finish within its persisted recovery window");
  await assert.rejects(f.membership.preview(proof), code("invitation-expired"));
  assert.equal((await f.membership.accept(aliceHeaders, proof)).alreadyAccepted, true);
  await assert.rejects(f.membership.resumePreview(aliceHeaders, proof), code("invitation-used"));
});


test("pending continuation expires after its persisted recovery window", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), headers = f.auth.headers(cookie(owner));
  const invite = await f.membership.create(headers, owner.value.workspace.id, { requestId: randomUUID(), role: "member" }), proof = token(invite.invitationUrl);
  const alice = await f.auth.register({ ...credentials("alice"), token: proof }), aliceHeaders = f.auth.headers(cookie(alice));
  const fail = t.mock.method(f.publicStore, "commitTeamJoin", async () => { throw new Error("interrupted grant"); });
  await assert.rejects(f.membership.accept(aliceHeaders, proof), /interrupted grant/); fail.mock.restore();
  f.advance(10 * 60_000 + 1);
  await assert.rejects(f.membership.resumePreview(aliceHeaders, proof), code("invitation-expired"));
  await assert.rejects(f.membership.accept(aliceHeaders, proof), code("invitation-expired"));
  assert.equal(await f.publicStore.getWorkspaceMember(owner.value.workspace.id, alice.value.session.principal.identityId), undefined);
});

test("invitation create and revoke recheck current issuer inside the private transaction", async t => {
  const { ConversationService } = await import("@minu/channels-core");
  const { deferred } = await import("./hosted-http-fixture.ts");
  for (const operation of ["create", "revoke"] as const) {
    const f = await teamFixture(t), owner = await f.bootstrap(), ownerHeaders = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
    const invite = await f.membership.create(ownerHeaders, workspaceId, { requestId: randomUUID(), role: "admin" });
    const admin = await f.auth.register({ ...credentials("adminuser"), token: token(invite.invitationUrl) }), headers = f.auth.headers(cookie(admin));
    await f.membership.accept(headers, token(invite.invitationUrl));
    const existing = await f.membership.create(headers, workspaceId, { requestId: randomUUID(), role: "member" });
    const entered = deferred(), resume = deferred(), transaction = f.privateStore.teamAuth.transaction.bind(f.privateStore.teamAuth);
    type Store = typeof f.privateStore.teamAuth;
    t.mock.method(f.privateStore.teamAuth, "transaction", async <T>(callback: (store: Store) => Promise<T>) => transaction(async store => {
      if (operation === "create") {
        const read = store.invitationByRequest.bind(store);
        store.invitationByRequest = async (...args) => { const result = await read(...args); entered.release(); await resume.promise; return result; };
      } else {
        const read = store.invitation.bind(store);
        store.invitation = async (...args) => { const result = await read(...args); entered.release(); await resume.promise; return result; };
      }
      return callback(store);
    }));
    const pending = operation === "create" ? f.membership.create(headers, workspaceId, { requestId: randomUUID(), role: "member" }) : f.membership.revoke(headers, workspaceId, existing.invitation.id);
    await entered.promise;
    await new ConversationService(f.publicStore).updateWorkspaceMember(workspaceId, admin.value.session.principal.identityId, { actorIdentityId: owner.value.session.principal.identityId, accessRole: "member" });
    resume.release(); await assert.rejects(pending);
    assert.equal((await f.privateStore.teamAuth.invitation(existing.invitation.id))?.revokedAt, null);
    assert.equal((await f.privateStore.teamAuth.invitations(workspaceId)).length, 2);
  }
});

test("public and pending invitation previews recheck the grant after blocked metadata I/O", async t => {
  const { deferred } = await import("./hosted-http-fixture.ts");
  for (const pendingClaim of [false, true]) {
    const f = await teamFixture(t), owner = await f.bootstrap(), headers = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
    const invite = await f.membership.create(headers, workspaceId, { requestId: randomUUID(), role: "member" }), proof = token(invite.invitationUrl);
    const alice = await f.auth.register({ ...credentials("alice"), token: proof }), aliceHeaders = f.auth.headers(cookie(alice));
    if (pendingClaim) {
      const fail = t.mock.method(f.publicStore, "commitTeamJoin", async () => { throw new Error("interrupted grant"); });
      await assert.rejects(f.membership.accept(aliceHeaders, proof), /interrupted grant/); fail.mock.restore();
    }
    const entered = deferred(), resume = deferred(), getWorkspace = f.publicStore.getWorkspace.bind(f.publicStore);
    t.mock.method(f.publicStore, "getWorkspace", async (id: string) => { const value = await getWorkspace(id); entered.release(); await resume.promise; return value; });
    const reading = pendingClaim ? f.membership.resumePreview(aliceHeaders, proof) : f.membership.preview(proof);
    await entered.promise; await f.privateStore.teamAuth.updateInvitation(invite.invitation.id, { revokedAt: new Date().toISOString() }); resume.release();
    await assert.rejects(reading, code(pendingClaim ? "invitation-used" : "invitation-revoked"));
  }
});

test("logout during member removal and invitation admission prevents unadmitted public effects", async t => {
  const { deferred } = await import("./hosted-http-fixture.ts");
  for (const operation of ["remove", "claim", "join"] as const) {
    const f = await teamFixture(t), owner = await f.bootstrap(), ownerHeaders = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
    const invite = await f.membership.create(ownerHeaders, workspaceId, { requestId: randomUUID(), role: "member" }), proof = token(invite.invitationUrl);
    const alice = await f.auth.register({ ...credentials("alice"), token: proof }), aliceHeaders = f.auth.headers(cookie(alice));
    const entered = deferred(), resume = deferred();
    let pending: Promise<unknown>, logout: Headers;
    if (operation === "remove") {
      await f.membership.accept(aliceHeaders, proof);
      const list = f.publicStore.listWorkspaceMembers.bind(f.publicStore);
      t.mock.method(f.publicStore, "listWorkspaceMembers", async (id: string) => { const result = await list(id); entered.release(); await resume.promise; return result; });
      pending = f.membership.remove(ownerHeaders, workspaceId, alice.value.session.principal.identityId); logout = ownerHeaders;
    } else if (operation === "claim") {
      const read = f.privateStore.teamAuth.accounts.getAccount.bind(f.privateStore.teamAuth.accounts); let calls = 0;
      t.mock.method(f.privateStore.teamAuth.accounts, "getAccount", async (...args: Parameters<typeof read>) => { const value = await read(...args); if (++calls === 2) { entered.release(); await resume.promise; } return value; });
      pending = f.membership.accept(aliceHeaders, proof); logout = aliceHeaders;
    } else {
      const transaction = f.privateStore.teamAuth.transaction.bind(f.privateStore.teamAuth); type Store = typeof f.privateStore.teamAuth;
      let heldAdmission = false;
      t.mock.method(f.privateStore.teamAuth, "transaction", async <T>(callback: (store: Store) => Promise<T>) => {
        const value = await transaction(callback);
        // Hold the intended join receipt, not a later unrelated logout transaction.
        if (!heldAdmission) { heldAdmission = true; entered.release(); await resume.promise; }
        return value;
      });
      pending = f.membership.accept(aliceHeaders, proof); logout = aliceHeaders;
    }
    await entered.promise; await f.auth.signOut(logout); resume.release();
    await assert.rejects(pending);
    const member = await f.publicStore.getWorkspaceMember(workspaceId, alice.value.session.principal.identityId);
    if (operation === "remove") assert.equal(member?.status, "active"); else assert.equal(member, undefined);
    if (operation === "claim") assert.equal((await f.privateStore.teamAuth.invitation(invite.invitation.id))?.claimedUserId, null);
    if (operation === "join") assert.ok((await f.privateStore.teamAuth.invitation(invite.invitation.id))?.claimedUserId, "a pre-existing private admission can remain recoverable without committing membership after logout");
  }
});

test("invitation metadata does not retain a former issuer grant across blocked workspace reads", async t => {
  const { deferred } = await import("./hosted-http-fixture.ts");
  for (const pendingClaim of [false, true]) {
    const f = await teamFixture(t), owner = await f.bootstrap(), ownerHeaders = f.auth.headers(cookie(owner)), workspaceId = owner.value.workspace.id;
    const adminInvite = await f.membership.create(ownerHeaders, workspaceId, { requestId: randomUUID(), role: "admin" }), adminProof = token(adminInvite.invitationUrl);
    const admin = await f.auth.register({ ...credentials("adminuser"), token: adminProof }), adminHeaders = f.auth.headers(cookie(admin));
    await f.membership.accept(adminHeaders, adminProof);
    const invite = await f.membership.create(adminHeaders, workspaceId, { requestId: randomUUID(), role: "member" }), proof = token(invite.invitationUrl);
    const alice = await f.auth.register({ ...credentials("alice"), token: proof }), aliceHeaders = f.auth.headers(cookie(alice));
    if (pendingClaim) {
      const fail = t.mock.method(f.publicStore, "commitTeamJoin", async () => { throw new Error("interrupted grant"); });
      await assert.rejects(f.membership.accept(aliceHeaders, proof), /interrupted grant/); fail.mock.restore();
    }
    const entered = deferred(), resume = deferred(), read = f.publicStore.getWorkspace.bind(f.publicStore); let blocked = false;
    t.mock.method(f.publicStore, "getWorkspace", async (id: string) => { const result = await read(id); if (!blocked) { blocked = true; entered.release(); await resume.promise; } return result; });
    const pending = pendingClaim ? f.membership.resumePreview(aliceHeaders, proof) : f.membership.preview(proof);
    await entered.promise; await f.membership.remove(ownerHeaders, workspaceId, admin.value.session.principal.identityId); resume.release();
    await assert.rejects(pending, code("forbidden"));
  }
});
