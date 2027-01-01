import type { TeamJoinRequest } from "@minu/channels-core";
import assert from "node:assert/strict";
import test from "node:test";
import { verifyPassword } from "better-auth/crypto";
import { TeamAuth, TeamAccessError, TEAM_AUTH_PROVIDER } from "../src/team-auth.ts";
import { ownerInput, cookie, teamFixture } from "./team-access-fixture.ts";

const code = (value: string) => (error: unknown) => error instanceof TeamAccessError && error.code === value;

test("operator setup is proof-gated; real username/password sessions hide internal credentials", async t => {
  const f = await teamFixture(t);
  await assert.rejects(f.auth.setup({ ...ownerInput, proof: "wrong" }), code("forbidden"));
  const legacy = await f.auth.issueSetupProof();
  await f.privateStore.teamAuth.updateBootstrap({ proofExpiresAt: new Date(0).toISOString() });
  await assert.rejects(f.auth.setup({ ...ownerInput, proof: legacy.token }), code("forbidden"));
  const replaced = await f.auth.issueSetupProof(), current = await f.auth.issueSetupProof();
  await assert.rejects(f.auth.setup({ ...ownerInput, proof: replaced.token }), code("forbidden"));
  assert.equal((await f.privateStore.teamAuth.bootstrap())?.proofExpiresAt, null);
  f.advance(365 * 24 * 60 * 60_000);
  const owner = await f.auth.setup({ ...ownerInput, proof: current.token });
  await assert.rejects(f.auth.setup({ ...ownerInput, proof: current.token }), code("forbidden"));
  f.advance(-365 * 24 * 60 * 60_000);
  const user = await f.privateStore.teamAuth.userByName("owner");
  assert.ok(user);
  await assert.rejects(f.auth.signIn({ email: user.email, password: ownerInput.password }), code("invalid-input"));
  const [credential] = await f.privateStore.teamAuth.credentials(user.id);
  assert.ok(credential.password); assert.notEqual(credential.password, ownerInput.password);
  assert.equal(await verifyPassword({ hash: credential.password!, password: ownerInput.password }), true);
  assert.ok(owner.setCookies.some(value => /HttpOnly/i.test(value) && /SameSite=Strict/i.test(value)));
  assert.ok(!JSON.stringify(owner.value).includes(user.email)); assert.ok(!JSON.stringify(owner.value).includes(credential.password!));
  assert.equal(owner.value.session.account.accountName, "owner");
  assert.equal((await f.auth.status(f.auth.headers(cookie(owner)))).value.session?.principal.identityId, owner.value.session.principal.identityId);
  assert.equal((await f.auth.status(f.auth.headers("minu_local_session=old-launch-cookie"))).value.session, null);
  await assert.rejects(f.auth.issueSetupProof(), code("conflict"));
  await assert.rejects(f.auth.signIn({ accountName: "owner", password: "incorrect password" }), code("unauthorized"));
  await assert.rejects(f.auth.register({ token: "X".repeat(43), accountName: "outsider", password: "outsider password123", displayName: "Outsider" }));
  assert.equal(await f.privateStore.teamAuth.userByName("outsider"), undefined);
});

test("email and username sign-in resolve the same private account without claiming email ownership", async t => {
  const f = await teamFixture(t), proof = (await f.auth.issueSetupProof()).token;
  const { password } = ownerInput;
  for (const email of ["", "not an email", "owner@minucrew.invalid"]) {
    await assert.rejects(f.auth.setup({ ...ownerInput, proof, email }), code("invalid-input"));
  }
  const owner = await f.auth.setup({ ...ownerInput, proof, email: "  Owner+Crew@Example.com " });
  const user = await f.privateStore.teamAuth.userByName("owner");
  assert.equal(user?.email, "owner+crew@example.com");
  assert.equal(user?.emailVerified, false);
  const reopened = await f.open();
  for (const login of [{ email: "OWNER+CREW@example.com", password }, { accountName: "Owner", password }]) {
    const signedIn = await reopened.auth.signIn(login);
    assert.deepEqual(signedIn.value.session.principal, owner.value.session.principal);
    assert.ok(!JSON.stringify(signedIn.value).includes(user.email));
  }
  await assert.rejects(f.auth.signIn({ email: user.email, password: "different password" }), code("unauthorized"));
  await assert.rejects(f.auth.signIn({ email: "unknown@example.com", password }), code("unauthorized"));
});

test("sessions survive restart; logout and account disable revoke current authority without signup fallback", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap(), headers = f.auth.headers(cookie(owner));
  const reopened = await f.open();
  assert.equal((await reopened.auth.status(headers)).value.session?.principal.accountId, owner.value.session.principal.accountId);
  await reopened.auth.signOut(headers);
  assert.equal((await f.auth.status(headers)).value.session, null);
  const again = await f.auth.signIn(ownerInput);
  await f.privateStore.accountPrincipals.setAccountStatus(again.value.session.principal.accountId, "disabled");
  assert.equal((await f.auth.status(f.auth.headers(cookie(again)))).value.session, null);
  await assert.rejects(f.auth.signIn(ownerInput), code("unauthorized"));
  assert.equal((await f.privateStore.accountPrincipals.getAccount(TEAM_AUTH_PROVIDER, (await f.privateStore.teamAuth.userByName("owner"))!.id))?.status, "disabled");
});

test("interrupted owner bootstrap resumes only the same owner with a fresh operator proof", async t => {
  const f = await teamFixture(t), original = f.publicStore.commitTeamJoin.bind(f.publicStore);
  const failure = t.mock.method(f.publicStore, "commitTeamJoin", async () => { throw new Error("public write unavailable"); });
  const proof = await f.auth.issueSetupProof();
  await assert.rejects(f.auth.setup({ ...ownerInput, proof: proof.token }), /public write unavailable/);
  assert.equal((await f.auth.status(f.auth.headers())).value.setupRequired, true);
  const originalUser = (await f.privateStore.teamAuth.bootstrap())!.userId;
  failure.mock.restore();
  const loseAck = t.mock.method(f.publicStore, "commitTeamJoin", async (request: TeamJoinRequest) => { await original(request); throw new Error("lost membership acknowledgement"); });
  const fresh = await f.auth.issueSetupProof();
  await assert.rejects(f.auth.setup({ ...ownerInput, email: "other@example.com", proof: fresh.token }), code("conflict"));
  await assert.rejects(f.auth.setup({ ...ownerInput, proof: fresh.token }), /lost membership acknowledgement/);
  loseAck.mock.restore();
  const resumed = await f.auth.setup({ ...ownerInput, proof: (await f.auth.issueSetupProof()).token });
  assert.equal((await f.privateStore.teamAuth.bootstrap())!.userId, originalUser);
  assert.equal((await f.publicStore.listWorkspaceMembers(resumed.value.workspace.id)).length, 1);
  assert.equal((await f.auth.status(f.auth.headers(cookie(resumed)))).value.setupRequired, false);
});

test("auth configuration requires TLS outside loopback and secrets remain installation-specific", async t => {
  const f = await teamFixture(t);
  assert.throws(() => new TeamAuth({ ...f.auth.options, origin: "http://public.example" }), /HTTPS origin/);
  assert.throws(() => new TeamAuth({ ...f.auth.options, secret: "short" }), /private stable secret/);
  const owner = await f.bootstrap();
  const other = new TeamAuth({ ...f.auth.options, origin: "https://crew.example" });
  const secure = await other.signIn(ownerInput);
  assert.ok(secure.setCookies.some(value => /; Secure/i.test(value)));
  const wrongSecret = new TeamAuth({ ...f.auth.options, secret: "another private stable secret 123456789" });
  assert.equal((await wrongSecret.status(wrongSecret.headers(cookie(owner)))).value.session, null);
});
