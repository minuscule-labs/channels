import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AccountResourceReader, ConversationMetadata, Identity, VerifiedAccountSession, Workspace, WorkspaceMember,
} from "@minu/channels-core";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { AccountAccessError, AccountPrincipalResolver } from "../src/account-principal.ts";
import { HostedAuthorization, type HostedConversationReader } from "../src/hosted-authorization.ts";

const timestamp = "2026-12-02T00:00:00.000Z";
const denied = (code: AccountAccessError["code"]) => (error: unknown) => error instanceof AccountAccessError && error.code === code;
const human = (id: string): Identity => ({ id, type: "human", status: "active", createdAt: timestamp, updatedAt: timestamp });
const member = (workspaceId: string, identityId: string): WorkspaceMember => ({ workspaceId, identityId,
  accessRole: "member", status: "active", mentionHandle: identityId, joinedAt: timestamp, updatedAt: timestamp });
const conversation = (id: string, workspaceId: string): ConversationMetadata => ({ id, workspaceId, name: id,
  participants: [{ id: "alice", type: "human", status: "active" }], rosterRevision: 1, createdAt: timestamp });

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "crew-hosted-policy-"));
  const store = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "private.db")) });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  let now = Date.parse(timestamp);
  const identities = new Map(["alice", "bob"].map(id => [id, human(id)]));
  const workspaces = new Map<string, Workspace>(["a", "b"].map(id => [id, { id, slug: id, name: id, status: "active", createdAt: timestamp, updatedAt: timestamp }]));
  const memberships = new Map([["a:alice", member("a", "alice")], ["a:bob", member("a", "bob")], ["b:bob", member("b", "bob")]]);
  const resources: AccountResourceReader = {
    async getIdentity(id) { return identities.get(id); },
    async getWorkspace(id) { return workspaces.get(id); },
    async getWorkspaceMember(workspaceId, identityId) { return memberships.get(`${workspaceId}:${identityId}`); },
  };
  const sessions = new Map<string, VerifiedAccountSession>(["alice", "bob"].map(id => [id, { providerId: "password", subject: `subject-${id}`,
    sessionId: `session-${id}`, expiresAt: new Date(now + 60_000).toISOString() }]));
  const resolver = new AccountPrincipalResolver({ storage: store.accountPrincipals, resources,
    sessions: { async verifySession(headers) { return sessions.get(headers.get("cookie") ?? ""); } }, now: () => now });
  for (const id of ["alice", "bob"]) await resolver.bindAccount({ providerId: "password", subject: `subject-${id}`, identityId: id });
  const conversations = new Map([conversation("ca", "a"), conversation("cb", "b")].map(c => [c.id, c]));
  const reader: HostedConversationReader = { async getConversationMetadata(id) { return conversations.get(id); } };
  const policy = new HostedAuthorization({ resolver, resources: reader });
  const headers = async (id = "alice") => {
    const p = (await resolver.authenticate(new Headers({ cookie: id }))).principal;
    return new Headers({ cookie: id, "x-minu-team-account": p.accountId, "x-minu-team-service": p.serviceId });
  };
  return { store, policy, resolver, resources, reader, identities, memberships, workspaces, conversations, sessions, headers,
    advance: (ms: number) => { now += ms; } };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

test("request scopes require expected account/service and snapshot caller-owned credentials", async t => {
  const f = await fixture(t), headers = await f.headers();
  const request = await f.policy.authenticate(headers);
  headers.set("cookie", "bob"); headers.set("x-minu-team-account", "changed");
  assert.equal((await (await request.workspace("a", "read")).check()).principal.identityId, "alice");
  assert.ok(Object.isFrozen(request)); assert.ok(Object.isFrozen(request.principal));
  for (const field of ["x-minu-team-account", "x-minu-team-service"]) {
    const mismatch = await f.headers(); mismatch.set(field, "wrong");
    await assert.rejects(f.policy.authenticate(mismatch), denied("unauthenticated"));
    mismatch.delete(field);
    await assert.rejects(f.policy.authenticate(mismatch), denied("unauthenticated"));
  }
  await assert.rejects(f.policy.authenticate(new Headers({ authorization: "Bearer internal-or-local-token" })), denied("unauthenticated"));
});

test("resource guards pin their target and derive actual conversation workspace rather than caller claims", async t => {
  const f = await fixture(t), request = await f.policy.authenticate(await f.headers());
  const guard = await request.conversation("ca", "read");
  assert.equal(guard.workspaceId, "a"); assert.equal(guard.conversationId, "ca");
  assert.ok(Object.isFrozen(guard));
  assert.throws(() => { (guard as { workspaceId: string }).workspaceId = "b"; }, TypeError);
  assert.throws(() => { (guard as { check: typeof guard.check }).check = async () => { throw new Error("bypass"); }; }, TypeError);
  await assert.rejects(request.workspace("b", "read"), denied("forbidden"));
  await assert.rejects(request.conversation("cb", "read"), denied("forbidden"));
  // Even if Alice gains B access, an A guard cannot silently change its resource binding.
  f.memberships.set("b:alice", member("b", "alice"));
  f.conversations.set("ca", conversation("ca", "b"));
  await assert.rejects(guard.check(), denied("forbidden"));
  assert.equal((await request.conversation("cb", "read")).workspaceId, "b");
});

test("workspace-visible reads do not confer participant writes or unsupported native actions", async t => {
  const f = await fixture(t), bob = await f.policy.authenticate(await f.headers("bob"));
  assert.equal((await bob.conversation("ca", "read")).principal.identityId, "bob");
  await assert.rejects(bob.conversation("ca", "participate"), denied("forbidden"));
  const alice = await f.policy.authenticate(await f.headers()), guard = await alice.conversation("ca", "participate");
  f.conversations.get("ca")!.participants[0]!.status = "disabled";
  await assert.rejects(guard.check(), denied("forbidden"));
  f.conversations.get("ca")!.participants[0] = { id: "alice", type: "agent", status: "active" };
  await assert.rejects(alice.conversation("ca", "participate"), denied("forbidden"));
  for (const action of ["execute", "manage-members", "configure", ""]) {
    await assert.rejects(alice.workspace("a", action as never), denied("forbidden"));
    await assert.rejects(alice.conversation("ca", action as never), denied("forbidden"));
  }
});

test("guards reject removed members, disabled humans/accounts, expired and switched sessions", async t => {
  const f = await fixture(t), request = await f.policy.authenticate(await f.headers()), guard = await request.workspace("a", "read");
  f.memberships.delete("a:alice"); await assert.rejects(guard.check(), denied("forbidden"));
  f.memberships.set("a:alice", member("a", "alice"));
  f.identities.set("alice", { ...human("alice"), status: "disabled" });
  await assert.rejects(guard.check(), denied("unauthenticated")); f.identities.set("alice", human("alice"));
  await f.store.accountPrincipals.setAccountStatus(request.principal.accountId, "disabled");
  await assert.rejects(guard.check(), denied("unauthenticated"));
  await f.store.accountPrincipals.setAccountStatus(request.principal.accountId, "active");
  const original = f.sessions.get("alice")!;
  f.sessions.set("alice", { ...original, sessionId: "renewed-different-session" });
  await assert.rejects(guard.check(), denied("unauthenticated"));
  f.sessions.set("alice", f.sessions.get("bob")!);
  await assert.rejects(guard.check(), error => error instanceof AccountAccessError);
  f.sessions.set("alice", original); f.advance(60_001);
  await assert.rejects(guard.check(), denied("unauthenticated"));
});

test("current authorization is checked again after blocked metadata I/O", async t => {
  for (const revoke of ["session", "account", "member"] as const) {
    const f = await fixture(t), request = await f.policy.authenticate(await f.headers());
    const entered = deferred(), resume = deferred();
    f.reader.getConversationMetadata = async id => { entered.release(); await resume.promise; return f.conversations.get(id); };
    const pending = request.conversation("ca", "read");
    await entered.promise;
    if (revoke === "session") f.sessions.delete("alice");
    if (revoke === "account") await f.store.accountPrincipals.setAccountStatus(request.principal.accountId, "disabled");
    if (revoke === "member") f.memberships.delete("a:alice");
    resume.release();
    await assert.rejects(pending, denied(revoke === "member" ? "forbidden" : "unauthenticated"));
  }
});

test("resource rereads and live-reference checks reject membership-roster changes during awaited authorization", async t => {
  const f = await fixture(t), request = await f.policy.authenticate(await f.headers());
  let reads = 0;
  const getMember = f.resources.getWorkspaceMember;
  f.resources.getWorkspaceMember = async (workspaceId, identityId) => {
    if (++reads === 2) f.conversations.get("ca")!.participants[0]!.status = "disabled";
    return getMember(workspaceId, identityId);
  };
  await assert.rejects(request.conversation("ca", "participate"), denied("forbidden"));
  reads = 0; f.conversations.set("ca", conversation("ca", "a"));
  f.resources.getWorkspaceMember = async (workspaceId, identityId) => {
    if (++reads === 1) f.conversations.set("ca", conversation("ca", "b"));
    return getMember(workspaceId, identityId);
  };
  await assert.rejects(request.conversation("ca", "read"), denied("forbidden"));
});

test("missing, malformed, pending-deletion resources deny and resource failures are sanitized", async t => {
  const f = await fixture(t), request = await f.policy.authenticate(await f.headers());
  await assert.rejects(request.conversation("missing", "read"), denied("forbidden"));
  for (const change of [{ deletionPending: true }, { id: "other" }, { workspaceId: "" }, { participants: null },
    { participants: [{ id: "alice", type: "human", status: "unknown" }] }]) {
    f.conversations.set("ca", { ...conversation("ca", "a"), ...change } as ConversationMetadata);
    await assert.rejects(request.conversation("ca", "read"), denied("forbidden"));
  }
  f.reader.getConversationMetadata = async () => { throw new Error("PRIVATE_DATABASE_CREDENTIAL"); };
  await assert.rejects(request.conversation("ca", "read"), error => denied("unavailable")(error) && !String(error).includes("PRIVATE_DATABASE_CREDENTIAL"));
});


test("session revocation during awaited membership lookup cannot return stale account authority", async t => {
  const f = await fixture(t), request = await f.policy.authenticate(await f.headers());
  const getMember = f.resources.getWorkspaceMember;
  f.resources.getWorkspaceMember = async (workspaceId, identityId) => {
    const result = await getMember(workspaceId, identityId);
    f.sessions.delete("alice");
    return result;
  };
  await assert.rejects(request.workspace("a", "read"), denied("unauthenticated"));
});
