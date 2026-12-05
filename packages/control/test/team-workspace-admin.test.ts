import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { ConversationService, InMemoryConversationStorage } from "@minu/channels-core";
import { cookie, ownerInput, requestHeaders, teamFixture } from "./team-access-fixture.ts";
import { deferred } from "./hosted-http-fixture.ts";

async function fixture(t: Parameters<typeof teamFixture>[0]) {
  const f = await teamFixture(t), owner = await f.bootstrap(), workspaceId = owner.value.workspace.id;
  const ownerHeaders = new Headers(requestHeaders(owner.value.session, cookie(owner), f.auth.origin));
  const invitation = await f.membership.create(ownerHeaders, workspaceId, { requestId: randomUUID(), role: "member" });
  const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("invite")!;
  const member = await f.auth.register({ token, accountName: "member", displayName: "Member", password: "member account password" });
  const memberHeaders = new Headers(requestHeaders(member.value.session, cookie(member), f.auth.origin));
  await f.membership.accept(memberHeaders, token);
  const ownerId = owner.value.session.principal.identityId, memberId = member.value.session.principal.identityId;
  const expected = async () => { const row = (await f.publicStore.getWorkspaceMember(workspaceId, memberId))!; return { expectedRole: row.accessRole as "admin" | "member", expectedUpdatedAt: row.updatedAt }; };
  return { ...f, owner, workspaceId, ownerHeaders, member, memberHeaders, ownerId, memberId, expected };
}

test("memory and SQLite Team role operations preserve fields and atomically transfer active ownership", async t => {
  const f = await teamFixture(t);
  for (const storage of [new InMemoryConversationStorage(), f.publicStore]) {
    const service = new ConversationService(storage), owner = await service.createIdentity({ type: "human", displayName: "Owner" }), target = await service.createIdentity({ type: "human", displayName: "Target" });
    const workspace = await service.createWorkspace({ slug: `role-${owner.id.slice(-12)}`, name: "Roles" });
    await service.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
    await service.addWorkspaceMember(workspace.id, { identityId: target.id, mentionHandle: "target", accessRole: "member", roleLabel: "Engineer" });
    const initial = (await storage.getWorkspaceMember(workspace.id, target.id))!;
    const input = { workspaceId: workspace.id, actorIdentityId: owner.id, targetIdentityId: target.id, expectedRole: "member" as const, expectedUpdatedAt: initial.updatedAt, action: "admin" as const };
    await service.changeTeamWorkspaceRole(input);
    assert.equal((await storage.getWorkspaceMember(workspace.id, target.id))?.roleLabel, "Engineer");
    await assert.rejects(service.changeTeamWorkspaceRole(input), /refresh/);
    const promoted = (await storage.getWorkspaceMember(workspace.id, target.id))!;
    await assert.rejects(service.changeTeamWorkspaceRole({ ...input, expectedRole: "admin", expectedUpdatedAt: promoted.updatedAt, action: "transfer" }, async () => { throw new Error("admission denied"); }));
    assert.equal((await storage.getWorkspaceMember(workspace.id, owner.id))?.accessRole, "owner");
    assert.equal((await storage.getWorkspaceMember(workspace.id, target.id))?.accessRole, "admin");
    await service.changeTeamWorkspaceRole({ ...input, expectedRole: "admin", expectedUpdatedAt: promoted.updatedAt, action: "transfer" });
    assert.equal((await storage.getWorkspaceMember(workspace.id, owner.id))?.accessRole, "admin");
    assert.equal((await storage.getWorkspaceMember(workspace.id, target.id))?.accessRole, "owner");
    assert.equal((await storage.listWorkspaceMembers(workspace.id)).filter(row => row.status === "active" && row.accessRole === "owner").length, 1);
  }
});

test("SQLite transfer rolls back target promotion when actor downgrade fails", async t => {
  const f = await fixture(t), client = Reflect.get(f.publicStore, "client") as { execute(sql: string): Promise<unknown> };
  // Controlled fixture-only trigger fails the second write of the atomic transfer.
  await client.execute(`CREATE TRIGGER deny_actor_downgrade BEFORE UPDATE OF access_role ON workspace_members WHEN OLD.access_role = 'owner' AND NEW.access_role = 'admin' BEGIN SELECT RAISE(ABORT, 'controlled transfer failure'); END`);
  await assert.rejects(f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, await f.expected(), true));
  assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.memberId))?.accessRole, "member");
  assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.ownerId))?.accessRole, "owner");
});

test("real Team roles require current owner and fresh target snapshot; former owner loses owner powers", async t => {
  const f = await fixture(t), initial = await f.expected();
  await assert.rejects(f.membership.changeRole(f.memberHeaders, f.workspaceId, f.ownerId, { ...initial, role: "admin" }));
  await f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, { ...initial, role: "admin" });
  await assert.rejects(f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, { ...initial, role: "member" }), /Refresh/);
  await f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, { ...await f.expected(), role: "member" });
  await f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, await f.expected(), true);
  assert.equal((await f.membership.members(f.ownerHeaders, f.workspaceId)).role, "admin");
  await assert.rejects(f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, { ...initial, role: "member" }));
  const oldOwner = (await f.publicStore.getWorkspaceMember(f.workspaceId, f.ownerId))!;
  await f.membership.changeRole(f.memberHeaders, f.workspaceId, f.ownerId, { expectedRole: "admin", expectedUpdatedAt: oldOwner.updatedAt, role: "member" });
});

test("disabled Team account and concurrently removed public target cannot receive ownership", async t => {
  for (const boundary of ["private-account", "public-membership", "public-identity"] as const) {
    const f = await fixture(t), input = await f.expected();
    if (boundary === "private-account") await f.privateStore.accountPrincipals.setAccountStatus(f.member.value.session.principal.accountId, "disabled");
    else {
      const original = f.publicStore.changeTeamWorkspaceRole.bind(f.publicStore);
      t.mock.method(f.publicStore, "changeTeamWorkspaceRole", async (...args: Parameters<typeof original>) => {
        if (boundary === "public-identity") await f.publicStore.updateIdentity({ ...(await f.publicStore.getIdentity(f.memberId))!, status: "disabled" });
        else await new ConversationService(f.publicStore).updateWorkspaceMember(f.workspaceId, f.memberId, { actorIdentityId: f.ownerId, status: "disabled" });
        return original(...args);
      });
    }
    await assert.rejects(f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, input, true));
    assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.ownerId))?.accessRole, "owner");
    assert.notEqual((await f.publicStore.getWorkspaceMember(f.workspaceId, f.memberId))?.accessRole, "owner");
  }
});

test("original session substitution and expiry at actual public admission deny transfer", async t => {
  const f = await fixture(t), pin = await f.auth.resolver.authenticate(f.ownerHeaders), again = await f.auth.signIn(ownerInput);
  const switched = new Headers(requestHeaders(again.value.session, cookie(again), f.auth.origin));
  await assert.rejects(f.membership.changeRole(switched, f.workspaceId, f.memberId, await f.expected(), true, pin));
  const original = f.publicStore.changeTeamWorkspaceRole.bind(f.publicStore), now = Date.now;
  const clock = t.mock.method(Date, "now", now);
  t.mock.method(f.publicStore, "changeTeamWorkspaceRole", (...[input, beforeCommit]: Parameters<typeof original>) => original(input, async () => {
    clock.mock.mockImplementation(() => now() + 31 * 24 * 60 * 60_000);
    try { await beforeCommit?.(); } finally { clock.mock.restore(); }
  }));
  await assert.rejects(f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, await f.expected(), true));
  assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.ownerId))?.accessRole, "owner");
  assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.memberId))?.accessRole, "member");
});

test("logout waits for admitted role work and prevents a later owner mutation", { timeout: 10_000 }, async t => {
  const f = await fixture(t), entered = deferred(), resume = deferred(), original = f.publicStore.changeTeamWorkspaceRole.bind(f.publicStore);
  t.mock.method(f.publicStore, "changeTeamWorkspaceRole", async (...args: Parameters<typeof original>) => { entered.release(); await resume.promise; return original(...args); });
  const change = f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, { ...await f.expected(), role: "admin" });
  let logout: ReturnType<typeof f.auth.signOut> | undefined;
  try { await entered.promise; logout = f.auth.signOut(f.ownerHeaders); } finally { resume.release(); }
  await change; await logout;
  assert.equal((await f.publicStore.getWorkspaceMember(f.workspaceId, f.memberId))?.accessRole, "admin");
  assert.equal((await f.auth.status(f.ownerHeaders)).value.session, null);
  await assert.rejects(f.membership.changeRole(f.ownerHeaders, f.workspaceId, f.memberId, { ...await f.expected(), role: "member" }));
});

test("workspace roster disambiguates duplicate display names using immutable account names only", async t => {
  const f = await fixture(t);
  await new ConversationService(f.publicStore).projectHumanDisplayName(f.ownerId, "Alex");
  await new ConversationService(f.publicStore).projectHumanDisplayName(f.memberId, "Alex");
  const result = await f.membership.members(f.ownerHeaders, f.workspaceId);
  assert.deepEqual(result.members.map(member => [member.displayName, member.accountName]).sort(), [["Alex", "member"], ["Alex", "owner"]]);
  assert.ok(!JSON.stringify(result).includes("@minucrew.invalid"));
});
