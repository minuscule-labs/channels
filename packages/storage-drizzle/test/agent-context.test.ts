import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { ConversationService, InMemoryConversationStorage, type ConversationStorage, type AgentContextInput, type AgentContextResult, type ConversationMessage } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

async function fixture(durable: boolean) {
  const directory = await mkdtemp(join(tmpdir(), "channels-native-context-"));
  const url = `file:${join(directory, "context.db")}`;
  const storage: ConversationStorage = durable ? await DrizzleLibSqlConversationStorage.open({ url }) : new InMemoryConversationStorage();
  const service = new ConversationService(storage);
  const human = await service.createIdentity({ type: "human", displayName: "Owner" });
  const agent = await service.createIdentity({ type: "agent", displayName: "Native reader" });
  const otherAgent = await service.createIdentity({ type: "agent", displayName: "Other reader" });
  const workspace = await service.createWorkspace({ slug: "native", name: "Native" });
  const foreign = await service.createWorkspace({ slug: "foreign", name: "Foreign" });
  for (const ws of [workspace, foreign]) for (const [index, identity] of [human, agent, otherAgent].entries()) {
    await service.addWorkspaceMember(ws.id, { identityId: identity.id, mentionHandle: `p${index}`, accessRole: index === 0 ? "owner" : "member" });
  }
  const conversation = (name: string, visible = true, workspaceId = workspace.id) => service.createConversation({ workspaceId, name, participantIds: visible ? [human.id, agent.id] : [human.id] });
  let serial = 0;
  const post = (conversationId: string, body: string, state: "pending" | "sealed" = "sealed") => storage.appendMessage({
    id: `message_native_${++serial}`, conversationId, participantId: human.id, to: [], body,
    createdAt: new Date(Date.UTC(2026, 0, 1) + serial * 1000).toISOString(),
    delivery: { revision: 1, kind: "queued", state, editable: state === "pending" },
  });
  const read = (input: AgentContextInput, identityId = agent.id) => service.readAgentContext(workspace.id, identityId, input);
  const close = async () => { if (storage instanceof DrizzleLibSqlConversationStorage) storage.close(); await rm(directory, { recursive: true, force: true }); };
  return { directory, url, storage, service, human, agent, otherAgent, workspace, foreign, conversation, post, read, close };
}
function ids(result: AgentContextResult) { return result.messages?.map(message => message.id) ?? []; }

for (const durable of [false, true]) {
  const label = durable ? "SQLite" : "memory";
  test(`${label} native discovery/search filters access before pagination and inherits thread authority`, async () => {
    const f = await fixture(durable);
    try {
      const denied1 = await f.conversation("AT-1654 inaccessible first", false);
      const allowed1 = await f.conversation("AT-1654 permitted first");
      const denied2 = await f.conversation("AT-1654 inaccessible middle", false);
      const allowed2 = await f.conversation("AT-1654 permitted second");
      const foreign = await f.conversation("AT-1654 foreign", true, f.foreign.id);
      await f.post(allowed1.id, "AT-1654 allowed old");
      await f.post(denied1.id, "AT-1654 denied token first");
      const allowedHit = await f.post(allowed2.id, "AT-1654 allowed new");
      await f.post(denied2.id, "AT-1654 denied token middle");
      await f.post(foreign.id, "AT-1654 foreign token");
      const root = await f.post(allowed1.id, "ROOT_CONTEXT_MUST_NOT_LEAK");
      const thread = await f.service.createThread(allowed1.id, { actorIdentityId: f.human.id, rootMessageId: root.id });
      const reply = await f.post(thread.id, "AT-1654 permitted thread match");
      const first = await f.read({ operation: "conversations", query: "at-1654", limit: 1 });
      assert.deepEqual(first.conversations?.map(item => item.id), [allowed1.id]);
      assert.ok(first.nextCursor);
      const second = await f.read({ operation: "conversations", query: "at-1654", limit: 1, cursor: first.nextCursor });
      assert.deepEqual(second.conversations?.map(item => item.id), [allowed2.id]);
      assert.equal(second.nextCursor, undefined);
      const newest = await f.read({ operation: "search", query: "AT-1654", limit: 1 });
      assert.deepEqual(ids(newest), [reply.id]);
      assert.match(newest.messages![0]!.link, new RegExp(`threadId=${thread.id}&threadMessage=${reply.sequence}#message-${root.sequence}`));
      const next = await f.read({ operation: "search", query: "at-1654", limit: 1, cursor: newest.nextCursor });
      assert.deepEqual(ids(next), [allowedHit.id]);
      assert.ok(next.nextCursor);
      const last = await f.read({ operation: "search", query: "AT-1654", limit: 1, cursor: next.nextCursor });
      assert.equal(last.messages?.length, 1);
      assert.equal(last.nextCursor, undefined);
      assert.ok(!JSON.stringify([first, second, newest, next, last]).includes("denied token"));
      const scoped = await f.read({ operation: "search", query: "AT-1654", conversationId: allowed1.id });
      assert.equal(scoped.messages?.length, 2);
      assert.ok(scoped.messages?.every(item => item.conversationId === allowed1.id || item.conversationId === thread.id));
      const threads = await f.read({ operation: "threads", conversationId: allowed1.id });
      assert.deepEqual(threads.threads?.map(item => item.id), [thread.id]);
      assert.ok(!JSON.stringify([threads, newest]).includes("ROOT_CONTEXT_MUST_NOT_LEAK"));
      assert.ok(!JSON.stringify(threads).includes("context"));
      const inspected = await f.read({ operation: "inspect", conversationId: thread.id });
      assert.deepEqual(inspected.participants?.map(item => item.identityId), [f.human.id, f.agent.id]);
      for (const operation of ["messages", "inspect", "threads"] as const) await assert.rejects(f.read({ operation, conversationId: denied1.id }), /unavailable/);
      await assert.rejects(f.read({ operation: "search", query: "AT-1654", conversationId: foreign.id }), /unavailable/);
      await assert.rejects(f.read({ operation: "conversations", query: "different", cursor: first.nextCursor }), /cursor/);
      await assert.rejects(f.read({ operation: "search", query: "changed", cursor: newest.nextCursor }), /cursor/);
      await assert.rejects(f.read({ operation: "search", query: "AT-1654", cursor: newest.nextCursor }, f.otherAgent.id), /cursor/);
      assert.deepEqual(ids(await f.read({ operation: "search", query: "denied token" })), []);
      // Revocation applies to old cursors and inherited thread reads, not just new discovery.
      const parent = await f.service.getConversationMetadata(allowed1.id);
      await f.service.updateConversationParticipants(allowed1.id, { actorIdentityId: f.human.id, expectedRosterRevision: parent.rosterRevision, participantIds: [f.human.id] });
      await assert.rejects(f.read({ operation: "messages", conversationId: thread.id }), /unavailable/);
      const afterRemoval = await f.read({ operation: "search", query: "AT-1654", cursor: newest.nextCursor });
      assert.deepEqual(ids(afterRemoval), [allowedHit.id]);
    } finally { await f.close(); }
  });

  test(`${label} native reads filter hidden rows, seal exact revisions and preserve chronological continuation`, async () => {
    const f = await fixture(durable);
    try {
      const parent = await f.conversation("history");
      const a = await f.post(parent.id, "first visible");
      const canceled = await f.post(parent.id, "hidden canceled", "pending");
      await f.storage.mutatePendingMessage({ conversationId: parent.id, messageId: canceled.id, revision: 1 }, f.human.id, { type: "cancel" });
      const b = await f.post(parent.id, "second pending", "pending");
      const steering = await f.post(parent.id, "hidden steering", "pending");
      if (durable) {
        const client = createClient({ url: f.url });
        try { await client.execute({ sql: "UPDATE messages SET delivery_state = 'steering' WHERE id = ?", args: [steering.id] }); }
        finally { client.close(); }
      } else {
        // In-memory storage preserves delivery kind; create a steering row through its normal storage input.
        await f.storage.mutatePendingMessage({ conversationId: parent.id, messageId: steering.id, revision: 1 }, f.human.id, { type: "cancel" });
        await f.storage.appendMessage({ id: "message_steer", conversationId: parent.id, participantId: f.human.id, to: [], body: "hidden steering", createdAt: steering.createdAt, delivery: { revision: 1, kind: "steering", state: "sealed", editable: false } });
      }
      const c = await f.post(parent.id, "third visible");
      const beforeCursor = await f.storage.getCursor(parent.id, f.agent.id);
      const recent = await f.read({ operation: "messages", conversationId: parent.id, limit: 2 });
      assert.deepEqual(ids(recent), [b.id, c.id]);
      assert.equal(recent.moreHistory, true);
      assert.ok(recent.continuation && "beforeSequence" in recent.continuation);
      const older = await f.read({ operation: "messages", conversationId: parent.id, limit: 2, ...recent.continuation });
      assert.deepEqual(ids(older), [a.id]);
      assert.equal(older.moreHistory, false);
      const forward = await f.read({ operation: "messages", conversationId: parent.id, afterSequence: a.sequence, limit: 1 });
      assert.deepEqual(ids(forward), [b.id]);
      assert.deepEqual(forward.continuation, { afterSequence: b.sequence });
      assert.equal((await f.storage.listMessages(parent.id))?.find(item => item.id === b.id)?.delivery?.state, "sealed");
      assert.equal(await f.storage.getCursor(parent.id, f.agent.id), beforeCursor);
      assert.deepEqual(ids(await f.read({ operation: "search", query: "hidden" })), []);
      const pending = await f.post(parent.id, "exact revision old", "pending");
      const original = f.storage.searchMessages.bind(f.storage);
      f.storage.searchMessages = async query => {
        const selected = await original(query);
        await f.storage.mutatePendingMessage({ conversationId: parent.id, messageId: pending.id, revision: 1 }, f.human.id, { type: "edit", body: "new revision" });
        return selected;
      };
      await assert.rejects(f.read({ operation: "search", query: "exact revision old" }), /unavailable/);
      assert.equal((await f.storage.listMessages(parent.id))?.find(item => item.id === pending.id)?.delivery?.state, "pending");
    } finally { await f.close(); }
  });

  test(`${label} final native admission rejects membership loss and oversized escaped messages without skipping`, async () => {
    const f = await fixture(durable);
    try {
      const parent = await f.conversation("races");
      const large = await f.post(parent.id, "\\".repeat(30_000));
      const small = await f.post(parent.id, "small recent item");
      const page = await f.read({ operation: "messages", conversationId: parent.id, limit: 2 });
      assert.deepEqual(ids(page), [small.id]);
      assert.deepEqual(page.continuation, { beforeSequence: small.sequence });
      await assert.rejects(f.read({ operation: "messages", conversationId: parent.id, ...page.continuation }), /exceeds response limit/);
      const pending = await f.post(parent.id, "not released after removal", "pending");
      const original = f.storage.listAgentMessages.bind(f.storage);
      f.storage.listAgentMessages = async query => {
        const rows = await original(query);
        const meta = await f.service.getConversationMetadata(parent.id);
        await f.service.updateConversationParticipants(parent.id, { actorIdentityId: f.human.id, expectedRosterRevision: meta.rosterRevision, participantIds: [f.human.id] });
        return rows;
      };
      await assert.rejects(f.read({ operation: "messages", conversationId: parent.id, afterSequence: large.sequence }), /unavailable/);
      assert.equal((await f.storage.listMessages(parent.id))?.find(item => item.id === pending.id)?.delivery?.state, "pending");
      await f.service.updateWorkspaceMember(f.workspace.id, f.agent.id, { actorIdentityId: f.human.id, status: "disabled" });
      await assert.rejects(f.read({ operation: "conversations" }), /unavailable/);
    } finally { await f.close(); }
  });
}

test("SQLite native context preserves history, exact admission seals and revocations across close/reopen", async () => {
  const f = await fixture(true);
  let storage = f.storage as DrizzleLibSqlConversationStorage;
  try {
    const permitted = await f.conversation("persistent native history");
    const removed = await f.conversation("removed native membership");
    const disabled = await f.service.createConversation({ workspaceId: f.workspace.id, name: "disabled native reader", participantIds: [f.human.id, f.otherAgent.id] });
    const pending = await f.post(permitted.id, "persisted search marker", "pending");
    const untouched = await f.post(permitted.id, "unconsumed pending revision", "pending");
    await f.post(removed.id, "removed target marker");
    await f.post(disabled.id, "disabled agent marker");
    const cursorBefore = await storage.getCursor(permitted.id, f.agent.id);
    const initial = await f.read({ operation: "search", query: "persisted search marker" });
    assert.deepEqual(ids(initial), [pending.id]);
    assert.equal(await storage.mutatePendingMessage({ conversationId: permitted.id, messageId: pending.id, revision: 1 }, f.human.id, { type: "edit", body: "must remain sealed" }), false);
    const roster = await f.service.getConversationMetadata(removed.id);
    await f.service.updateConversationParticipants(removed.id, { actorIdentityId: f.human.id, expectedRosterRevision: roster.rosterRevision, participantIds: [f.human.id] });
    await f.service.updateWorkspaceMember(f.workspace.id, f.otherAgent.id, { actorIdentityId: f.human.id, status: "disabled" });

    await storage.close();
    storage = await DrizzleLibSqlConversationStorage.open({ url: f.url });
    const service = new ConversationService(storage);
    const saved = await storage.listMessages(permitted.id);
    assert.equal(saved?.find(message => message.id === pending.id)?.delivery?.state, "sealed");
    assert.equal(saved?.find(message => message.id === untouched.id)?.delivery?.state, "pending");
    assert.equal(await storage.getCursor(permitted.id, f.agent.id), cursorBefore);
    const repeated = await service.readAgentContext(f.workspace.id, f.agent.id, { operation: "search", query: "persisted search marker" });
    assert.deepEqual(repeated, initial);
    const full = await service.readAgentContext(f.workspace.id, f.agent.id, { operation: "messages", conversationId: permitted.id });
    assert.equal(full.messages?.find(message => message.id === pending.id)?.body, "persisted search marker");
    assert.equal(await storage.getCursor(permitted.id, f.agent.id), cursorBefore);
    await assert.rejects(service.readAgentContext(f.workspace.id, f.agent.id, { operation: "messages", conversationId: removed.id }), /unavailable/);
    await assert.rejects(service.readAgentContext(f.workspace.id, f.otherAgent.id, { operation: "messages", conversationId: disabled.id }), /unavailable/);
    assert.deepEqual(ids(await service.readAgentContext(f.workspace.id, f.agent.id, { operation: "search", query: "removed target marker" })), []);
  } finally { await storage.close(); await rm(f.directory, { recursive: true, force: true }); }
});


for (const durable of [false,true]) test(`${durable ? "SQLite" : "memory"} approved autonomy reviews recent channels, writes as itself and revokes atomically`, async () => {
  const f=await fixture(durable);
  try {
    const a=await f.conversation("Older engineering",false), b=await f.conversation("Other engineering",false);
    const foreign=await f.conversation("Foreign autonomy canary",false,f.foreign.id);
    const first=await f.service.createMessage(a.id,{participantId:f.human.id,body:"Release pending",to:[]});
    const second=await f.service.createMessage(b.id,{participantId:f.human.id,body:"Other work",to:[]});
    const thread=await f.service.createThread(a.id,{actorIdentityId:f.human.id,rootMessageId:first.id});
    await f.service.createMessage(thread.id,{participantId:f.human.id,body:"New engineering activity",to:[]});
    assert.equal((await f.service.listWorkspaceMembers(f.workspace.id)).find(m=>m.identityId===f.agent.id)?.manageChannels ?? false,false);
    await assert.rejects(f.read({operation:"messages",conversationId:a.id}));
    await assert.rejects(f.service.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.agent.id,manageChannels:true}));
    await f.service.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.human.id,manageChannels:true});
    const recent=await f.read({operation:"conversations",sort:"recent",since:first.createdAt,limit:1});
    assert.equal(recent.conversations?.[0]?.id,a.id);
    const next=await f.read({operation:"conversations",sort:"recent",since:first.createdAt,limit:1,cursor:recent.nextCursor});
    assert.equal(next.conversations?.[0]?.id,b.id);
    assert.ok(!(await f.read({operation:"conversations"})).conversations?.some(c=>c.id===foreign.id));
    assert.equal((await f.read({operation:"search",query:"engineering activity"})).messages?.[0]?.conversationId,thread.id);
    assert.equal((await f.read({operation:"messages",conversationId:thread.id})).messages?.[0]?.body,"New engineering activity");
    const input={operation:"post" as const,conversationId:b.id,requestId:"autonomy-post-request-01",body:"My review",to:[]};
    const receipt=await f.service.mutateAgentConversation(f.workspace.id,f.agent.id,input);
    assert.equal((await f.service.mutateAgentConversation(f.workspace.id,f.agent.id,input)).messageId,receipt.messageId);
    await assert.rejects(f.service.mutateAgentConversation(f.workspace.id,f.agent.id,{...input,body:"Changed payload"}));
    assert.equal((await f.service.getConversation(b.id)).messages.find(m=>m.id===receipt.messageId)?.participantId,f.agent.id);
    const created=await f.service.mutateAgentConversation(f.workspace.id,f.agent.id,{operation:"thread",conversationId:b.id,rootMessageId:second.id});
    const origin=(await f.service.getConversation(created.conversationId)).thread!.createdBy!;
    assert.equal(origin.identityId,f.agent.id);assert.equal(origin.transport,"native");assert.equal(origin.displayName,"Native reader");
    const report={operation:"report" as const,conversationId:created.conversationId,requestId:"autonomy-report-request1",body:"Review done"};
    const reported=await f.service.mutateAgentConversation(f.workspace.id,f.agent.id,report);
    assert.equal((await f.service.mutateAgentConversation(f.workspace.id,f.agent.id,report)).messageId,reported.messageId);
    assert.equal((await f.service.getConversation(b.id)).messages.length,3);
    assert.ok(!(await f.service.getConversation(b.id)).participants.some(p=>p.id===f.agent.id));
    await assert.rejects(f.service.mutateAgentConversation(f.workspace.id,f.agent.id,{...input,conversationId:foreign.id,requestId:"foreign-post-request-0001"}));
    const asking=await f.conversation("Agent request",true);
    const taskRoot=await f.service.createMessage(asking.id,{participantId:f.human.id,to:[],body:"Check engineering"});
    const task=await f.service.createFocusedTask(asking.id,{actorIdentityId:f.agent.id,agentIdentityId:f.agent.id,rootMessageId:taskRoot.id,requestId:"approved-task-no-flag-01"});
    assert.equal(task.thread.task?.state,"pending");
    assert.notEqual((await f.service.getConversationMetadata(asking.id)).agentTaskPolicy,"allowed");
    await f.service.updateWorkspaceMember(f.workspace.id,f.agent.id,{actorIdentityId:f.human.id,manageChannels:false});
    await assert.rejects(f.read({operation:"messages",conversationId:a.id}));
    await assert.rejects(f.service.mutateAgentConversation(f.workspace.id,f.agent.id,input));
    // Bypass the earlier service admission to model revocation during an awaited write.
    await assert.rejects(f.storage.commitAgentMessage({id:"message_late_write",conversationId:b.id,participantId:f.agent.id,body:"Late",to:[],createdAt:new Date().toISOString()},"late-write","fingerprint",f.workspace.id));
    await assert.rejects(f.storage.commitThreadReport({id:"message_late_report",conversationId:b.id,participantId:f.agent.id,body:"Late report",to:[],createdAt:new Date().toISOString()},"late-report","fingerprint",{threadId:created.conversationId,expiresAt:new Date(Date.now()+5000).toISOString()}));
    assert.equal((await f.service.getConversation(b.id)).messages.length,3);
  } finally { await f.close(); }
});

test("SQLite Workspace agent approval persists and revocation survives restart without a roster change",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"agent-approval-persist-"));
  const url=`file:${join(directory,"approval.db")}`;
  let storage=await DrizzleLibSqlConversationStorage.open({url});
  try{
    let service=new ConversationService(storage);
    const owner=await service.createIdentity({type:"human"}), agent=await service.createIdentity({type:"agent"});
    const workspace=await service.createWorkspace({slug:"persist",name:"Persist"});
    await service.addWorkspaceMember(workspace.id,{identityId:owner.id,mentionHandle:"owner",accessRole:"owner"});
    await service.addWorkspaceMember(workspace.id,{identityId:agent.id,mentionHandle:"agent"});
    const target=await service.createConversation({workspaceId:workspace.id,participantIds:[owner.id]});
    await service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:owner.id,manageChannels:true});
    storage.close();storage=await DrizzleLibSqlConversationStorage.open({url});service=new ConversationService(storage);
    assert.equal((await service.listWorkspaceMembers(workspace.id)).find(m=>m.identityId===agent.id)?.manageChannels,true);
    assert.equal((await service.readAgentContext(workspace.id,agent.id,{operation:"conversations"})).conversations?.[0]?.id,target.id);
    await service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:owner.id,manageChannels:false});
    storage.close();storage=await DrizzleLibSqlConversationStorage.open({url});service=new ConversationService(storage);
    await assert.rejects(service.readAgentContext(workspace.id,agent.id,{operation:"messages",conversationId:target.id}));
    assert.equal((await service.getConversation(target.id)).participants.length,1);
  }finally{storage.close();await rm(directory,{recursive:true,force:true});}
});

test("terminal origin checks reject routine deliveries, mixed batches and foreign messages", async t => {
  const f = await fixture(true);
  t.after(f.close);
  const storage = f.storage;
  assert.ok(storage instanceof DrizzleLibSqlConversationStorage);
  const conversation = await f.conversation("Interactive terminal");
  const input = { participantId: f.human.id, body: "Identical text", to: [f.agent.id] };
  const manual = await f.service.createMessage(conversation.id, input);
  const keyed = await f.service.createMessage(conversation.id, input, "browser-request");
  const routine = await f.service.createMessage(conversation.id, input, "routine:daily:1:123");
  const allowed = (...ids: string[]) => storage.isInteractiveRequest(conversation.id, f.human.id, ids);
  assert.ok(await allowed(manual.id, keyed.id));
  assert.equal(await allowed(routine.id), false);
  assert.equal(await allowed(manual.id, routine.id), false);
  assert.equal(await allowed("missing"), false);
  assert.equal(await storage.isInteractiveRequest(conversation.id, f.agent.id, [manual.id]), false);
});
