import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { ConversationService } from "@minu/channels-core";
import { defaultConversationMigrationsFolder, DrizzleLibSqlConversationStorage } from "../src/storage.ts";

const brief = { title: "Preserved title", objective: "Instructions differ from the parent request", constraints: ["Keep history"],
  decisions: [], acceptanceCriteria: ["Check migration"], artifacts: ["https://example.com/evidence"] };
const result = { outcome: "passed", summary: "Historical findings", testedState: "revision abc", checks: ["focused test"], artifacts: [], limits: ["No full suite"] };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "message-task-upgrade-"));
  const migrations = join(directory, "migrations");
  await mkdir(join(migrations, "meta"), { recursive: true });
  const source = defaultConversationMigrationsFolder();
  const journal = JSON.parse(await readFile(join(source, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 22);
  for (const entry of journal.entries) await cp(join(source, `${entry.tag}.sql`), join(migrations, `${entry.tag}.sql`));
  await writeFile(join(migrations, "meta/_journal.json"), JSON.stringify(journal));
  const url = `file:${join(directory, "channels.db")}`;
  const storage = await DrizzleLibSqlConversationStorage.open({ url, migrationsFolder: migrations });
  const sql = createClient({ url });
  await sql.execute("ALTER TABLE workspace_members ADD COLUMN manage_channels integer NOT NULL DEFAULT 0");
  let upgradePrepared = false;
  async function upgrade() {
    if (!upgradePrepared) {
      await sql.execute("ALTER TABLE workspace_members DROP COLUMN manage_channels");
      upgradePrepared = true;
    }
    return DrizzleLibSqlConversationStorage.open({ url });
  }
  const service = new ConversationService(storage);
  const owner = await service.createIdentity({ type: "human" }), agent = await service.createIdentity({ type: "agent" });
  const workspace = await service.createWorkspace({ slug: "upgrade", name: "Upgrade" });
  await service.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await service.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
  const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
  const root = await service.createMessage(parent.id, { participantId: owner.id, body: "Original request", to: [] });
  await service.setAgentTaskPolicy(parent.id, owner.id, "allowed");
  let serial = 0;
  async function legacy(options: { state?: string; source?: boolean; result?: boolean; report?: boolean; closed?: boolean } = {}) {
    const requestId = `old-${++serial}`;
    const child = await service.createFocusedTask(parent.id, { actorIdentityId: agent.id, agentIdentityId: agent.id,
      rootMessageId: root.id, requestId, title: brief.title });
    const seed = await service.createMessage(child.id, { participantId: agent.id, body: JSON.stringify(brief), to: [] });
    const sourceMessage = options.source ? await service.createMessage(child.id, { participantId: agent.id, body: JSON.stringify(result), to: [] }) : undefined;
    const report = options.result === false || options.report === false ? undefined : await service.createMessage(parent.id, { participantId: agent.id, body: "Existing parent report", to: [] });
    const task = { creatorIdentityId: agent.id, initiator: "agent", agentIdentityId: agent.id, state: options.state ?? "completed",
      brief, seedMessageId: seed.id, ...(options.result === false ? {} : { result }), ...(report ? { reportMessageId: report.id } : {}),
      ...(sourceMessage ? { sourceMessageId: sourceMessage.id } : {}), ...(options.closed ? { closedAt: root.createdAt } : {}) };
    const fingerprint = createHash("sha256").update(JSON.stringify([parent.id,agent.id,agent.id,root.id,brief])).digest("hex");
    await sql.execute({ sql: "UPDATE conversations SET focused_task_json=?,task_fingerprint=? WHERE id=?", args: [JSON.stringify(task), fingerprint, child.id] });
    return { child, seed, sourceMessage, report, task, requestId };
  }
  return { url, sql, service, upgrade, parent, root, owner, agent, legacy,
    async close() { sql.close(); await storage.close(); await rm(directory, { recursive: true, force: true }); } };
}

test("legacy task migration preserves messages and retry identity, materializes only metadata-only results, and runs once", async () => {
  const f = await fixture();
  try {
    const saved = await f.legacy({ source: true, closed: true }), metadataOnly = await f.legacy();
    const unreported = await f.legacy({report:false});
    const current = await f.service.createFocusedTask(f.parent.id, { actorIdentityId:f.agent.id,agentIdentityId:f.agent.id,rootMessageId:f.root.id,requestId:"current-task" });
    await f.service.acknowledgeRead(saved.child.id, f.owner.id, 2);
    const before = await f.sql.execute("SELECT id,body,sequence,targets_json FROM messages ORDER BY id");
    const retries = await f.sql.execute("SELECT id,task_request_key,task_fingerprint FROM conversations ORDER BY id");
    for (let pass = 0; pass < 2; pass++) {
      const storage = await f.upgrade();
      try {
        const service = new ConversationService(storage);
        assert.ok((await f.sql.execute("SELECT manage_channels FROM workspace_members")).rows.every(row => row.manage_channels === 0), "historical memberships are not approved by migration");
        assert.equal((await service.getConversation(current.id)).thread!.task!.state,"pending","new-contract pending tasks need no migration");
        const child = await service.getConversation(saved.child.id), task = child.thread!.task!;
        assert.equal(child.name, brief.title); assert.equal(task.inputMessageId, f.root.id);
        assert.equal(task.resultMessageId, saved.sourceMessage!.id); assert.equal(task.reportMessageId, saved.report!.id);
        assert.equal(task.closedAt, f.root.createdAt); assert.equal(child.messages.length, 2);
        assert.deepEqual(Object.keys(task).sort(), ["creatorIdentityId", "initiator", "agentIdentityId", "state", "inputMessageId", "resultMessageId", "reportMessageId", "closedAt"].sort());
        const converted = await service.getConversation(metadataOnly.child.id), convertedTask = converted.thread!.task!;
        assert.equal(converted.messages.length, 2);
        const message = converted.messages.find(m => m.id === convertedTask.resultMessageId)!;
        assert.match(message.body, /Historical findings/); assert.match(message.body, /revision abc/);
        assert.match(message.body, /No full suite/); assert.deepEqual(message.to, []);
        assert.equal(message.sequence, 2);
        const replay = await service.transitionFocusedTask(metadataOnly.child.id, { actorIdentityId: f.agent.id,
          expectedStates: ["completed"], state: "completed", resultMessageId: message.id });
        assert.equal(replay.changed, false); assert.equal(replay.report!.id, metadataOnly.report!.id);
        const retained = await service.getConversation(unreported.child.id);
        assert.equal(retained.thread!.task!.reportMessageId,undefined);
        assert.ok(retained.messages.some(message=>message.id===retained.thread!.task!.resultMessageId));
        await assert.rejects(service.createFocusedTask(f.parent.id,{actorIdentityId:f.agent.id,agentIdentityId:f.agent.id,
          rootMessageId:f.root.id,requestId:saved.requestId,title:brief.title}), /retry/);
      } finally { await storage.close(); }
    }
    const after = await f.sql.execute("SELECT id,body,sequence,targets_json FROM messages ORDER BY id");
    for (const row of before.rows) assert.deepEqual(after.rows.find(m => m.id === row.id), row);
    assert.equal(after.rows.length, before.rows.length + 2);
    assert.deepEqual((await f.sql.execute("SELECT id,task_request_key,task_fingerprint FROM conversations ORDER BY id")).rows, retries.rows);
    assert.equal((await f.sql.execute({ sql: "SELECT sequence FROM human_read_cursors WHERE conversation_id=? AND identity_id=?", args: [saved.child.id, f.owner.id] })).rows[0]!.sequence, 2);
    await assert.rejects(f.sql.execute({ sql: "UPDATE conversations SET focused_task_json=? WHERE id=?", args: [JSON.stringify(saved.task), saved.child.id] }), /older writers are unsupported/);
    assert.deepEqual((await f.sql.execute("PRAGMA foreign_key_check")).rows, []);
  } finally { await f.close(); }
});

for (const state of ["pending", "starting", "running"]) test(`unfinished legacy ${state} task refuses migration atomically`, async () => {
  const f = await fixture();
  try {
    await f.legacy();
    const unfinished = await f.legacy({ state, result: false });
    const before = (await f.sql.execute("SELECT id,focused_task_json,next_sequence FROM conversations ORDER BY id")).rows;
    await assert.rejects(f.upgrade(), /Finish or inspect unfinished legacy delegated tasks/);
    assert.deepEqual((await f.sql.execute("SELECT id,focused_task_json,next_sequence FROM conversations ORDER BY id")).rows, before);
    assert.equal((await f.sql.execute("SELECT count(*) AS n FROM __drizzle_migrations WHERE created_at=1788314400011")).rows[0]!.n, 0);
    // Explicitly resolve under the old contract, then retry the upgrade.
    await f.sql.execute({ sql: "UPDATE conversations SET focused_task_json=? WHERE id=?", args: [JSON.stringify({ ...unfinished.task, state: "cancelled" }), unfinished.child.id] });
    const storage = await f.upgrade(); await storage.close();
  } finally { await f.close(); }
});

for (const reference of ["sourceMessageId", "seedMessageId", "reportMessageId"]) test(`invalid legacy ${reference} refuses migration without dropping history`, async () => {
  const f = await fixture();
  try {
    const old = await f.legacy({ source: true });
    const broken = { ...old.task, [reference]: f.root.id };
    await f.sql.execute({ sql: "UPDATE conversations SET focused_task_json=? WHERE id=?", args: [JSON.stringify(broken), old.child.id] });
    await assert.rejects(f.upgrade(), /reference is unavailable|instruction message is unavailable/);
    assert.equal((await f.sql.execute({ sql: "SELECT focused_task_json FROM conversations WHERE id=?", args: [old.child.id] })).rows[0]!.focused_task_json, JSON.stringify(broken));
  } finally { await f.close(); }
});

test("legacy tasks with a missing captured starting message require inspection", async () => {
  const f = await fixture();
  try {
    const old = await f.legacy();
    await f.sql.execute({ sql:"UPDATE conversations SET thread_context_json='[]' WHERE id=?", args:[old.child.id] });
    const before = (await f.sql.execute("SELECT id,body FROM messages ORDER BY id")).rows;
    await assert.rejects(f.upgrade(), /starting message is unavailable/);
    assert.deepEqual((await f.sql.execute("SELECT id,body FROM messages ORDER BY id")).rows,before);
  } finally { await f.close(); }
});
