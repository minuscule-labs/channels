import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createClient } from "@libsql/client";
import { InMemoryRelayBindingStore, type WorkspaceAgentConfig } from "@minu/channels-relay";
import { DrizzleLibSqlRelayStorage, defaultRelayMigrationsFolder, localRelayLibSqlUrl } from "../src/storage.ts";

const config: WorkspaceAgentConfig = { id: "config-1", workspaceId: "workspace-1", agentIdentityId: "agent-1",
  personaPrompt: "Workspace instructions", runtimeAdapter: "pi", status: "active", createdAt: "now", updatedAt: "now" };

test("in-memory account skill references remain detached across config reads and writes", async () => {
  const store = new InMemoryRelayBindingStore();
  const input = { ...config, accountSkills: { ownerIdentityId: "owner", skillIds: ["skill-1"] } };
  const result = await store.putAgentConfig(input);
  input.accountSkills.skillIds.push("unpersisted-input");
  result.accountSkills!.skillIds.push("unpersisted-result");
  const fetched = (await store.getWorkspaceAgentConfig(config.workspaceId, config.agentIdentityId))!;
  assert.deepEqual(fetched.accountSkills, { ownerIdentityId: "owner", skillIds: ["skill-1"] });
  fetched.accountSkills!.skillIds.push("unpersisted-read");
  const list = await store.listWorkspaceAgentConfigs(config.workspaceId);
  list[0]!.accountSkills!.skillIds.push("unpersisted-list");
  assert.deepEqual((await store.getAgentConfig(config.id))?.accountSkills, { ownerIdentityId: "owner", skillIds: ["skill-1"] });
});

test("agent account reference migration preserves existing configs, defaults to none, and persists copied references", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-account-agent-migration-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  let store: DrizzleLibSqlRelayStorage | undefined;
  try {
    const migrationsFolder = join(directory, "old-migrations");
    await cp(defaultRelayMigrationsFolder(), migrationsFolder, { recursive: true });
    const journalPath = join(migrationsFolder, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 26);
    await writeFile(journalPath, JSON.stringify(journal));
    store = await DrizzleLibSqlRelayStorage.open({ url, migrationsFolder });
    await store.close();
    const client = createClient({ url });
    try {
      // Today's writer references columns this historical schema does not have.
      await client.execute({ sql: "INSERT INTO workspace_agent_configs (id, workspace_id, agent_identity_id, persona_prompt, runtime_adapter, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        args: [config.id, config.workspaceId, config.agentIdentityId, config.personaPrompt!, config.runtimeAdapter!, config.status, config.createdAt, config.updatedAt] });
    } finally { client.close(); }
    store = await DrizzleLibSqlRelayStorage.open({ url });
    const migrated = (await store.getAgentConfig(config.id))!;
    for (const key of Object.keys(config) as Array<keyof WorkspaceAgentConfig>) assert.deepEqual(migrated[key], config[key]);
    assert.equal(migrated.accountSkills, undefined);
    assert.equal(migrated.workspaceSkillIds, undefined);
    const updated = await store.putAgentConfig({ ...config, accountSkills: { ownerIdentityId: "owner", skillIds: ["skill-1"] }, workspaceSkillIds: ["workspace-copy"] });
    await store.close();
    store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.deepEqual(await store.getAgentConfig(config.id), updated);
  } finally { await store?.close(); await rm(directory, { recursive: true, force: true }); }
});
