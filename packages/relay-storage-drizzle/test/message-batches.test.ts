import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import test from "node:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InMemoryRelayBindingStore, type PendingMessageBatch } from "@minu/channels-relay";
import { DrizzleLibSqlRelayStorage, defaultRelayMigrationsFolder, localRelayLibSqlUrl } from "../src/storage.ts";

const batch: PendingMessageBatch = {
  conversationId: "chat", participantId: "agent", scope: "session-and-generation", afterSequence: 0,
  triggerMessageId: "last-input", triggerSequence: 3, contextThroughSequence: 4,
  requestIds: ["first-input", "last-input"], maxMessages: 20, maxTokens: 4000,
};
for (const backend of ["memory", "sqlite"] as const) {
  test(`${backend} group reservation is immutable, isolated, conditional and pruned by cursor advancement`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "message-batches-"));
    const store = backend === "sqlite" ? await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(dir, "private.db")) }) : new InMemoryRelayBindingStore();
    try {
      const result = await store.reservePendingMessageBatch(batch);
      result.requestIds.push("MUTATED");
      assert.deepEqual(await store.reservePendingMessageBatch({ ...batch, triggerMessageId: "later", triggerSequence: 6 }), batch);
      for (const patch of [{ conversationId: "other" }, { participantId: "other" }, { scope: "generation-two" }]) {
        const isolated = { ...batch, ...patch };
        assert.deepEqual(await store.reservePendingMessageBatch(isolated), isolated);
      }
      await store.clearPendingMessageBatch({ ...batch, triggerMessageId: "foreign" });
      assert.deepEqual(await store.getPendingMessageBatch(batch.conversationId, batch.participantId, batch.scope), batch);
      await store.setCursor("chat", "agent", 2);
      assert.deepEqual(await store.getPendingMessageBatch("chat", "agent", batch.scope), batch);
      await store.setCursor("chat", "agent", 3);
      assert.equal(await store.getPendingMessageBatch("chat", "agent", batch.scope), undefined);
      assert.equal(await store.getPendingMessageBatch("chat", "agent", "generation-two"), undefined);
      assert.ok(await store.getPendingMessageBatch("other", "agent", batch.scope));
      assert.ok(await store.getPendingMessageBatch("chat", "other", batch.scope));
      await store.setCursor("chat", "agent", 1);
      assert.equal(await store.getCursor("chat", "agent"), 3);
      const next = { ...batch, triggerMessageId: "next", triggerSequence: 5, contextThroughSequence: 5 };
      await store.reservePendingMessageBatch(next);
      await store.clearPendingMessageBatch(batch);
      assert.deepEqual(await store.getPendingMessageBatch("chat", "agent", batch.scope), next);
      await store.clearPendingMessageBatch(next);
      assert.equal(await store.getPendingMessageBatch("chat", "agent", batch.scope), undefined);
    } finally {
      if (store instanceof DrizzleLibSqlRelayStorage) await store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("existing private databases migrate additively and preserve unfinished groups across reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "message-batch-upgrade-"));
  const url = localRelayLibSqlUrl(join(dir, "private.db"));
  let store: DrizzleLibSqlRelayStorage | undefined;
  try {
    // Build a database with the exact prior migration journal, then upgrade it.
    const oldMigrations = join(dir, "before");
    await cp(defaultRelayMigrationsFolder(), oldMigrations, { recursive: true });
    const journalPath = join(oldMigrations, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 30);
    await writeFile(journalPath, JSON.stringify(journal));
    store = await DrizzleLibSqlRelayStorage.open({ url, migrationsFolder: oldMigrations });
    await store.close();
    const oldDatabase = createClient({ url });
    try {
      await oldDatabase.execute({ sql: "INSERT INTO agent_host_cursors (conversation_id, participant_id, last_processed_sequence, updated_at) VALUES (?, ?, ?, ?)", args: ["existing-chat", "existing-agent", 17, new Date().toISOString()] });
    } finally { oldDatabase.close(); }
    store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.equal(await store.getCursor("existing-chat", "existing-agent"), 17);
    await store.reservePendingMessageBatch(batch);
    await store.close();
    store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.deepEqual(await store.getPendingMessageBatch("chat", "agent", batch.scope), batch);
    assert.deepEqual(await store.reservePendingMessageBatch({ ...batch, requestIds: ["new-arrival"], triggerMessageId: "new-arrival" }), batch);
  } finally { await store?.close(); await rm(dir, { recursive: true, force: true }); }
});
