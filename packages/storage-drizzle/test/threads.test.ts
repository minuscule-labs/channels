import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir, readdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConversationService, ConversationClient, createConversationHttpServer, ConversationThreadUnavailableError, createResourceId } from "@minu/channels-core";
import { fileURLToPath } from "node:url";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

test("thread snapshots, reply scopes and inherited administration survive libSQL reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-threads-"));
  const url = `file:${join(directory, "conversations.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url });
  let server = await createConversationHttpServer({ service: new ConversationService(storage) });
  try {
    let client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    const human = await client.createIdentity({ type: "human" });
    const agent = await client.createIdentity({ type: "agent" });
    const workspace = await client.createWorkspace({ slug: "threads", name: "Threads" });
    await client.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "you", accessRole: "owner" });
    await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
    const parent = await client.createConversation({ workspaceId: workspace.id, participantIds: [human.id, agent.id] });
    const root = await client.postMessage(parent.id, { participantId: human.id, body: "Root background" });
    const clarification = await client.postMessage(parent.id, { participantId: human.id, body: "Pre-creation clarification after the root" });
    const thread = await client.createThread(parent.id, { actorIdentityId: human.id, rootMessageId: root.id });
    const secondRoot = await client.postMessage(parent.id, { participantId: human.id, body: "Different root" });
    const sibling = await client.createThread(parent.id, { actorIdentityId: human.id, rootMessageId: secondRoot.id });
    const reply = await client.postMessage(thread.id, { participantId: human.id, body: "Thread reply" }, { idempotencyKey: "same-key" });
    await client.postMessage(sibling.id, { participantId: human.id, body: "Sibling reply" }, { idempotencyKey: "same-key" });
    const answer = await client.postResponse(thread.id, { participantId: agent.id, body: "Thread answer", triggerMessageId: reply.id, triggerSequence: reply.sequence });
    await client.updateConversationParticipants(parent.id, { actorIdentityId: human.id, expectedRosterRevision: 1, participantIds: [human.id] });
    await server.close();
    await storage.close();
    storage = await DrizzleLibSqlConversationStorage.open({ url });
    server = await createConversationHttpServer({ service: new ConversationService(storage) });
    client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
      const threads = await client.listThreads(parent.id);
      assert.deepEqual(threads.map(({ id, replyCount }) => [id, replyCount]), [[thread.id, 2], [sibling.id, 1]]);
      assert.equal((await client.createThread(parent.id, { actorIdentityId: human.id, rootMessageId: root.id })).id, thread.id);
      assert.equal((await client.getConversation(thread.id)).thread?.context[0]?.body, "Root background");
      assert.deepEqual((await client.getConversation(thread.id)).thread?.context.map(({ id }) => id), [root.id, clarification.id]);
      assert.deepEqual((await client.getConversation(thread.id)).participants.map(({ id }) => id), [human.id]);
      assert.equal((await client.getConversation(thread.id)).rosterRevision, 2);
      assert.deepEqual((await client.listMessages(thread.id)).map(({ body }) => body), ["Thread reply", "Thread answer"]);
      assert.equal((await client.postMessage(thread.id, { participantId: human.id, body: "Thread reply" }, { idempotencyKey: "same-key" })).id, reply.id);
      assert.equal((await client.listMessages(thread.id))[1]?.id, answer.message.id);
      assert.equal((await client.listMessages(parent.id)).length, 3);
      assert.deepEqual((await client.listWorkspaceConversations(workspace.id)).map(({ id }) => id), [parent.id]);
      await client.updateConversationLifecycle(parent.id, { actorIdentityId: human.id, state: "settled" });
      assert.equal((await client.getConversationLifecycle(thread.id)).state, "settled");
      await assert.rejects(client.postMessage(thread.id, { participantId: human.id, body: "Frozen" }), /frozen/);
      assert.equal(await storage.getCursor(thread.id, agent.id), answer.message.sequence);
      assert.equal(await storage.getCursor(sibling.id, agent.id), 1);
  } finally {
    await server.close();
    await storage.close();
    await rm(directory, { recursive: true, force: true });
  }
});


test("delegated thread commit revalidates authority atomically, races safely and survives reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-delegated-threads-"));
  const url = `file:${join(directory, "conversations.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url });
  const other = await DrizzleLibSqlConversationStorage.open({ url });
  const server = await createConversationHttpServer({ service: new ConversationService(storage) });
  try {
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
    const owner = await client.createIdentity({ type: "human" });
    const admin = await client.createIdentity({ type: "human" });
    const workspace = await client.createWorkspace({ slug: "delegated", name: "Delegated" });
    await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
    await client.addWorkspaceMember(workspace.id, { identityId: admin.id, mentionHandle: "admin", accessRole: "admin" });
    const parent = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, admin.id] });
    const root = await client.postMessage(parent.id, { participantId: owner.id, body: "Exactly retained root", to: [] });
    const candidate = { ...parent, id: createResourceId("conversation"), name: "Thread #1", messages: [],
      thread: { parentConversationId: parent.id, rootMessageId: root.id, context: [root] } };
    const options = { actorIdentityId: admin.id, expectedRosterRevision: parent.rosterRevision,
      administratorAdmission: { workspaceId: workspace.id, expiresAt: new Date(Date.now() + 60_000).toISOString(),
        externalAgent: { id: "external_agent_" + "a".repeat(24), displayName: "Codex" }, transport: "mcp" as const } };
    for (const invalid of [
      { ...options, expectedRosterRevision: 2 },
      { ...options, administratorAdmission: { ...options.administratorAdmission, workspaceId: "wrong" } },
      { ...options, administratorAdmission: { ...options.administratorAdmission, expiresAt: new Date(0).toISOString() } },
    ]) await assert.rejects(storage.commitHumanThread(candidate, invalid), ConversationThreadUnavailableError);
    assert.equal((await client.listThreads(parent.id)).length, 0);
    // A transaction that fails after inserting the child must roll the entire candidate back.
    await assert.rejects(storage.commitHumanThread({ ...candidate, participants: [parent.participants[0]!, parent.participants[0]!] }, options));
    assert.equal((await client.listThreads(parent.id)).length, 0);
    const raced = await Promise.allSettled([storage.commitHumanThread(candidate, options),
      other.commitHumanThread({ ...candidate, id: createResourceId("conversation") }, options)]);
    assert.ok(raced.some(result => result.status === "fulfilled"));
    const recovered = await other.commitHumanThread({ ...candidate, id: createResourceId("conversation") }, options);
    assert.equal((await client.listThreads(parent.id)).length, 1);
    assert.equal(recovered.created, false);
    const processRoot = await client.postMessage(parent.id, { participantId: owner.id, body: "Cross-process root", to: [] });
    const workerSource = `import {DrizzleLibSqlConversationStorage} from ${JSON.stringify(new URL("../src/storage.js", import.meta.url).href)};
      let input = ""; for await (const part of process.stdin) input += part;
      const {url,candidate,options} = JSON.parse(input); const storage = await DrizzleLibSqlConversationStorage.open({url});
      try { const result = await storage.commitHumanThread(candidate,options); process.stdout.write(JSON.stringify({id:result.conversation.id,created:result.created})); }
      finally { await storage.close(); }`;
    const worker = () => new Promise<{id:string;created:boolean}>((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", workerSource], { env: { PATH: process.env.PATH }, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
      child.once("error", reject); child.once("exit", code => { if (code !== 0) reject(new Error(stderr)); else { try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); } } });
      child.stdin.end(JSON.stringify({url,candidate:{...candidate,id:createResourceId("conversation"),thread:{...candidate.thread,rootMessageId:processRoot.id,context:[processRoot]}},options}));
    });
    const processes = await Promise.all([worker(), worker()]);
    assert.equal(processes[0]!.id, processes[1]!.id);
    assert.equal(processes.filter(result => result.created).length, 1);
    await storage.close(); storage = await DrizzleLibSqlConversationStorage.open({ url });
    assert.equal((await storage.commitHumanThread(candidate, options)).conversation.id, recovered.conversation.id);
    // Capture preserves the message content but seals its delivery revision.
    assert.deepEqual((await storage.getConversation(recovered.conversation.id))?.thread?.context,
      [{ ...root, delivery: { ...root.delivery!, state: "sealed" } }]);
    assert.deepEqual((await storage.getConversation(recovered.conversation.id))?.thread?.createdBy, { identityId: options.administratorAdmission.externalAgent.id, source: "api", externalAgent: options.administratorAdmission.externalAgent, authorizedByIdentityId: admin.id, transport: "mcp" });

    // Demotion is current at commit, including an otherwise identical replay.
    await other.updateWorkspaceMember({ ...(await other.getWorkspaceMember(workspace.id, admin.id))!, accessRole: "member", updatedAt: new Date().toISOString() },
      { ...parent.participants.find(p => p.id === admin.id)! }, (await other.getWorkspaceMember(workspace.id, admin.id))!.updatedAt);
    await assert.rejects(storage.commitHumanThread(candidate, { ...options, expectedRosterRevision: (await other.getConversationMetadata(parent.id))!.rosterRevision }), ConversationThreadUnavailableError);
    assert.equal((await storage.listWorkspaceConversations(workspace.id)).filter(c => c.thread).length, 2);
  } finally { await server.close(); await storage.close(); await other.close(); await rm(directory, { recursive: true, force: true }); }
});


for (const previousMigration of [14, 17]) test(`thread creator migration preserves legacy identity and snapshot after migration ${previousMigration}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-thread-upgrade-"));
  const migrations = join(directory, "old-migrations");
  await mkdir(join(migrations, "meta"), { recursive: true });
  const source = fileURLToPath(new URL("../../drizzle/", import.meta.url));
  const journal = JSON.parse(await readFile(join(source, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= previousMigration);
  await writeFile(join(migrations, "meta/_journal.json"), JSON.stringify(journal));
  const oldFiles = new Set(journal.entries.map((entry: { tag: string }) => `${entry.tag}.sql`));
  for (const name of await readdir(source)) if (oldFiles.has(name)) await copyFile(join(source, name), join(migrations, name));
  const url = `file:${join(directory, "legacy.db")}`;
  let storage = await DrizzleLibSqlConversationStorage.open({ url, migrationsFolder: migrations });
  try {
    const stamp = new Date().toISOString();
    const human = { id: "legacy-human", type: "human" as const, status: "active" as const, createdAt: stamp, updatedAt: stamp };
    await storage.createIdentity(human);
    await storage.createWorkspace({ id: "legacy-workspace", slug: "legacy", name: "Legacy", status: "active", createdAt: stamp, updatedAt: stamp });
    const client = createClient({ url });
    const context = [{ id: "legacy-message", conversationId: "legacy-parent", sequence: 1, participantId: human.id, to: [], body: "Legacy background", createdAt: stamp }];
    try {
    // Seed rows using the old column shape; current readers intentionally expect the new schema only after upgrade.
    await client.execute({ sql: "INSERT INTO conversations (id,workspace_id,name,created_at,next_sequence,roster_revision) VALUES (?,?,?,?,2,1)", args: ["legacy-parent","legacy-workspace","Legacy parent",stamp] });
    await client.execute({ sql: "INSERT INTO workspace_members (workspace_id,identity_id,mention_handle,access_role,status,joined_at,updated_at) VALUES (?,?,?,'owner','active',?,?)", args: ["legacy-workspace",human.id,"owner",stamp,stamp] });
    await client.execute({ sql: "INSERT INTO participants (conversation_id,id,type,status,position) VALUES (?,?,'human','active',0)", args: ["legacy-parent",human.id] });
    await client.execute({ sql: "INSERT INTO messages (id,conversation_id,sequence,participant_id,targets_json,body,created_at) VALUES (?,?,1,?,'[]',?,?)", args: ["legacy-message","legacy-parent",human.id,"Legacy background",stamp] });
    await client.execute({ sql: "INSERT INTO conversations (id,workspace_id,name,created_at,next_sequence,roster_revision,parent_conversation_id,root_message_id,thread_context_json) VALUES (?,?,?,?,1,1,?,?,?)", args: ["legacy-thread","legacy-workspace","Legacy thread",stamp,"legacy-parent","legacy-message",JSON.stringify(context)] });
    } finally { client.close(); }
    await storage.close(); storage = await DrizzleLibSqlConversationStorage.open({ url });
    const thread = await storage.getConversation("legacy-thread");
    assert.equal(thread?.thread?.rootMessageId, "legacy-message");
    assert.deepEqual(thread?.thread?.context, context);
    assert.equal(thread?.thread?.createdBy, undefined);
    assert.equal(thread?.thread?.task, undefined);
    assert.equal((await storage.getConversationMetadata("legacy-parent"))?.agentTaskPolicy, undefined);
    const replay = await new ConversationService(storage).createThread("legacy-parent", { actorIdentityId: human.id, rootMessageId: "legacy-message",
      administratorAdmission: { workspaceId: "legacy-workspace", expiresAt: new Date(Date.now() + 5000).toISOString() } });
    assert.equal(replay.id, "legacy-thread"); assert.equal(replay.thread.createdBy, undefined); assert.deepEqual(replay.thread.context, context);
  } finally { await storage.close(); await rm(directory, { recursive: true, force: true }); }
});
