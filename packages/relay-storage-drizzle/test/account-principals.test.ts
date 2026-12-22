import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountBindingConflictError } from "@minu/channels-core";
import { DrizzleLibSqlRelayStorage, defaultRelayMigrationsFolder, localRelayLibSqlUrl } from "../src/storage.ts";

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "crew-account-principals-"));
  const stores = new Set<DrizzleLibSqlRelayStorage>();
  t.after(async () => { for (const store of stores) await store.close(); await rm(directory, { recursive: true, force: true }); });
  const open = async (name = "private.db", migrationsFolder?: string) => {
    const store = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, name)), migrationsFolder });
    stores.add(store); return store;
  };
  return { directory, open };
}

const alice = { providerId: "verified-email", subject: "opaque-alice", identityId: "human-alice" };

test("0033 upgrades released 0032 private state and persists account/service identity across restart", async t => {
  const { directory, open } = await fixture(t);
  const oldMigrations = join(directory, "old-migrations");
  await mkdir(join(oldMigrations, "meta"), { recursive: true });
  const migrations = defaultRelayMigrationsFolder();
  const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8")) as {
    entries: Array<{ idx: number; tag: string }>; [key: string]: unknown;
  };
  const oldEntries = journal.entries.filter(entry => entry.idx <= 32);
  for (const entry of oldEntries) await copyFile(join(migrations, `${entry.tag}.sql`), join(oldMigrations, `${entry.tag}.sql`));
  await writeFile(join(oldMigrations, "meta/_journal.json"), JSON.stringify({ ...journal, entries: oldEntries }));
  let store = await open("upgrade.db", oldMigrations);
  const configuration = { workspaceId: "workspace-existing", rootUri: "file:///tmp", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
  const marker = {
    id: "2e97fcbf-b35a-4dc9-b8ff-7b8f38f01da3", workspaceId: configuration.workspaceId,
    conversationId: "existing", participantId: "builder", actorIdentityId: "human", epoch: "old-writer",
    intent: "resume", afterSequence: 1, outcome: "pending", requestedAt: configuration.createdAt, updatedAt: configuration.createdAt,
  } as const;
  await store.putSessionMarker(marker);
  await store.putWorkspaceConfig(configuration);
  const persisted = await store.getWorkspaceConfig(configuration.workspaceId);
  const runtimeOwner = await store.getOrCreateRuntimeOwnerId();
  await store.close();
  store = await open("upgrade.db");
  const authority = await store.accountPrincipals.getServiceIdentity();
  const account = await store.accountPrincipals.bindAccount(alice);
  assert.notEqual(authority.serviceId, runtimeOwner);
  assert.notEqual(account.accountId, alice.identityId);
  await store.close();
  store = await open("upgrade.db");
  assert.deepEqual(await store.accountPrincipals.getServiceIdentity(), authority);
  assert.deepEqual(await store.accountPrincipals.getAccount(alice.providerId, alice.subject), account);
  assert.equal(await store.getOrCreateRuntimeOwnerId(), runtimeOwner);
  assert.deepEqual(await store.getWorkspaceConfig(configuration.workspaceId), persisted);
  assert.deepEqual((await store.listSessionMarkers(marker.conversationId, { fromSequence: 0, throughSequence: 1, limit: 1 })).records, [marker]);
  const fresh = await open("independent.db");
  assert.notEqual((await fresh.accountPrincipals.getServiceIdentity()).serviceId, authority.serviceId);
  assert.equal(await fresh.accountPrincipals.getAccount(alice.providerId, alice.subject), undefined);
});

test("independent database connections converge on one service authority and idempotent binding", async t => {
  const { open } = await fixture(t);
  const first = await open(); const second = await open();
  const authorities = await Promise.all([first.accountPrincipals.getServiceIdentity(), second.accountPrincipals.getServiceIdentity()]);
  assert.deepEqual(authorities[0], authorities[1]);
  const accounts = await Promise.all([first.accountPrincipals.bindAccount(alice), second.accountPrincipals.bindAccount(alice)]);
  assert.deepEqual(accounts[0], accounts[1]);
  const bob = await second.accountPrincipals.bindAccount({ providerId: alice.providerId, subject: "opaque-bob", identityId: "human-bob" });
  assert.notEqual(accounts[0].accountId, bob.accountId);
});

test("binding collisions cannot reassign a subject or human, including competing writes", async t => {
  const { open } = await fixture(t);
  const first = await open(); const second = await open();
  const account = await first.accountPrincipals.bindAccount(alice);
  await assert.rejects(first.accountPrincipals.bindAccount({ ...alice, identityId: "human-attacker" }), AccountBindingConflictError);
  await assert.rejects(first.accountPrincipals.bindAccount({ ...alice, subject: "another-subject" }), AccountBindingConflictError);
  await assert.rejects(first.accountPrincipals.bindAccount({ ...alice, providerId: "another-provider" }), AccountBindingConflictError);
  assert.equal(await first.accountPrincipals.getAccount(alice.providerId, "another-subject"), undefined);
  assert.deepEqual(await first.accountPrincipals.getAccount(alice.providerId, alice.subject), account);
  const results = await Promise.allSettled([
    first.accountPrincipals.bindAccount({ providerId: "provider", subject: "same-subject", identityId: "human-c" }),
    second.accountPrincipals.bindAccount({ providerId: "provider", subject: "same-subject", identityId: "human-d" }),
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected" && result.reason instanceof AccountBindingConflictError).length, 1);
  // Same subject/email-looking string at another provider does not join an existing account.
  const other = await first.accountPrincipals.bindAccount({ providerId: "another-provider", subject: alice.subject, identityId: "human-other" });
  assert.notEqual(other.accountId, account.accountId);
});

test("disabled accounts stay disabled through binding replay/restart and invalid input writes nothing", async t => {
  const { open } = await fixture(t); let store = await open();
  const account = await store.accountPrincipals.bindAccount(alice);
  assert.equal(await store.accountPrincipals.setAccountStatus(account.accountId, "disabled"), true);
  assert.equal((await store.accountPrincipals.bindAccount(alice)).status, "disabled");
  await store.close(); store = await open();
  assert.equal((await store.accountPrincipals.getAccount(alice.providerId, alice.subject))?.status, "disabled");
  assert.equal(await store.accountPrincipals.setAccountStatus("missing", "disabled"), false);
  await assert.rejects(store.accountPrincipals.bindAccount({ ...alice, subject: "\0bad" }), /Invalid account binding identifier/);
  await assert.rejects(store.accountPrincipals.bindAccount({ ...alice, identityId: " " }), /Invalid account binding identifier/);
  assert.equal(await store.accountPrincipals.getAccount("verified-email", "new-subject"), undefined);
  assert.equal(await store.accountPrincipals.setAccountStatus(account.accountId, "active"), true);
  assert.equal((await store.accountPrincipals.getAccount(alice.providerId, alice.subject))?.status, "active");
});
