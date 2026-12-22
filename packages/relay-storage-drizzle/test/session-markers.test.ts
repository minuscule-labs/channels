import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InMemoryRelayBindingStore, publicSessionMarker, SESSION_MARKER_RETENTION, type ConversationAgentBindingRecord, type SessionMarkerRecord, type SessionMarkerActivation, type SessionMarkerCursor } from "@minu/channels-relay";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl, defaultRelayMigrationsFolder } from "../src/storage.ts";

const now = "2026-12-11T12:00:00.000Z";
function marker(patch: Partial<SessionMarkerRecord> = {}): SessionMarkerRecord {
  return { id: randomUUID(), workspaceId: "workspace", conversationId: "conversation", participantId: "builder", actorIdentityId: "human",
    epoch: "writer-one", intent: "fresh", afterSequence: 2, outcome: "pending", requestedAt: now, updatedAt: now, ...patch };
}
function binding(patch: Partial<ConversationAgentBindingRecord> = {}): ConversationAgentBindingRecord {
  return { id: "PRIVATE_BINDING", workspaceId: "workspace", conversationId: "conversation", agentIdentityId: "builder", workspaceAgentConfigId: "config",
    generation: 1, runtimeAdapter: "fake", runtimeSessionId: "PRIVATE_SESSION", state: "connected", wakePolicy: "mentions", createdAt: now, updatedAt: now, ...patch };
}
const window = { fromSequence: 0, throughSequence: 100, limit: 100 };
const activation = (record: SessionMarkerRecord): SessionMarkerActivation => ({ id: record.id, epoch: record.epoch, effect: "fresh", context: "excluded", generatedBriefIncluded: false });
for (const backend of ["memory", "sqlite"] as const) {
  test(`${backend}: retention stays bounded per conversation and an evicted observer cannot block activation`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "session-marker-retention-"));
    const store = backend === "memory" ? new InMemoryRelayBindingStore() : await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(dir, "relay.db")) });
    try {
      const first = marker({ afterSequence: 0 });
      await store.putSessionMarker(first);
      await store.putSessionMarker(marker({ conversationId: "other", afterSequence: 0 }));
      for (let sequence = 1; sequence <= SESSION_MARKER_RETENTION + 1; sequence++) await store.putSessionMarker(marker({ afterSequence: sequence }));
      let before: SessionMarkerCursor | undefined, count = 0;
      do {
        const page = await store.listSessionMarkers("conversation", { ...window, throughSequence: 10_000, before });
        count += page.records.length; before = page.next;
        assert.ok(page.records.every(record => record.afterSequence >= 2));
      } while (before);
      assert.equal(count, SESSION_MARKER_RETENTION);
      assert.equal((await store.listSessionMarkers("other", window)).records.length, 1);
      await store.putAgentConfig({ id: "config", workspaceId: "workspace", agentIdentityId: "builder", runtimeAdapter: "fake", status: "active", createdAt: now, updatedAt: now });
      await store.putBinding(binding(), { sessionMarker: activation(first), conversationSequence: 2 });
      assert.equal((await store.getBinding("PRIVATE_BINDING"))?.generation, 1);
      await store.finishSessionMarker(first.id, first.epoch, { outcome: "confirmed", effect: "fresh", updatedAt: now });
      assert.equal((await store.listSessionMarkers("conversation", { ...window, throughSequence: 0 })).records.length, 0);
    } finally { if (store instanceof DrizzleLibSqlRelayStorage) await store.close(); await rm(dir, { recursive: true, force: true }); }
  });

  test(`${backend}: session intent is stable, scoped, paginated and completion is idempotent`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "session-markers-"));
    const store = backend === "memory" ? new InMemoryRelayBindingStore() : await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(dir, "relay.db")) });
    try {
      const first = marker({ afterSequence: 1, intent: "resume" }), second = marker({ afterSequence: 2, intent: "reconnect" });
      await store.putSessionMarker(first); await store.putSessionMarker(second);
      await store.putSessionMarker(marker({ conversationId: "other", afterSequence: 3 }));
      await store.putSessionMarker(first);
      await assert.rejects(store.putSessionMarker({ ...first, participantId: "foreign" }), /identity conflict/);
      await store.finishSessionMarker(first.id, "wrong-epoch", { outcome: "confirmed", effect: "resumed", updatedAt: now });
      assert.equal((await store.listSessionMarkers("conversation", window)).records.find(r => r.id === first.id)!.outcome, "pending");
      await store.finishSessionMarker(first.id, first.epoch, { outcome: "confirmed", effect: "resumed", updatedAt: now });
      await store.finishSessionMarker(first.id, first.epoch, { outcome: "failed", updatedAt: "2026-12-11T13:00:00.000Z" });
      assert.equal((await store.listSessionMarkers("conversation", window)).records.find(r => r.id === first.id)!.outcome, "confirmed");
      const page = await store.listSessionMarkers("conversation", { ...window, limit: 1 });
      assert.equal(page.records[0]!.id, second.id); assert.ok(page.next);
      await store.putSessionMarker(marker({ afterSequence: 3 }));
      const older = await store.listSessionMarkers("conversation", { ...window, limit: 1, before: page.next });
      assert.equal(older.records[0]!.id, first.id); assert.equal(older.next, undefined);
      assert.equal((await store.listSessionMarkers("conversation", { ...window, fromSequence: 2, throughSequence: 2 })).records.length, 1);
      const projected = publicSessionMarker({ ...second, SECRET_BODY: "PRIVATE" } as SessionMarkerRecord, "writer-two");
      assert.equal(projected.outcome, "unconfirmed");
      assert.doesNotMatch(JSON.stringify(projected), /PRIVATE|SECRET|epoch|workspaceId|bindingId|sessionId/);
      assert.equal(publicSessionMarker(second, second.epoch).outcome, "pending");
      await store.deleteSessionMarkers("conversation");
      assert.equal((await store.listSessionMarkers("conversation", window)).records.length, 0);
      assert.equal((await store.listSessionMarkers("other", window)).records.length, 1);
    } finally { if (store instanceof DrizzleLibSqlRelayStorage) await store.close(); await rm(dir, { recursive: true, force: true }); }
  });

  test(`${backend}: activation facts commit with a new binding and replacement, and scope failures leave both unchanged`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "session-activation-marker-"));
    const store = backend === "memory" ? new InMemoryRelayBindingStore() : await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(dir, "relay.db")) });
    try {
      await store.putAgentConfig({ id: "config", workspaceId: "workspace", agentIdentityId: "builder", runtimeAdapter: "fake", status: "active", createdAt: now, updatedAt: now });
      const record = marker(); await store.putSessionMarker(record);
      await assert.rejects(store.putBinding(binding({ conversationId: "foreign" }), { sessionMarker: activation(record), conversationSequence: 2 }), /scope changed/);
      assert.equal(await store.getBinding("PRIVATE_BINDING"), undefined);
      assert.equal((await store.listSessionMarkers("conversation", window)).records[0]!.activation, undefined);
      await store.putBinding(binding(), { sessionMarker: activation(record), conversationSequence: 2, contextMode: "fresh" });
      let stored = (await store.listSessionMarkers("conversation", window)).records[0]!;
      assert.equal(stored.outcome, "pending");
      assert.equal(publicSessionMarker(stored, "new-process").outcome, "unconfirmed", "Activation alone is not completion proof");
      assert.equal(publicSessionMarker(stored, "new-process").newSessionActivated, true);
      assert.equal(stored.activation?.bindingId, "PRIVATE_BINDING");
      await store.finishSessionMarker(record.id, record.epoch, { outcome: "confirmed", updatedAt: now });
      stored = (await store.listSessionMarkers("conversation", window)).records[0]!;
      assert.equal(stored.effect, "fresh"); assert.equal(publicSessionMarker(stored, record.epoch).context, "excluded");
      assert.doesNotMatch(JSON.stringify(publicSessionMarker(stored, record.epoch)), /PRIVATE_BINDING|PRIVATE_SESSION|generation|epoch/);
      const replacement = marker({ requestedAt: "2026-12-11T13:00:00.000Z" }); await store.putSessionMarker(replacement);
      const wrong = { ...activation(replacement), epoch: "wrong" };
      await assert.rejects(store.replaceBindingSession("PRIVATE_BINDING", 1, "fake", "new-session", now, undefined, { sessionMarker: wrong, conversationSequence: 3 }), /scope changed/);
      assert.equal((await store.getBinding("PRIVATE_BINDING"))!.generation, 1);
      const changed = await store.replaceBindingSession("PRIVATE_BINDING", 1, "fake", "new-session", now, undefined, { sessionMarker: activation(replacement), conversationSequence: 3 });
      assert.equal(changed?.generation, 2);
      assert.equal((await store.listSessionMarkers("conversation", window)).records.find(r => r.id === replacement.id)!.activation?.generation, 2);
      const withoutProof = marker(); await store.putSessionMarker(withoutProof);
      await store.finishSessionMarker(withoutProof.id, withoutProof.epoch, { outcome: "confirmed", effect: "fresh", updatedAt: now });
      assert.equal((await store.listSessionMarkers("conversation", window)).records.find(r => r.id === withoutProof.id)!.outcome, "unconfirmed");
    } finally { if (store instanceof DrizzleLibSqlRelayStorage) await store.close(); await rm(dir, { recursive: true, force: true }); }
  });
}

test("private marker migration is additive and pending/confirmed facts survive reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "session-marker-upgrade-"));
  const url = localRelayLibSqlUrl(join(dir, "relay.db"));
  let store: DrizzleLibSqlRelayStorage | undefined;
  try {
    const before = join(dir, "before"); await cp(defaultRelayMigrationsFolder(), before, { recursive: true });
    const journalPath = join(before, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8")); journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 32);
    await writeFile(journalPath, JSON.stringify(journal));
    store = await DrizzleLibSqlRelayStorage.open({ url, migrationsFolder: before });
    await store.putWorkspaceConfig({ workspaceId: "workspace", rootUri: "file:///retained", createdAt: now, updatedAt: now });
    await store.close(); store = await DrizzleLibSqlRelayStorage.open({ url });
    await store.putAgentConfig({ id: "config", workspaceId: "workspace", agentIdentityId: "builder", runtimeAdapter: "fake", status: "active", createdAt: now, updatedAt: now });
    const record = marker(); await store.putSessionMarker(record);
    await store.putBinding(binding(), { sessionMarker: activation(record), conversationSequence: 2 });
    await store.close(); store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.equal((await store.getWorkspaceConfig("workspace"))!.rootUri, "file:///retained");
    const saved = (await store.listSessionMarkers("conversation", window)).records[0]!;
    assert.equal(publicSessionMarker(saved, "new-writer").outcome, "unconfirmed");
    assert.equal(publicSessionMarker(saved, "new-writer").newSessionActivated, true);
    await store.finishSessionMarker(record.id, record.epoch, { outcome: "confirmed", updatedAt: now });
    await store.close(); store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.equal((await store.listSessionMarkers("conversation", window)).records[0]!.outcome, "confirmed");
    await store.putSessionMarker(marker({ conversationId: "retained-conversation" }));
    await store.purgeConversationData(["conversation"]);
    assert.equal((await store.listSessionMarkers("conversation", window)).records.length, 0);
    assert.equal((await store.listSessionMarkers("retained-conversation", window)).records.length, 1);
  } finally { await store?.close(); await rm(dir, { recursive: true, force: true }); }
});
