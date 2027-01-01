import assert from "node:assert/strict";
import test from "node:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { InMemoryConversationStorage, TeamJoinError, type ConversationStorage, type TeamJoinStorage, type TeamJoinRequest, type WorkspaceMember } from "@minu/channels-core";
import { defaultConversationMigrationsFolder, DrizzleLibSqlConversationStorage } from "../src/storage.ts";
const timestamp = "2026-12-01T00:00:00.000Z";
const member = (identityId: string, accessRole: WorkspaceMember["accessRole"] = "member"): WorkspaceMember => ({ workspaceId: "workspace", identityId, mentionHandle: `u_${identityId}`, accessRole, status: "active", joinedAt: timestamp, updatedAt: timestamp });
async function seed(store: ConversationStorage) {
  for (const id of ["owner", "admin", "human", "other", "peeradmin"]) await store.createIdentity({ id, type: "human", status: "active", createdAt: timestamp, updatedAt: timestamp });
  await store.createWorkspace({ id: "workspace", slug: "workspace", name: "Workspace", status: "active", createdAt: timestamp, updatedAt: timestamp });
  await store.addWorkspaceMember(member("owner", "owner")); await store.addWorkspaceMember(member("admin", "admin"));
}
function request(identityId = "human") { return { id: `invite-${identityId}`, issuerIdentityId: "owner", member: member(identityId), expiresAt: new Date(Date.now() + 60_000).toISOString() } satisfies TeamJoinRequest; }

for (const kind of ["memory", "sqlite"] as const) {
  test(`${kind}: atomic join receipts preserve roles and never regrant removed membership`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "crew-team-join-"));
    const store = kind === "memory" ? new InMemoryConversationStorage() : await DrizzleLibSqlConversationStorage.open({ url: `file:${join(directory, "public.db")}` });
    t.after(async () => { if (store instanceof DrizzleLibSqlConversationStorage) await store.close(); await rm(directory, { recursive: true, force: true }); });
    await seed(store);
    const first = request();
    for (const expiresAt of [undefined, "invalid", new Date(0).toISOString()]) {
      await assert.rejects(store.commitTeamJoin({ ...first, expiresAt } as TeamJoinRequest),
        error => error instanceof TeamJoinError && error.code === "expired");
    }
    assert.equal((await store.commitTeamJoin(first)).state, "joined");
    assert.equal((await store.commitTeamJoin(first)).state, "already-joined");
    const human = (await store.getWorkspaceMember("workspace", "human"))!;
    await store.updateWorkspaceMember({ ...human, status: "disabled", updatedAt: "2026-12-01T00:00:01.000Z" }, { id: "human", type: "human", status: "disabled" }, human.updatedAt, undefined, "owner");
    assert.equal((await store.commitTeamJoin(first)).state, "removed");
    await assert.rejects(store.commitTeamJoin({ ...first, id: "new-invite" }), TeamJoinError);
    assert.equal((await store.getWorkspaceMember("workspace", "human"))?.status, "disabled");
    const existingAdmin = request("admin");
    assert.equal((await store.commitTeamJoin(existingAdmin)).member?.accessRole, "admin", "member invite cannot downgrade an existing admin");
    await assert.rejects(store.commitTeamJoin({ ...request("other"), member: { ...member("other"), mentionHandle: "channel" } }), TeamJoinError);
    await assert.rejects(store.commitTeamJoin({ ...request("other"), issuerIdentityId: "human" }), TeamJoinError);
    await assert.rejects(store.updateWorkspaceMember({ ...member("owner", "owner"), status: "disabled" }, { id: "owner", type: "human", status: "disabled" }, timestamp, undefined, "owner"), TeamJoinError);
    await assert.rejects(store.updateWorkspaceMember({ ...member("admin", "admin"), status: "disabled" }, { id: "admin", type: "human", status: "disabled" }, timestamp, undefined, "admin"), TeamJoinError);
    await store.addWorkspaceMember(member("peeradmin","admin"));
    await assert.rejects(store.updateWorkspaceMember({...member("peeradmin","admin"),status:"disabled"},{id:"peeradmin",type:"human",status:"disabled"},timestamp,undefined,"admin"),TeamJoinError);
    await store.createIdentity({id:"agent",type:"agent",status:"active",createdAt:timestamp,updatedAt:timestamp});
    await store.addWorkspaceMember(member("agent"));
    const approved=await store.updateWorkspaceMember({...member("agent"),manageChannels:true,updatedAt:"2026-12-01T00:00:02.000Z"},{id:"agent",type:"agent",status:"active"},timestamp,"admin");
    assert.equal(approved?.member.manageChannels,true,"approval admits an active agent independently of Team removal policy");
    assert.equal(await store.changeTeamWorkspaceRole({workspaceId:"workspace",actorIdentityId:"owner",targetIdentityId:"admin",action:"member",expectedRole:"admin",expectedUpdatedAt:timestamp}),true);
    await assert.rejects(store.updateWorkspaceMember({...approved!.member,manageChannels:false},{id:"agent",type:"agent",status:"active"},approved!.member.updatedAt,"admin"),/Approval administrator unavailable/);
    assert.equal((await store.getWorkspaceMember("workspace","agent"))?.manageChannels,true);

  });
}

test("SQL receipt failure rolls membership back; retry commits one grant and receipt", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-team-join-atomic-")), url = `file:${join(directory, "public.db")}`;
  const store = await DrizzleLibSqlConversationStorage.open({ url }), client = createClient({ url });
  t.after(async () => { client.close(); await store.close(); await rm(directory, { recursive: true, force: true }); });
  await seed(store);
  await client.execute("CREATE TRIGGER fail_team_receipt BEFORE INSERT ON team_join_receipts BEGIN SELECT RAISE(ABORT, 'receipt write failed'); END");
  const first = request();
  await assert.rejects(store.commitTeamJoin(first), error => error instanceof Error && String(error.cause).includes("receipt write failed"));
  assert.equal(await store.getWorkspaceMember("workspace", "human"), undefined);
  await client.execute("DROP TRIGGER fail_team_receipt");
  assert.equal((await store.commitTeamJoin(first)).state, "joined");
  assert.equal((await store.commitTeamJoin(first)).state, "already-joined");
  assert.equal((await client.execute("SELECT count(*) AS n FROM team_join_receipts")).rows[0]!.n, 1);
});


test("0024 upgrades released 0023 autonomy state, preserves members and reopens durable join receipts", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-team-join-upgrade-")), migrations = defaultConversationMigrationsFolder(), oldMigrations = join(directory, "released");
  await mkdir(join(oldMigrations, "meta"), { recursive: true });
  const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }>; [key: string]: unknown };
  const entries = journal.entries.filter(entry => entry.idx <= 23);
  for (const entry of entries) await copyFile(join(migrations, `${entry.tag}.sql`), join(oldMigrations, `${entry.tag}.sql`));
  await writeFile(join(oldMigrations, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  const url = `file:${join(directory, "public.db")}`;
  let store = await DrizzleLibSqlConversationStorage.open({ url, migrationsFolder: oldMigrations });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  await seed(store);
  await store.createIdentity({id:"agent",type:"agent",status:"active",createdAt:timestamp,updatedAt:timestamp});
  await store.addWorkspaceMember({...member("agent"),manageChannels:true});
  const before = await store.listWorkspaceMembers("workspace");
  await store.close(); store = await DrizzleLibSqlConversationStorage.open({ url });
  assert.deepEqual(await store.listWorkspaceMembers("workspace"), before);
  assert.equal((await store.getWorkspaceMember("workspace","agent"))?.manageChannels,true);
  const grant = request();
  assert.equal((await store.commitTeamJoin(grant)).state, "joined");
  await store.close(); store = await DrizzleLibSqlConversationStorage.open({ url });
  assert.equal((await store.commitTeamJoin(grant)).state, "already-joined");
  assert.equal((await store.getWorkspaceMember("workspace", "human"))?.accessRole, "member");
});
