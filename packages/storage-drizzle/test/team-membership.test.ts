import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { InMemoryConversationStorage, TeamJoinError, type ConversationStorage, type TeamJoinStorage, type TeamJoinRequest, type WorkspaceMember } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";
const timestamp = "2026-12-01T00:00:00.000Z";
const member = (identityId: string, accessRole: WorkspaceMember["accessRole"] = "member"): WorkspaceMember => ({ workspaceId: "workspace", identityId, mentionHandle: `u_${identityId}`, accessRole, status: "active", joinedAt: timestamp, updatedAt: timestamp });
async function seed(store: ConversationStorage) {
  for (const id of ["owner", "admin", "human", "other"]) await store.createIdentity({ id, type: "human", status: "active", createdAt: timestamp, updatedAt: timestamp });
  await store.createWorkspace({ id: "workspace", slug: "workspace", name: "Workspace", status: "active", createdAt: timestamp, updatedAt: timestamp });
  await store.addWorkspaceMember(member("owner", "owner")); await store.addWorkspaceMember(member("admin", "admin"));
}
function request(identityId = "human"): TeamJoinRequest { return { id: `invite-${identityId}`, issuerIdentityId: "owner", member: member(identityId), expiresAt: new Date(Date.now() + 60_000).toISOString() }; }

for (const kind of ["memory", "sqlite"] as const) {
  test(`${kind}: atomic join receipts preserve roles and never regrant removed membership`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "crew-team-join-"));
    const store = kind === "memory" ? new InMemoryConversationStorage() : await DrizzleLibSqlConversationStorage.open({ url: `file:${join(directory, "public.db")}` });
    t.after(async () => { if (store instanceof DrizzleLibSqlConversationStorage) await store.close(); await rm(directory, { recursive: true, force: true }); });
    await seed(store);
    const first = request(); assert.equal((await store.commitTeamJoin(first)).state, "joined");
    assert.equal((await store.commitTeamJoin(first)).state, "already-joined");
    const human = (await store.getWorkspaceMember("workspace", "human"))!;
    await store.updateWorkspaceMember({ ...human, status: "disabled", updatedAt: "2026-12-01T00:00:01.000Z" }, { id: "human", type: "human", status: "disabled" }, human.updatedAt, "owner");
    assert.equal((await store.commitTeamJoin(first)).state, "removed");
    await assert.rejects(store.commitTeamJoin({ ...first, id: "new-invite" }), TeamJoinError);
    assert.equal((await store.getWorkspaceMember("workspace", "human"))?.status, "disabled");
    const existingAdmin = request("admin");
    assert.equal((await store.commitTeamJoin(existingAdmin)).member?.accessRole, "admin", "member invite cannot downgrade an existing admin");
    await assert.rejects(store.commitTeamJoin({ ...request("other"), member: { ...member("other"), mentionHandle: "channel" } }), TeamJoinError);
    await assert.rejects(store.commitTeamJoin({ ...request("other"), issuerIdentityId: "human" }), TeamJoinError);
    await assert.rejects(store.updateWorkspaceMember({ ...member("owner", "owner"), status: "disabled" }, { id: "owner", type: "human", status: "disabled" }, timestamp, "owner"), TeamJoinError);
    await assert.rejects(store.updateWorkspaceMember({ ...member("admin", "admin"), status: "disabled" }, { id: "admin", type: "human", status: "disabled" }, timestamp, "admin"), TeamJoinError);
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
