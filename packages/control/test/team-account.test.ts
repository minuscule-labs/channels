import assert from "node:assert/strict";
import test from "node:test";
import { TeamAuthStorage } from "@minu/channels-relay-storage-drizzle";
import { TeamAccountAccess } from "../src/team-account.ts";
import { recoveryCodeIdentifier, TEAM_AUTH_PROVIDER } from "../src/team-auth.ts";
import { ConversationService, InMemoryConversationStorage } from "@minu/channels-core";
import { deferred } from "./hosted-http-fixture.ts";
import { randomUUID } from "node:crypto";
import { cookie, ownerInput, requestHeaders, teamFixture } from "./team-access-fixture.ts";

const nextPassword = "replacement owner password 123";
const token = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("reset")!;
async function setup(t: Parameters<typeof teamFixture>[0]) {
  const f = await teamFixture(t), owner = await f.bootstrap(), access = new TeamAccountAccess(f.auth);
  const headers = new Headers(requestHeaders(owner.value.session, cookie(owner), f.auth.origin));
  return { ...f, owner, access, headers };
}
test("self profile preserves IDs, public profile and membership and repairs uncertain projection", async t => {
  const f = await setup(t), id = f.owner.value.session.principal.identityId;
  const before = (await f.publicStore.getIdentity(id))!, member = await f.publicStore.getWorkspaceMember(f.owner.value.workspace.id, id);
  await f.publicStore.updateIdentity({ ...before, publicProfile: "Keep profile" });
  await f.access.saveProfile(f.headers, "New owner");
  assert.equal((await f.access.profile(f.headers)).account.displayName, "New owner");
  assert.equal((await f.publicStore.getIdentity(id))?.publicProfile, "Keep profile");
  assert.deepEqual(await f.publicStore.getWorkspaceMember(f.owner.value.workspace.id, id), member);
  const original = f.publicStore.updateHumanDisplayName.bind(f.publicStore);
  const loseAck = t.mock.method(f.publicStore, "updateHumanDisplayName", async (...args: Parameters<typeof original>) => { await original(...args); throw new Error("lost projection acknowledgement"); });
  await assert.rejects(f.access.saveProfile(f.headers, "Unconfirmed")); loseAck.mock.restore();
  assert.equal((await f.publicStore.getIdentity(id))?.displayName, "Unconfirmed");
  assert.equal((await f.access.profile(f.headers)).account.displayName, "New owner");
  assert.equal((await f.publicStore.getIdentity(id))?.displayName, "New owner");
});
test("human name projection cannot resurrect identity disabled during asynchronous preparation", async t => {
  const f = await setup(t), id = f.owner.value.session.principal.identityId;
  const original = f.publicStore.updateHumanDisplayName.bind(f.publicStore);
  t.mock.method(f.publicStore, "updateHumanDisplayName", async (...args: Parameters<typeof original>) => {
    await f.publicStore.updateIdentity({ ...(await f.publicStore.getIdentity(id))!, status: "disabled" });
    return original(...args);
  });
  await assert.rejects(f.access.saveProfile(f.headers, "Forbidden rename"));
  assert.equal((await f.publicStore.getIdentity(id))?.status, "disabled");
  assert.equal((await f.privateStore.teamAuth.userByName("owner"))?.name, "Owner");
});
test("other session revocation keeps pinned session; password change verifies credential and revokes all", async t => {
  const f = await setup(t), another = await f.auth.signIn(ownerInput), oldProof = await f.access.issueReset("owner");
  await f.access.signOutOthers(f.headers);
  assert.equal((await f.auth.status(f.auth.headers(cookie(another)))).value.session, null);
  assert.ok((await f.auth.status(f.headers)).value.session);
  await assert.rejects(f.access.changePassword(f.headers, "incorrect current password", nextPassword));
  assert.ok((await f.auth.status(f.headers)).value.session);
  await f.access.changePassword(f.headers, ownerInput.password, nextPassword);
  assert.equal((await f.auth.status(f.headers)).value.session, null);
  await assert.rejects(f.auth.signIn(ownerInput));
  assert.equal((await f.auth.signIn({ accountName: "owner", password: nextPassword })).value.session.principal.identityId, f.owner.value.session.principal.identityId);
  await assert.rejects(f.access.reset(token(oldProof.resetUrl), "another replacement password"));
});
test("reset issuance leaves sessions; expiry and concurrent single use preserve exact account", async t => {
  const f = await setup(t);
  const invitation = await f.membership.create(f.headers, f.owner.value.workspace.id, { requestId: randomUUID(), role: "member" });
  const inviteToken = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("invite")!;
  const other = await f.auth.register({ token: inviteToken, accountName: "other", displayName: "Other", password: "other account password" });
  const otherHeaders = new Headers(requestHeaders(other.value.session, cookie(other), f.auth.origin));
  await f.membership.accept(otherHeaders, inviteToken);
  const otherIdentity = await f.publicStore.getIdentity(other.value.session.principal.identityId), otherMembership = await f.publicStore.getWorkspaceMember(f.owner.value.workspace.id, other.value.session.principal.identityId);
  const issued = await f.access.issueReset("owner");
  assert.ok((await f.auth.status(f.headers)).value.session);
  const reopened = await f.open(), reopenedAccess = new TeamAccountAccess(reopened.auth);
  const outcomes = await Promise.allSettled([reopenedAccess.reset(token(issued.resetUrl), nextPassword), f.access.reset(token(issued.resetUrl), nextPassword)]);
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  assert.equal((await f.auth.status(f.headers)).value.session, null);
  assert.deepEqual((await f.auth.status(otherHeaders)).value.session?.principal, other.value.session.principal);
  assert.deepEqual(await f.publicStore.getIdentity(other.value.session.principal.identityId), otherIdentity);
  assert.deepEqual(await f.publicStore.getWorkspaceMember(f.owner.value.workspace.id, other.value.session.principal.identityId), otherMembership);
  await assert.rejects(f.access.reset(token(issued.resetUrl), nextPassword));
  assert.deepEqual((await f.auth.signIn({ accountName: "owner", password: nextPassword })).value.session.principal, f.owner.value.session.principal);
  const expired = await f.access.issueReset("owner"); f.advance(15 * 60_000 + 1);
  await assert.rejects(f.access.reset(token(expired.resetUrl), "expired attempted password"));
});
test("reset transaction rolls back credential and proof when session deletion fails", async t => {
  const f = await setup(t), issued = await f.access.issueReset("owner");
  const fail = t.mock.method(TeamAuthStorage.prototype, "deleteSessions", async () => { throw new Error("injected write failure"); });
  await assert.rejects(f.access.reset(token(issued.resetUrl), nextPassword)); fail.mock.restore();
  assert.ok((await f.auth.signIn(ownerInput)).value.session);
  await f.access.reset(token(issued.resetUrl), nextPassword);
});
test("account/session substitution and disabled accounts deny profile or reset without restoration", async t => {
  const f = await setup(t), original = await f.auth.resolver.authenticate(f.headers);
  const another = await f.auth.signIn(ownerInput), switched = new Headers(requestHeaders(another.value.session, cookie(another), f.auth.origin));
  await assert.rejects(f.access.saveProfile(switched, "Switched", original));
  const issued = await f.access.issueReset("owner"), user = (await f.privateStore.teamAuth.userByName("owner"))!;
  await f.privateStore.accountPrincipals.setAccountStatus(f.owner.value.session.principal.accountId, "disabled");
  await assert.rejects(f.access.reset(token(issued.resetUrl), nextPassword));
  await assert.rejects(f.access.issueReset("owner"));
  assert.equal((await f.privateStore.accountPrincipals.getAccount(TEAM_AUTH_PROVIDER, user.id))?.status, "disabled");
});

test("old-password login verification and session insertion serialize with reset", { timeout: 10_000 }, async t => {
  const f = await setup(t), issued = await f.access.issueReset("owner");
  const verified = deferred(), resume = deferred(), resetAttempted = deferred();
  const library = f.auth.library.bind(f.auth), transaction = f.privateStore.teamAuth.transaction.bind(f.privateStore.teamAuth);
  let held = false, transactionBound = false;
  t.mock.method(f.auth, "library", (...args: Parameters<typeof library>) => {
    const result = library(...args);
    void result.$context.then(context => {
      const verify = context.password.verify;
      context.password.verify = async input => {
        const valid = await verify(input);
        if (!held) {
          held = true; transactionBound = args[0] !== f.privateStore.teamAuth;
          verified.release(); await resume.promise;
        }
        return valid;
      };
    });
    return result;
  });
  t.mock.method(f.privateStore.teamAuth, "transaction", async <T>(operation: (store: TeamAuthStorage) => Promise<T>) => {
    if (held) resetAttempted.release();
    return transaction(operation);
  });
  const login = f.auth.signIn(ownerInput);
  let results: Awaited<ReturnType<typeof Promise.allSettled>>;
  try {
    await verified.promise;
    assert.equal(transactionBound, true, "credential verification must hold the private write transaction");
    const reset = f.access.reset(token(issued.resetUrl), nextPassword); await resetAttempted.promise;
    resume.release(); results = await Promise.allSettled([login, reset]);
  } finally {
    resume.release(); await login.catch(() => undefined);
  }
  assert.equal(results![1].status, "fulfilled");
  // The admitted login either loses authority before response or returns a now-revoked cookie.
  if (results![0].status === "fulfilled") assert.equal((await f.auth.status(f.auth.headers(cookie(results![0].value as Awaited<typeof login>)))).value.session, null);
  assert.equal((await f.privateStore.teamAuth.sessions((await f.privateStore.teamAuth.userByName("owner"))!.id)).length, 0);
});

test("trusted human name projection updates roster events in memory and SQLite without exposing generic rename", async t => {
  const f = await setup(t);
  for (const storage of [new InMemoryConversationStorage(), f.publicStore]) {
    const service = new ConversationService(storage), human = await service.createIdentity({ type: "human", displayName: "Roster owner" });
    const workspace = await service.createWorkspace({ slug: `profile-${human.id.slice(-12)}`, name: "Profile" });
    await service.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: `p_${human.id.slice(-12)}`, accessRole: "owner" });
    const conversation = await service.createConversation({ workspaceId: workspace.id, actorIdentityId: human.id, name: "Roster", participantIds: [human.id] });
    const events: string[] = [], stop = await service.subscribe(conversation.id, event => { events.push(event.type); });
    await service.projectHumanDisplayName(human.id, "Renamed human");
    assert.ok(events.includes("roster.updated"));
    assert.equal((await service.getConversationMetadata(conversation.id)).participants[0]?.displayName, "Renamed human");
    await assert.rejects(service.updateIdentity(human.id, { workspaceId: workspace.id, actorIdentityId: human.id, displayName: "Generic human rename" }));
    stop();
  }
});

test("acknowledged logout survives rollback of an earlier account transaction", { timeout: 10_000 }, async t => {
  const f = await setup(t), entered = deferred(), resume = deferred();
  let released = false, libraryBeforeRelease = false;
  const library = f.auth.library.bind(f.auth);
  t.mock.method(f.auth, "library", (...args: Parameters<typeof library>) => {
    if (!released) libraryBeforeRelease = true;
    return library(...args);
  });
  const prior = f.privateStore.teamAuth.transaction(async () => { entered.release(); await resume.promise; throw new Error("controlled account rollback"); }).catch(() => undefined);
  let logout: ReturnType<typeof f.auth.signOut> | undefined;
  try {
    await entered.promise;
    logout = f.auth.signOut(f.headers);
    // If logout can enter before the held write ends, let its real acknowledgement
    // complete first: the old implementation left the session valid after rollback.
    if (libraryBeforeRelease) await logout;
  } finally { released = true; resume.release(); await prior; }
  const result = await logout!;
  assert.equal(result.value.signedOut, true);
  assert.ok(result.setCookies.some(value => /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(value)));
  assert.equal((await f.auth.status(f.headers)).value.session, null, "an acknowledged logout must remain revoked after the earlier rollback");
  assert.equal(libraryBeforeRelease, false, "logout waits for the prior private write transaction");
  await assert.rejects(f.access.saveProfile(f.headers, "After logout"));
});

test("provider deletion failure cannot acknowledge logout while its durable session remains", async t => {
  const f = await setup(t), library = f.auth.library.bind(f.auth);
  const failure = t.mock.method(f.auth, "library", (...args: Parameters<typeof library>) => {
    const result = library(...args);
    void result.$context.then(context => { context.internalAdapter.deleteSession = async () => { throw new Error("controlled provider deletion failure"); }; });
    return result;
  });
  await assert.rejects(f.auth.signOut(f.headers), (error: unknown) => Boolean(error && typeof error === "object" && "status" in error && error.status === 503));
  failure.mock.restore();
  assert.ok((await f.auth.status(f.headers)).value.session, "failed deletion was not falsely acknowledged as revocation");
  await f.auth.signOut(f.headers);
  assert.equal((await f.auth.status(f.headers)).value.session, null);
  assert.equal((await f.auth.signOut(f.auth.headers("invalid-cookie"))).value.signedOut, true);
});

test("saved recovery code is private, account-bound and rotated exactly once across competing resets", async t => {
  const f = await teamFixture(t), access = new TeamAccountAccess(f.auth);
  const owner = await f.auth.setup({ ...ownerInput, email: "owner@example.org", requestRecoveryCode: true, proof: (await f.auth.issueSetupProof()).token });
  const recoveryCode = owner.value.recoveryCode!;
  assert.match(recoveryCode, /^[A-F0-9]{4}(-[A-F0-9]{4}){7}$/);
  const stored = await f.privateStore.teamAuth.resetProof(recoveryCodeIdentifier(recoveryCode));
  assert.ok(stored && !JSON.stringify(stored).includes(recoveryCode));
  assert.ok(!JSON.stringify(await f.auth.status(f.auth.headers(cookie(owner)))).includes(recoveryCode));
  const operator = await access.issueReset("owner");
  const attempt = { login: "OWNER@example.org", recoveryCode: recoveryCode.toLowerCase().replaceAll("-", ""), newPassword: nextPassword };
  await assert.rejects(access.recover({ ...attempt, login: "someone" }), /Check the account/);
  await assert.rejects(access.recover({ ...attempt, newPassword: "short" }), /12–128/);
  const reopened = new TeamAccountAccess((await f.open()).auth);
  const results = await Promise.allSettled([access.recover(attempt), reopened.recover(attempt)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const replacement = results.find(result => result.status === "fulfilled")!.value.recoveryCode;
  assert.notEqual(replacement, recoveryCode);
  await assert.rejects(access.recover(attempt), /Check the account/);
  await assert.rejects(access.reset(token(operator.resetUrl), nextPassword));
  assert.equal((await f.auth.status(f.auth.headers(cookie(owner)))).value.session, null);
  await assert.rejects(f.auth.signIn(ownerInput));
  const signed = await f.auth.signIn({ accountName: "owner", password: nextPassword });
  assert.deepEqual(signed.value.session.principal, owner.value.session.principal);
  assert.ok(!JSON.stringify(signed.value).includes(replacement));
  await reopened.recover({ ...attempt, login: "owner", recoveryCode: replacement, newPassword: "another secure password" });
});

test("recovery code replacement requires the original session and password, and password changes revoke it", async t => {
  const f = await setup(t);
  const generate = () => f.access.generateRecoveryCode(f.headers, ownerInput.password);
  const first = await generate();
  const second = await generate();
  const invalidHeaders = new Headers(f.headers);
  invalidHeaders.set("x-minu-team-account", "other");
  await assert.rejects(f.access.generateRecoveryCode(invalidHeaders, ownerInput.password));
  await assert.rejects(f.access.generateRecoveryCode(f.headers, "incorrect password"));
  const attempt = { login: "owner", ...second, newPassword: nextPassword };
  await assert.rejects(f.access.recover({ ...attempt, ...first }));
  assert.ok(await f.privateStore.teamAuth.resetProof(recoveryCodeIdentifier(second.recoveryCode)));
  await f.access.changePassword(f.headers, ownerInput.password, nextPassword);
  await assert.rejects(f.access.recover(attempt));
  await assert.rejects(generate());
});

test("saved recovery code survives transaction rollback, fails for disabled users and is revoked by operator reset", async t => {
  const f = await setup(t);
  const attempt = { login: "owner", ...await f.access.generateRecoveryCode(f.headers, ownerInput.password), newPassword: nextPassword };
  const fail = t.mock.method(TeamAuthStorage.prototype, "createResetProof", async () => { throw new Error("code write failed"); });
  await assert.rejects(f.access.recover(attempt), /code write failed/);
  fail.mock.restore();
  assert.ok((await f.auth.status(f.headers)).value.session);
  assert.ok(await f.privateStore.teamAuth.resetProof(recoveryCodeIdentifier(attempt.recoveryCode)));
  const id = f.owner.value.session.principal.accountId;
  await f.privateStore.accountPrincipals.setAccountStatus(id, "disabled");
  await assert.rejects(f.access.recover(attempt), /Check the account/);
  await f.privateStore.accountPrincipals.setAccountStatus(id, "active");
  const link = await f.access.issueReset("owner");
  await f.access.reset(token(link.resetUrl), nextPassword);
  await assert.rejects(f.access.recover(attempt));
});
