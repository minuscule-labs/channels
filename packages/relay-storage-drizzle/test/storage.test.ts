import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type {
  ConversationAgentBindingRecord,
  ConversationWorkingFolder,
  TurnFailureDiagnosticInput,
  WorkspaceAgentConfig,
} from "@minu/channels-relay";
import { defaultRelayMigrationsFolder, DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "../src/storage.ts";

test("private relay storage rejects remote database URLs", async () => {
  await assert.rejects(
    DrizzleLibSqlRelayStorage.open({ url: "https://example.turso.io" }),
    /requires a local file: URL/,
  );
});

test("Workspace idle sleep and indefinite turn policy persist without changing private Workspace source or other settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-sleep-policy-storage-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  let store = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    const original = {
      workspaceId: "workspace-policy", rootUri: "file:///private/source",
      notesFolderId: "private-notes", idleSleepTimeoutMs: 15 * 60_000, turnTimeoutMs: 0,
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    };
    await store.putWorkspaceConfig(original);
    await store.close();
    store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.deepEqual(await store.getWorkspaceConfig(original.workspaceId), { ...original, runtimeModelPolicies: undefined });
    await store.putWorkspaceConfig({ ...original, idleSleepTimeoutMs: undefined,
      updatedAt: "2026-01-02T00:00:00.000Z" });
    await store.close();
    store = await DrizzleLibSqlRelayStorage.open({ url });
    assert.equal((await store.getWorkspaceConfig(original.workspaceId))?.idleSleepTimeoutMs, undefined);
    assert.equal((await store.getWorkspaceConfig(original.workspaceId))?.rootUri, original.rootUri);
    assert.equal((await store.getWorkspaceConfig(original.workspaceId))?.turnTimeoutMs, original.turnTimeoutMs);
  } finally {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("private Conversation working folders are ordered, isolated, atomic, and survive reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-folders-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const first = await DrizzleLibSqlRelayStorage.open({ url });
  const folders: ConversationWorkingFolder[] = [
    {
      workspaceId: "workspace-a",
      conversationId: "conversation-a",
      relativePath: "apps/web",
      position: 0,
      primary: true,
    },
    {
      workspaceId: "workspace-a",
      conversationId: "conversation-a",
      relativePath: "packages/shared",
      position: 1,
      primary: false,
    },
  ];
  try {
    assert.deepEqual(
      await first.replaceConversationWorkingFolders("workspace-a", "conversation-a", folders),
      folders,
    );
    assert.deepEqual(await first.getConversationWorkingFolders("workspace-a", "conversation-a"), folders);
    await first.replaceConversationWorkingFolders("workspace-a", "conversation-b", [{
      workspaceId: "workspace-a",
      conversationId: "conversation-b",
      relativePath: "apps/api",
      position: 0,
      primary: true,
    }]);
    assert.deepEqual(await first.getConversationWorkingFolders("workspace-a", "conversation-b"), [{
      workspaceId: "workspace-a",
      conversationId: "conversation-b",
      relativePath: "apps/api",
      position: 0,
      primary: true,
    }]);
    await assert.rejects(first.replaceConversationWorkingFolders("workspace-a", "conversation-a", [
      folders[0]!,
      { ...folders[1]!, relativePath: "apps/api", position: 0 },
    ]), /unique paths and positions/);
    assert.deepEqual(await first.getConversationWorkingFolders("workspace-a", "conversation-a"), folders);
    await assert.rejects(first.replaceConversationWorkingFolders("workspace-a", "conversation-a", [
      { ...folders[0]!, primary: false },
    ]), /exactly one primary/);
    assert.deepEqual(await first.getConversationWorkingFolders("workspace-a", "conversation-a"), folders);
  } finally {
    await first.close();
  }

  const reopened = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    assert.deepEqual(await reopened.getConversationWorkingFolders("workspace-a", "conversation-a"), folders);
    assert.deepEqual(await reopened.replaceConversationWorkingFolders("workspace-a", "conversation-a", []), []);
    assert.deepEqual(await reopened.getConversationWorkingFolders("workspace-a", "conversation-a"), []);
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("turn-failure diagnostics are idempotent, terminal, retained, and durable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-failures-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const storage = await DrizzleLibSqlRelayStorage.open({ url });
  const diagnostic = (sequence: number): TurnFailureDiagnosticInput => ({
    conversationId: "conversation-a",
    participantId: sequence % 2 === 0 ? "agent-a" : "agent-b",
    triggerMessageId: `message-${sequence}`,
    triggerSequence: sequence,
    bindingId: `binding-${sequence}`,
    bindingGeneration: 3,
    startedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, sequence)).toISOString(),
    failedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 1, sequence)).toISOString(),
    elapsedMs: 1_000,
    attemptCount: 2,
    causeCategory: "runtime_offline",
    remediationCode: "reconnect_agent",
  });
  try {
    await storage.recordTurnFailure(diagnostic(1));
    await storage.recordTurnFailure({
      ...diagnostic(1),
      causeCategory: "unknown",
      remediationCode: "open_runtime_diagnostic",
      failedAt: "2027-01-01T00:00:00.000Z",
    });
    await storage.commitTurnFailureDelivery({
      conversationId: "conversation-a",
      participantId: "agent-b",
      triggerMessageId: "message-1",
      triggerSequence: 1,
      outcome: "delivered",
      recordedAt: "2026-01-01T00:00:02.000Z",
    });
    await storage.commitDeliveryDeadLetter({
      conversationId: "conversation-a",
      participantId: "agent-b",
      triggerMessageId: "message-1",
      triggerSequence: 1,
      reason: "cursor_commit_failed",
      recordedAt: "2026-01-01T00:00:03.000Z",
    });
    const first = await storage.listTurnFailures("conversation-a", 20);
    assert.equal(first[0]?.causeCategory, "runtime_offline");
    assert.equal(first[0]?.deliveryOutcome, "delivered");
    assert.equal(first[0]?.bindingId, "binding-1");

    for (let sequence = 2; sequence <= 102; sequence += 1) {
      await storage.recordTurnFailure(diagnostic(sequence));
    }
    const retained = await storage.listTurnFailures("conversation-a", 100);
    assert.equal(retained.length, 100);
    assert.equal(retained[0]?.triggerSequence, 102);
    assert.equal(retained.at(-1)?.triggerSequence, 3);
    assert.equal(await storage.getCursor("conversation-a", "agent-b"), 1);
  } finally {
    await storage.close();
  }

  const reopened = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    const retained = await reopened.listTurnFailures("conversation-a", 100);
    assert.equal(retained.length, 100);
    assert.equal(retained[0]?.triggerMessageId, "message-102");
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("retention tombstones let an evicted pending failure finalize private recovery", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-retention-"));
  const storage = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "relay.db")) });
  const diagnostic = (sequence: number): TurnFailureDiagnosticInput => ({
    conversationId: "conversation-a",
    participantId: sequence % 2 ? "agent-a" : "agent-b",
    triggerMessageId: `message-${sequence}`,
    triggerSequence: sequence,
    startedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
    failedAt: new Date(Date.UTC(2026, 0, 1, 0, 1, sequence)).toISOString(),
    elapsedMs: 1,
    attemptCount: 1,
    causeCategory: "unknown",
    remediationCode: "open_runtime_diagnostic",
  });
  try {
    for (let sequence = 1; sequence <= 101; sequence += 1) await storage.recordTurnFailure(diagnostic(sequence));
    assert.equal((await storage.listTurnFailures("conversation-a", 100)).some(({ triggerSequence }) => triggerSequence === 1), false);
    await storage.commitTurnFailureDelivery({
      conversationId: "conversation-a", participantId: "agent-a", triggerMessageId: "message-1", triggerSequence: 1,
      outcome: "delivered", recordedAt: "2026-01-01T00:02:00.000Z",
    });
    assert.equal(await storage.getCursor("conversation-a", "agent-a"), 1);
    // A committed transaction may be observed as a timeout by Relay; replay must converge.
    await storage.commitTurnFailureDelivery({
      conversationId: "conversation-a", participantId: "agent-a", triggerMessageId: "message-1", triggerSequence: 1,
      outcome: "delivered", recordedAt: "2026-01-01T00:02:00.500Z",
    });

    await storage.recordTurnFailure(diagnostic(102));
    assert.equal((await storage.listTurnFailures("conversation-a", 100)).some(({ triggerSequence }) => triggerSequence === 2), false);
    await storage.commitDeliveryDeadLetter({
      conversationId: "conversation-a", participantId: "agent-b", triggerMessageId: "message-2", triggerSequence: 2,
      reason: "delivery_rejected", recordedAt: "2026-01-01T00:02:01.000Z", requiresTurnFailure: true,
    });
    assert.equal(await storage.getCursor("conversation-a", "agent-b"), 2);
    await storage.commitDeliveryDeadLetter({
      conversationId: "conversation-a", participantId: "agent-b", triggerMessageId: "message-2", triggerSequence: 2,
      reason: "delivery_rejected", recordedAt: "2026-01-01T00:02:01.500Z", requiresTurnFailure: true,
    });  } finally {
    await storage.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("managed binding sleep and wake states use durable lease-fenced transitions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-sleep-state-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const first = await DrizzleLibSqlRelayStorage.open({ url });
  const timestamp = "2026-01-01T00:00:00.000Z";
  const binding: ConversationAgentBindingRecord = {
    id: "binding-sleep-state",
    workspaceAgentConfigId: "config-sleep-state",
    workspaceId: "workspace-sleep-state",
    conversationId: "conversation-sleep-state",
    agentIdentityId: "agent-sleep-state",
    runtimeAdapter: "pi",
    runtimeSessionId: "managed-sleep-state",
    runtimeOwnerId: await first.getOrCreateRuntimeOwnerId(),
    generation: 1,
    state: "connected",
    wakePolicy: "mentions",
    lastActiveAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  try {
    await first.putAgentConfig({
      id: binding.workspaceAgentConfigId,
      workspaceId: binding.workspaceId,
      agentIdentityId: binding.agentIdentityId,
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await first.putBinding(binding);
    assert.ok(await first.acquireBindingLease(
      binding.id,
      "relay-a",
      timestamp,
      "2026-01-01T00:00:10.000Z",
    ));
    const sleeping = await first.updateBindingState(
      binding.id,
      binding.generation,
      "relay-a",
      "sleeping",
      timestamp,
      "2026-01-01T00:00:01.000Z",
      "connected",
      { sleptAt: "2026-01-01T00:00:01.000Z", wakeRequestedAt: null },
    );
    assert.equal(sleeping?.state, "sleeping");
    assert.equal(await first.updateBindingState(
      binding.id,
      binding.generation,
      "relay-a",
      "connected",
      timestamp,
      "2026-01-01T00:00:02.000Z",
      "connected",
    ), undefined);
  } finally {
    await first.close();
  }

  let reopened = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    const sleeping = await reopened.getBinding(binding.id);
    assert.equal(sleeping?.state, "sleeping");
    assert.equal(sleeping?.sleptAt, "2026-01-01T00:00:01.000Z");
    assert.equal(sleeping?.wakeRequestedAt, undefined);
    assert.ok(await reopened.acquireBindingLease(
      binding.id,
      "relay-b",
      "2026-01-01T00:00:11.000Z",
      "2026-01-01T00:00:41.000Z",
    ));
    const waking = await reopened.updateBindingState(
      binding.id,
      binding.generation,
      "relay-b",
      "waking",
      "2026-01-01T00:00:12.000Z",
      "2026-01-01T00:00:12.000Z",
      "sleeping",
      { wakeRequestedAt: "2026-01-01T00:00:12.000Z" },
    );
    assert.equal(waking?.state, "waking");
    const connected = await reopened.updateBindingState(
      binding.id,
      binding.generation,
      "relay-b",
      "connected",
      "2026-01-01T00:00:13.000Z",
      "2026-01-01T00:00:13.000Z",
      "waking",
      { lastActiveAt: "2026-01-01T00:00:13.000Z", wakeRequestedAt: null },
    );
    assert.equal(connected?.state, "connected");
    assert.equal(connected?.sleptAt, "2026-01-01T00:00:01.000Z");
    assert.equal(connected?.lastActiveAt, "2026-01-01T00:00:13.000Z");
    assert.equal(connected?.wakeRequestedAt, undefined);

    const missingAt = "2026-01-01T00:00:14.000Z";
    const missing = await reopened.updateBindingState(
      binding.id,
      binding.generation,
      "relay-b",
      "offline",
      missingAt,
      missingAt,
      "connected",
      { managedSessionMissingAt: missingAt, wakeRequestedAt: null },
    );
    assert.equal(missing?.managedSessionMissingAt, missingAt);
    await reopened.releaseBindingLease(binding.id, binding.generation, "relay-b");
    await reopened.close();

    reopened = await DrizzleLibSqlRelayStorage.open({ url });
    const persistedMissing = await reopened.getBinding(binding.id);
    assert.equal(persistedMissing?.state, "offline");
    assert.equal(persistedMissing?.managedSessionMissingAt, missingAt);
    assert.ok(await reopened.acquireBindingLease(
      binding.id,
      "relay-c",
      "2026-01-01T00:00:15.000Z",
      "2026-01-01T00:00:45.000Z",
    ));
    const verified = await reopened.updateBindingState(
      binding.id,
      binding.generation,
      "relay-c",
      "connected",
      "2026-01-01T00:00:16.000Z",
      "2026-01-01T00:00:16.000Z",
      "offline",
    );
    assert.equal(verified?.managedSessionMissingAt, undefined, "verified reconnection clears the missing-session marker");
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("the session context migration backfills existing history as with-context", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-context-migration-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const migrationsFolder = join(directory, "v0013-migrations");
  let storage: DrizzleLibSqlRelayStorage | undefined;
  try {
    await cp(defaultRelayMigrationsFolder(), migrationsFolder, { recursive: true });
    const journalPath = join(migrationsFolder, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: Array<{ idx: number }> };
    journal.entries = journal.entries.filter(({ idx }) => idx <= 13);
    await writeFile(journalPath, JSON.stringify(journal));

    const migrations = readMigrationFiles({ migrationsFolder });
    const legacyClient = createClient({ url });
    try {
      for (const migration of migrations) {
        for (const statement of migration.sql) await legacyClient.execute(statement);
      }
      await legacyClient.execute(
        "CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)",
      );
      for (const migration of migrations) {
        await legacyClient.execute({
          sql: "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
          args: [migration.hash, migration.folderMillis],
        });
      }
      const timestamp = "2026-01-01T00:00:00.000Z";
      await legacyClient.execute({
        sql: `INSERT INTO conversation_agent_session_history (
          id, workspace_id, conversation_id, agent_identity_id, workspace_agent_config_id,
          binding_id, binding_generation, runtime_adapter, mapping, state, origin, activated_at,
          cleanup_action, cleanup_status, retention_status, cleanup_attempt_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          "history-before-context-mode", "workspace", "conversation", "agent", "config",
          "binding", 1, "managed-test", "legacy_unmapped", "active", "migrated", timestamp,
          "none", "unknown", "retained", 0, timestamp, timestamp,
        ],
      });
    } finally {
      await legacyClient.close();
    }

    storage = await DrizzleLibSqlRelayStorage.open({ url });
    const history = await storage.listSessionHistory("conversation", "agent");
    assert.equal(history.length, 1);
    assert.equal(history[0]?.contextMode, "with_context");
  } finally {
    await storage?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("managed session history is transactionally versioned, owner-scoped, and reconciled after reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-session-history-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const first = await DrizzleLibSqlRelayStorage.open({ url });
  const timestamp = "2026-01-01T00:00:00.000Z";
  const config: WorkspaceAgentConfig = {
    id: "config-history",
    workspaceId: "workspace-history",
    agentIdentityId: "agent-history",
    status: "active",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const ownerId = await first.getOrCreateRuntimeOwnerId();
  const binding: ConversationAgentBindingRecord = {
    id: "binding-history",
    workspaceAgentConfigId: config.id,
    workspaceId: config.workspaceId,
    conversationId: "conversation-history",
    agentIdentityId: config.agentIdentityId,
    runtimeAdapter: "pi",
    runtimeSessionId: "managed-session-a",
    runtimeOwnerId: ownerId,
    generation: 1,
    state: "connected",
    wakePolicy: "mentions",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  try {
    await first.putAgentConfig(config);
    await first.putBinding(binding, { origin: "started", conversationSequence: 12 });
    const replaced = await first.replaceBindingSession(
      binding.id,
      1,
      "pi",
      "managed-session-b",
      "2026-01-01T00:00:01.000Z",
      ownerId,
      { origin: "started", conversationSequence: 18, contextMode: "fresh" },
    );
    assert.equal(replaced?.generation, 2);
    assert.equal(replaced?.runtimeSessionId, "managed-session-b");
    assert.equal(replaced?.runtimeOwnerId, ownerId);
    await assert.rejects(first.replaceBindingSession(
      binding.id,
      2,
      "pi",
      "managed-session-a",
      "2026-01-01T00:00:01.500Z",
      ownerId,
    ), /cleanup is still pending/);
    assert.equal((await first.getBinding(binding.id))?.runtimeSessionId, "managed-session-b");
    assert.equal((await first.getBinding(binding.id))?.generation, 2);

    const history = await first.listSessionHistory(binding.conversationId, binding.agentIdentityId);
    assert.equal(history.length, 2);
    assert.deepEqual(history.map(({ managedSessionId, state, cleanupStatus, mapping }) => ({
      managedSessionId,
      state,
      cleanupStatus,
      mapping,
    })), [
      { managedSessionId: "managed-session-a", state: "retired", cleanupStatus: "pending", mapping: "managed" },
      { managedSessionId: "managed-session-b", state: "active", cleanupStatus: "not_required", mapping: "managed" },
    ]);
    assert.equal(history[0]?.conversationSequenceAtActivation, 12);
    assert.equal(history[0]?.contextMode, "with_context");
    assert.equal(history[1]?.conversationSequenceAtActivation, 18);
    assert.equal(history[1]?.contextMode, "fresh");
    assert.equal(history[0]?.conversationSequenceAtRetirement, undefined);
    assert.equal(history[0]?.retentionStatus, "retained");
    assert.equal(history[0]?.cleanupAction, "suspend");
    assert.equal(history[1]?.retentionStatus, "retained");
    assert.deepEqual((await first.listPendingSessionCleanups(100)).map(({ managedSessionId, runtimeOwnerId }) => ({
      managedSessionId,
      runtimeOwnerId,
    })), [{ managedSessionId: "managed-session-a", runtimeOwnerId: ownerId }]);

    await first.recordSessionCleanupAttempt({
      bindingId: binding.id,
      bindingGeneration: 1,
      outcome: "succeeded",
      attemptedAt: "2026-01-01T00:00:02.000Z",
      observedRuntimeStatus: "offline",
      cleanupAction: "suspend",
      retentionOutcome: "retained",
    });
    assert.equal((await first.listPendingSessionCleanups(100)).length, 0);
  } finally {
    await first.close();
  }

  const reopened = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    assert.equal(await reopened.getOrCreateRuntimeOwnerId(), ownerId);
    const history = await reopened.listSessionHistory(binding.conversationId, binding.agentIdentityId);
    assert.equal(history[0]?.cleanupStatus, "succeeded");
    assert.equal(history[0]?.cleanupAttemptCount, 1);
    assert.equal(history[0]?.retentionStatus, "retained");
    assert.equal(history[0]?.cleanupAction, "suspend");
    assert.equal(history[1]?.state, "active");
    assert.equal(history[1]?.contextMode, "fresh");
    const disabled = await reopened.disableBinding(
      binding.id,
      2,
      "2026-01-01T00:00:03.000Z",
    );
    assert.equal(disabled?.generation, 3);
    const disabledHistory = await reopened.listSessionHistory(binding.conversationId, binding.agentIdentityId);
    assert.equal(disabledHistory[1]?.cleanupStatus, "pending");
    assert.equal(disabledHistory[1]?.retentionStatus, "retained");
    assert.equal(disabledHistory[1]?.cleanupAction, "suspend");
    await reopened.deleteBinding(binding.id);
    assert.equal(await reopened.getBinding(binding.id), undefined);
    assert.equal((await reopened.listSessionHistory(binding.conversationId, binding.agentIdentityId)).length, 2);
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("stop intent is durable and fences a binding across storage reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-stopping-state-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const first = await DrizzleLibSqlRelayStorage.open({ url });
  const timestamp = "2026-01-01T00:00:00.000Z";
  const config: WorkspaceAgentConfig = {
    id: "config-stopping",
    workspaceId: "workspace-stopping",
    agentIdentityId: "agent-stopping",
    status: "active",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const binding: ConversationAgentBindingRecord = {
    id: "binding-stopping",
    workspaceAgentConfigId: config.id,
    workspaceId: config.workspaceId,
    conversationId: "conversation-stopping",
    agentIdentityId: config.agentIdentityId,
    runtimeAdapter: "pi",
    runtimeSessionId: "managed-session-stopping",
    generation: 1,
    state: "connected",
    wakePolicy: "mentions",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  try {
    await first.putAgentConfig(config);
    await first.putBinding(binding, { origin: "started", conversationSequence: 4 });
    const leased = await first.acquireBindingLease(
      binding.id,
      "host-stopping",
      timestamp,
      "2026-01-01T00:00:30.000Z",
    );
    assert.equal(leased?.leaseOwner, "host-stopping");
    const stopping = await first.beginStopBinding(
      binding.id,
      binding.generation,
      "connected",
      "2026-01-01T00:00:01.000Z",
    );
    assert.equal(stopping?.state, "stopping");
    assert.equal(stopping?.leaseOwner, undefined);
    assert.equal(await first.acquireBindingLease(
      binding.id, "raced-restorer", "2026-01-01T00:00:01.100Z", "2026-01-01T00:00:31.100Z",
      { generation: binding.generation, state: "connected" },
    ), undefined);
    assert.equal(await first.beginStopBinding(
      binding.id,
      binding.generation,
      "connected",
      "2026-01-01T00:00:02.000Z",
    ), undefined, "the stop transition is compare-and-set against the observed state");
  } finally {
    await first.close();
  }

  const reopened = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    const persisted = await reopened.getBinding(binding.id);
    assert.equal(persisted?.state, "stopping");
    assert.equal(persisted?.generation, binding.generation);
    assert.equal(persisted?.runtimeSessionId, binding.runtimeSessionId);
    assert.equal((await reopened.listSessionHistory(binding.conversationId, binding.agentIdentityId))[0]?.state, "active");
    await reopened.pauseBinding(binding.id, binding.generation, 4, "2026-01-01T00:00:03.000Z");
    assert.equal(await reopened.acquireBindingLease(
      binding.id, "raced-restorer", "2026-01-01T00:00:04.000Z", "2026-01-01T00:00:34.000Z",
      { generation: binding.generation, state: "connected" },
    ), undefined, "a stale eligible snapshot cannot acquire an intentionally paused binding");
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("private relay storage preserves configs and arbitrates binding leases across reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minu-relay-storage-"));
  const url = localRelayLibSqlUrl(join(directory, "relay.db"));
  const first = await DrizzleLibSqlRelayStorage.open({ url });
  const second = await DrizzleLibSqlRelayStorage.open({ url });
  const timestamp = "2026-01-01T00:00:00.000Z";
  const config: WorkspaceAgentConfig = {
    id: "agent-config",
    workspaceId: "workspace-a",
    agentIdentityId: "agent-a",
    personaRef: "persona:builder:v1",
    personaPrompt: "Build carefully and verify every change.",
    runtimeAdapter: "pi",
    modelProvider: "openai",
    modelId: "gpt-test",
    reasoningLevel: "high",
    skillIds: ["skill:review"],
    handoffSummaryTokens: 3_000,
    recentContextTokens: 12_000,
    recentContextMessages: 75,
    status: "active",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const record: ConversationAgentBindingRecord = {
    id: "binding-a",
    workspaceAgentConfigId: config.id,
    workspaceId: config.workspaceId,
    conversationId: "conversation-a",
    agentIdentityId: config.agentIdentityId,
    runtimeAdapter: "pi",
    runtimeSessionId: "runtime-session-a",
    generation: 1,
    state: "connected",
    wakePolicy: "mentions",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  try {
    await first.putWorkspaceConfig({
      workspaceId: config.workspaceId,
      rootUri: "file:///private/workspace",
      notesFolderId: "folder-private",
      runtimeModelPolicies: {
        pi: [{ provider: "openai", id: "gpt-test" }],
      },
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await first.putAgentConfig(config);
    await first.putBinding(record);
    await first.setCursor(record.conversationId, record.agentIdentityId, 3);
    await second.setCursor(record.conversationId, record.agentIdentityId, 2);

    const [leaseA, leaseB] = await Promise.all([
      first.acquireBindingLease(
        record.id,
        "relay-a",
        "2026-01-01T00:00:01.000Z",
        "2026-01-01T00:00:31.000Z",
      ),
      second.acquireBindingLease(
        record.id,
        "relay-b",
        "2026-01-01T00:00:01.000Z",
        "2026-01-01T00:00:31.000Z",
      ),
    ]);
    assert.equal(Number(Boolean(leaseA)) + Number(Boolean(leaseB)), 1);
    const winner = leaseA ? "relay-a" : "relay-b";
    const winnerStore = leaseA ? first : second;
    assert.equal(
      await winnerStore.renewBindingLease(
        record.id,
        1,
        winner,
        "2026-01-01T00:00:02.000Z",
        "2026-01-01T00:00:32.000Z",
      ),
      true,
    );
    assert.equal(
      await winnerStore.renewBindingLease(
        record.id,
        0,
        winner,
        "2026-01-01T00:00:03.000Z",
        "2026-01-01T00:00:33.000Z",
      ),
      false,
    );
    await winnerStore.releaseBindingLease(record.id, 1, winner);

    const replaced = await second.replaceBindingSession(
      record.id,
      1,
      "pi",
      "runtime-session-b",
      "2026-01-01T00:00:04.000Z",
    );
    assert.equal(replaced?.generation, 2);
    assert.equal(
      await first.replaceBindingSession(
        record.id,
        1,
        "pi",
        "runtime-session-stale",
        "2026-01-01T00:00:05.000Z",
      ),
      undefined,
    );
    const deadLetter = {
      conversationId: record.conversationId,
      participantId: record.agentIdentityId,
      triggerMessageId: "message-poison",
      triggerSequence: 7,
      reason: "delivery_rejected" as const,
      recordedAt: "2026-01-01T00:00:05.500Z",
    };
    await first.commitDeliveryDeadLetter(deadLetter);
    // Replaying after an acknowledgement loss remains exactly-once and monotonic.
    await second.commitDeliveryDeadLetter(deadLetter);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }

  const reopened = await DrizzleLibSqlRelayStorage.open({ url });
  try {
    const reopenedWorkspace = await reopened.getWorkspaceConfig(config.workspaceId);
    assert.equal(reopenedWorkspace?.rootUri, "file:///private/workspace");
    assert.deepEqual(reopenedWorkspace?.runtimeModelPolicies, {
      pi: [{ provider: "openai", id: "gpt-test" }],
    });
    const reopenedConfig = await reopened.getAgentConfig(config.id);
    assert.equal(reopenedConfig?.personaRef, "persona:builder:v1");
    assert.equal(reopenedConfig?.personaPrompt, "Build carefully and verify every change.");
    assert.equal(reopenedConfig?.runtimeAdapter, "pi");
    assert.equal(reopenedConfig?.modelProvider, "openai");
    assert.equal(reopenedConfig?.modelId, "gpt-test");
    assert.equal(reopenedConfig?.reasoningLevel, "high");
    assert.deepEqual(reopenedConfig?.skillIds, ["skill:review"]);
    assert.equal((await reopened.listWorkspaceAgentConfigs(config.workspaceId)).length, 1);
    assert.equal((await reopened.listWorkspaceBindings(config.workspaceId)).length, 1);
    const persisted = await reopened.getBinding(record.id);
    assert.equal(persisted?.runtimeSessionId, "runtime-session-b");
    assert.equal(persisted?.generation, 2);
    assert.equal(persisted?.leaseOwner, undefined);
    assert.equal(await reopened.getCursor(record.conversationId, record.agentIdentityId), 7);
    assert.deepEqual(await reopened.listDeliveryDeadLetters(
      record.conversationId,
      record.agentIdentityId,
    ), [{
      conversationId: record.conversationId,
      participantId: record.agentIdentityId,
      triggerMessageId: "message-poison",
      triggerSequence: 7,
      reason: "delivery_rejected",
      createdAt: "2026-01-01T00:00:05.500Z",
      updatedAt: "2026-01-01T00:00:05.500Z",
    }]);
    const disabled = await reopened.disableBinding(
      record.id,
      2,
      "2026-01-01T00:00:06.000Z",
    );
    assert.equal(disabled?.state, "disabled");
    assert.equal(disabled?.generation, 3);
    assert.equal(await reopened.disableBinding(
      record.id,
      2,
      "2026-01-01T00:00:07.000Z",
    ), undefined);
    await reopened.deleteBinding(record.id);
    assert.equal(await reopened.getBinding(record.id), undefined);
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});
