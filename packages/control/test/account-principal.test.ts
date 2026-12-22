import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountResourceReader, AccountSessionVerifier, Identity, VerifiedAccountSession, Workspace, WorkspaceMember } from "@minu/channels-core";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { AccountAccessError, AccountPrincipalResolver } from "../src/account-principal.ts";

const timestamp = "2026-12-01T00:00:00.000Z";
const human = (id: string): Identity => ({ id, type: "human", status: "active", createdAt: timestamp, updatedAt: timestamp });
const member = (workspaceId: string, identityId: string, accessRole: WorkspaceMember["accessRole"]): WorkspaceMember => ({ workspaceId, identityId,
  accessRole, mentionHandle: identityId, status: "active", joinedAt: timestamp, updatedAt: timestamp });
const denied = (code: AccountAccessError["code"]) => (error: unknown) => error instanceof AccountAccessError && error.code === code;

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "crew-account-boundary-"));
  const store = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "private.db")) });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  let now = Date.parse(timestamp);
  const identities = new Map(["alice", "bob"].map(id => [id, human(id)]));
  const workspaces = new Map<string, Workspace>(["a", "b"].map(id => [id, { id, slug: id, name: id, status: "active", createdAt: timestamp, updatedAt: timestamp }]));
  const memberships = new Map<string, WorkspaceMember>([
    ["a:alice", member("a", "alice", "owner")], ["a:bob", member("a", "bob", "member")], ["b:bob", member("b", "bob", "owner")],
  ]);
  const resources: AccountResourceReader = {
    async getIdentity(id) { return identities.get(id); },
    async getWorkspace(id) { return workspaces.get(id); },
    async getWorkspaceMember(workspaceId, identityId) { return memberships.get(`${workspaceId}:${identityId}`); },
  };
  const sessions = new Map<string, VerifiedAccountSession>(["alice", "bob"].map(id => [id, { providerId: "email", subject: `subject-${id}`, sessionId: `session-${id}`, expiresAt: new Date(now + 60_000).toISOString() }]));
  const verifier: AccountSessionVerifier = { async verifySession(headers) { return sessions.get(headers.get("cookie") ?? ""); } };
  const resolver = new AccountPrincipalResolver({ storage: store.accountPrincipals, sessions: verifier, resources, now: () => now });
  for (const id of ["alice", "bob"]) await resolver.bindAccount({ providerId: "email", subject: `subject-${id}`, identityId: id });
  const headers = (id = "alice") => new Headers({ cookie: id });
  return { store, resolver, resources, identities, memberships, workspaces, sessions, verifier, headers, advance: (ms: number) => { now += ms; } };
}

test("two accounts retain distinct server authors and current roles across two workspaces", async t => {
  const f = await fixture(t);
  const alice = await f.resolver.requireWorkspaceAccess({ headers: f.headers(), workspaceId: "a", action: "participate" });
  const bob = await f.resolver.requireWorkspaceAccess({ headers: f.headers("bob"), workspaceId: "a", action: "participate" });
  assert.equal(alice.principal.identityId, "alice"); assert.equal(bob.principal.identityId, "bob");
  assert.notEqual(alice.principal.accountId, bob.principal.accountId);
  assert.equal(alice.principal.serviceId, bob.principal.serviceId);
  assert.equal(alice.role, "owner"); assert.equal(bob.role, "member");
  assert.equal((await f.resolver.requireWorkspaceAccess({ headers: f.headers("bob"), workspaceId: "b", action: "manage-members" })).role, "owner");
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers: f.headers(), workspaceId: "b", action: "read" }), denied("forbidden"));
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers: f.headers("bob"), workspaceId: "a", action: "manage-members" }), denied("forbidden"));
  assert.deepEqual(Object.keys(bob.principal).sort(), ["accountId", "identityId", "kind", "serviceId"]);
  assert.ok(!JSON.stringify(bob).includes("subject-bob"));
});

test("actor, role, account and endpoint claims never replace verified account authority", async t => {
  const f = await fixture(t);
  const headers = f.headers("bob");
  headers.set("x-minu-actor-id", "alice"); headers.set("x-minu-role", "owner"); headers.set("x-minu-account-id", "alice"); headers.set("host", "another.example");
  const access = await f.resolver.requireWorkspaceAccess({ headers, workspaceId: "a", action: "read" });
  assert.equal(access.principal.identityId, "bob"); assert.equal(access.role, "member");
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers, workspaceId: "a", action: "participate", actorIdentityId: "alice" }), denied("forbidden"));
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers, workspaceId: "a", action: "read", serviceId: "foreign-service" }), denied("forbidden"));
  assert.equal((await f.resolver.requireWorkspaceAccess({ headers, workspaceId: "a", action: "read", serviceId: access.principal.serviceId, actorIdentityId: "bob" })).principal.identityId, "bob");
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers, workspaceId: "a", action: "execute" as never }), denied("forbidden"));
  headers.delete("cookie");
  await assert.rejects(f.resolver.authenticate(headers), denied("unauthenticated"));
});

test("current membership, human/account status and verified session revocation are rechecked", async t => {
  const f = await fixture(t); const request = { headers: f.headers("bob"), workspaceId: "a", action: "read" as const };
  const access = await f.resolver.requireWorkspaceAccess(request);
  f.memberships.set("a:bob", { ...f.memberships.get("a:bob")!, status: "disabled" });
  await assert.rejects(f.resolver.requireWorkspaceAccess(request), denied("forbidden"));
  f.memberships.set("a:bob", member("a", "bob", "admin"));
  assert.equal((await f.resolver.requireWorkspaceAccess({ ...request, action: "manage-members" })).role, "admin");
  f.memberships.set("a:bob", member("a", "bob", "member"));
  await assert.rejects(f.resolver.requireWorkspaceAccess({ ...request, action: "manage-members" }), denied("forbidden"));
  f.identities.set("bob", { ...human("bob"), status: "disabled" });
  await assert.rejects(f.resolver.authenticate(request.headers), denied("unauthenticated"));
  f.identities.set("bob", human("bob"));
  await f.store.accountPrincipals.setAccountStatus(access.principal.accountId, "disabled");
  await assert.rejects(f.resolver.authenticate(request.headers), denied("unauthenticated"));
  await f.store.accountPrincipals.setAccountStatus(access.principal.accountId, "active");
  f.sessions.delete("bob");
  await assert.rejects(f.resolver.authenticate(request.headers), denied("unauthenticated"));
});

test("unmapped, expired, malformed and nonhuman sessions cannot become a local-owner fallback", async t => {
  const f = await fixture(t); const original = f.sessions.get("alice")!;
  for (const extra of [{ subject: "unmapped" }, { providerId: "foreign-provider" }, { expiresAt: timestamp }, { expiresAt: "not-a-date" }, { sessionId: "" }]) {
    f.sessions.set("alice", { ...original, ...extra });
    await assert.rejects(f.resolver.authenticate(f.headers()), denied("unauthenticated"));
  }
  f.sessions.set("alice", original);
  f.identities.set("alice", { ...human("alice"), type: "agent" });
  await assert.rejects(f.resolver.authenticate(f.headers()), denied("unauthenticated"));
  await assert.rejects(f.resolver.bindAccount({ providerId: "email", subject: "agent", identityId: "alice" }), denied("forbidden"));
  f.identities.set("alice", human("alice"));
  f.workspaces.set("a", { ...f.workspaces.get("a")!, status: "archived" });
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers: f.headers(), workspaceId: "a", action: "read" }), denied("forbidden"));
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers: f.headers(), workspaceId: "missing", action: "read" }), denied("forbidden"));
});

test("expiry during awaited identity or membership lookup rejects admission; infrastructure failures are safe", async t => {
  const f = await fixture(t);
  const getIdentity = f.resources.getIdentity;
  f.resources.getIdentity = async id => { f.advance(60_001); return getIdentity(id); };
  await assert.rejects(f.resolver.authenticate(f.headers()), denied("unauthenticated"));
  f.resources.getIdentity = getIdentity;
  const session = f.sessions.get("alice")!;
  f.sessions.set("alice", { ...session, expiresAt: "2027-01-01T00:00:00.000Z" });
  const getMember = f.resources.getWorkspaceMember;
  f.resources.getWorkspaceMember = async (workspaceId, identityId) => { f.advance(40 * 24 * 60 * 60_000); return getMember(workspaceId, identityId); };
  await assert.rejects(f.resolver.requireWorkspaceAccess({ headers: f.headers(), workspaceId: "a", action: "read" }), denied("unauthenticated"));
  f.resources.getWorkspaceMember = getMember;
  f.verifier.verifySession = async () => { throw new Error("PRIVATE_COOKIE_SECRET"); };
  await assert.rejects(f.resolver.authenticate(f.headers()), error => denied("unavailable")(error) && !String(error).includes("PRIVATE_COOKIE_SECRET"));
});
