import assert from "node:assert/strict";
import test from "node:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DrizzleLibSqlRelayStorage, defaultRelayMigrationsFolder, localRelayLibSqlUrl } from "../src/storage.ts";

test("0042 preserves local agents, accounts and grants without enrolling a device on upgrade", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-host-upgrade-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const migrationsFolder = join(directory, "old"), url = localRelayLibSqlUrl(join(directory, "private.db"));
  await cp(defaultRelayMigrationsFolder(), migrationsFolder, { recursive: true });
  const file = join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(file, "utf8"));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 41);
  await writeFile(file, JSON.stringify(journal));
  const old = await DrizzleLibSqlRelayStorage.open({ url, migrationsFolder });
  const workspaceId = "workspace", configId = "builder";
  const account = { providerId: "team-password-v1", subject: "login", identityId: "owner" };
  const grant = { workspaceId, configId, state: "revoked" as const, revision: 1, fingerprint: "f".repeat(64),
    actorIdentityId: "owner", nativeAccess: "full-os-user" as const, updatedAt: "now" };
  let storedAccount, config, authority;
  try {
    authority = await old.accountPrincipals.getServiceIdentity();
    storedAccount = await old.accountPrincipals.bindAccount(account);
    await old.putWorkspaceConfig({ workspaceId, rootUri: directory, createdAt: "now", updatedAt: "now" });
    await old.putAgentConfig({ id: configId, workspaceId, agentIdentityId: "agent", runtimeAdapter: "codex",
      status: "active", createdAt: "now", updatedAt: "now" });
    config = await old.getAgentConfig(configId);
    assert.equal(await old.sharedExecution.putGrant(grant, 0), true);
  } finally { await old.close(); }
  const current = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    assert.deepEqual(await current.accountPrincipals.existingServiceIdentity(), authority);
    assert.deepEqual(await current.accountPrincipals.getAccount(account.providerId, account.subject), storedAccount);
    assert.deepEqual(await current.getAgentConfig(configId), config);
    assert.deepEqual(await current.sharedExecution.getGrant(workspaceId, configId), grant);
    assert.deepEqual(await current.teamAuth.database.query.executionHosts.findMany(), []);
    assert.deepEqual(await current.teamAuth.database.query.executionHostAssignments.findMany(), []);
  } finally { await current.close(); }
});
