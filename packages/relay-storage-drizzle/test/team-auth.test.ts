import assert from "node:assert/strict";
import test from "node:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DrizzleLibSqlRelayStorage, defaultRelayMigrationsFolder, localRelayLibSqlUrl } from "../src/storage.ts";
import * as schema from "../src/schema.ts";

test("0032 upgrades private account state without changing authority/bindings or Runtime ownership", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-team-auth-upgrade-")), migrations = defaultRelayMigrationsFolder(), oldMigrations = join(directory, "old");
  await mkdir(join(oldMigrations, "meta"), { recursive: true });
  const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }>; [key: string]: unknown };
  const entries = journal.entries.filter(entry => entry.idx <= 31);
  for (const entry of entries) await copyFile(join(migrations, `${entry.tag}.sql`), join(oldMigrations, `${entry.tag}.sql`));
  await writeFile(join(oldMigrations, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  const url = localRelayLibSqlUrl(join(directory, "private.db")); let store = await DrizzleLibSqlRelayStorage.open({ url, migrationsFolder: oldMigrations });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  const authority = await store.accountPrincipals.getServiceIdentity(), runtime = await store.getOrCreateRuntimeOwnerId();
  const account = await store.accountPrincipals.bindAccount({ providerId: "existing-provider", subject: "existing-account", identityId: "existing-human" });
  await store.close(); store = await DrizzleLibSqlRelayStorage.open({ url });
  assert.deepEqual(await store.accountPrincipals.getServiceIdentity(), authority);
  assert.deepEqual(await store.accountPrincipals.getAccount("existing-provider", "existing-account"), account);
  assert.equal(await store.getOrCreateRuntimeOwnerId(), runtime);
  assert.equal(await store.teamAuth.bootstrap(), undefined);
  await assert.rejects(store.teamAuth.transaction(async transaction => {
    await transaction.initializeBootstrap();
    await transaction.database.insert(schema.teamAuthUsers).values({ id: "pending", name: "Pending", username: "pending", email: "internal@minucrew.invalid", createdAt: new Date(), updatedAt: new Date() });
    await transaction.accounts.bindAccount({ providerId: "team-password-v1", subject: "pending", identityId: "pending-human" });
    throw new Error("abort private provisioning");
  }), /abort private provisioning/);
  assert.equal(await store.teamAuth.user("pending"), undefined);
  assert.equal(await store.teamAuth.bootstrap(), undefined);
  assert.equal(await store.accountPrincipals.getAccount("team-password-v1", "pending"), undefined);
});
