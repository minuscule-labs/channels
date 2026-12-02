import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationService, InMemoryConversationStorage, taskTitle, threadResultBody, type ConversationStorage } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

const resultBody = "Checked revision abc in a clean worktree.\n\nThe selected test failed; see [evidence](https://example.com/artifact). Full suite not run.";

for (const adapter of ["memory", "sqlite"] as const) test(`focused task transaction contract (${adapter})`, async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-focused-task-"));
  const url = `file:${join(directory, "channels.db")}`;
  let storage: ConversationStorage = adapter === "memory" ? new InMemoryConversationStorage() : await DrizzleLibSqlConversationStorage.open({ url });
  let service = new ConversationService(storage);
  try {
    const owner = await service.createIdentity({ type: "human" }), agent = await service.createIdentity({ type: "agent" });
    const workspace = await service.createWorkspace({ slug: "tasks", name: "Tasks" });
    await service.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
    await service.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
    const parent = await service.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
    const root = await service.createMessage(parent.id, { participantId: owner.id, body: "PUBLIC_PARENT_CONTEXT_SENTINEL", to: [] });
    const clarification = await service.createMessage(parent.id, { participantId: owner.id, body: "Clarification before task creation", to: [] });
    const input = { actorIdentityId: agent.id, agentIdentityId: agent.id, rootMessageId: root.id, requestId: "stable-request-001" };
    await assert.rejects(service.createFocusedTask(parent.id, input), /permission/);
    await service.setAgentTaskPolicy(parent.id, owner.id, "allowed");
    await assert.rejects(service.setAgentTaskPolicy(parent.id, agent.id, "allowed"));
    const [child, same] = await Promise.all([service.createFocusedTask(parent.id, input), service.createFocusedTask(parent.id, input)]);
    assert.equal(child.id, same.id);
    assert.deepEqual(child.thread.context.map(({ id, body }) => ({ id, body })),
      [root, clarification].map(({ id, body }) => ({ id, body })));
    const snapshot = structuredClone(child.thread.context);
    assert.equal((await service.getConversationMetadata(parent.id)).agentTaskPolicy, "allowed");
    assert.doesNotMatch(JSON.stringify(await service.listMessages(child.id)), /PUBLIC_PARENT_CONTEXT_SENTINEL/);
    assert.equal((await service.listMessages(child.id)).length, 0, "no duplicate brief/seed message");
    assert.equal(child.name, `Thread #${root.sequence}`);
    assert.equal(child.thread.task?.inputMessageId, root.id);
    assert.deepEqual(Object.keys(child.thread.task!).sort(), ["creatorIdentityId", "initiator", "agentIdentityId", "inputMessageId", "state"].sort());
    await assert.rejects(service.createFocusedTask(parent.id, { ...input, title: "Changed" }), /retry/);
    const discussion = await service.createThread(parent.id, { actorIdentityId: owner.id, rootMessageId: root.id });
    assert.deepEqual(child.thread.context, discussion.thread.context);
    await service.createMessage(parent.id, { participantId: owner.id, body: "Later parent discussion", to: [] });
    assert.deepEqual((await service.createFocusedTask(parent.id, input)).thread.context, snapshot);
    for (let n = 1; n < 5; n++) await service.createFocusedTask(parent.id, { ...input, requestId: `stable-request-${n}` });
    await assert.rejects(service.createFocusedTask(parent.id, { ...input, requestId: "sixth-task" }), /Five/);
    await service.createFocusedTask(parent.id, { ...input, actorIdentityId: owner.id, requestId: "human-task" });
    await assert.rejects(service.createFocusedTask(child.id, { ...input }), /Nested/);
    await service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["pending"], state: "starting" });
    await assert.rejects(service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["pending"], state: "starting" }), /state/);
    await service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["starting"], state: "running" });
    const completion = { actorIdentityId: agent.id, expectedStates: ["running" as const], state: "completed" as const, resultBody };
    const [first, replay] = await Promise.all([service.transitionFocusedTask(child.id, completion), service.transitionFocusedTask(child.id, completion)]);
    assert.equal(first.report?.id, replay.report?.id); assert.notEqual(first.changed, replay.changed);
    assert.deepEqual(first.report?.to, []); assert.match(first.report?.body ?? "", /View thread/);
    assert.equal((await service.listMessages(parent.id)).length, 4);
    const resultMessage = (await service.listMessages(child.id)).find(message => message.id === first.task.resultMessageId)!;
    assert.equal(resultMessage.body, resultBody); assert.equal(resultMessage.participantId, agent.id);
    assert.equal((await service.listMessages(child.id)).length, 1);
    assert.ok(first.report?.body.endsWith(resultBody));
    const referenced = await service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["completed"], state: "completed", resultMessageId: resultMessage.id });
    assert.equal(referenced.changed, false);
    await assert.rejects(service.transitionFocusedTask(child.id, { ...completion, resultBody: "Different result" }), /changed/);
    await assert.rejects(service.transitionFocusedTask(child.id, { ...completion, state: "blocked" }), /changed/);
    await assert.rejects(service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["completed"], state: "running" }));
    await assert.rejects(service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["completed"], state: "completed", resultMessageId: root.id }));
    await assert.rejects(service.createFocusedTask(parent.id, { ...input, requestId: "still-sixth" }), /Five/);
    await assert.rejects(service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["completed"], closeAdmission: { expiresAt: new Date(Date.now()+10000).toISOString() } }));
    await service.transitionFocusedTask(child.id, { actorIdentityId: owner.id, expectedStates: ["completed"], closeAdmission: { expiresAt: new Date(Date.now()+10000).toISOString() } });
    await assert.rejects(service.createMessage(child.id, { participantId: owner.id, body: "Cannot restart a closed task" }), /closed/);
    const retainedChild = await service.createFocusedTask(parent.id, { ...input, requestId: "replacement-slot", title: "Explicit title" });
    assert.equal(retainedChild.name, "Explicit title");
    await service.setAgentTaskPolicy(parent.id, owner.id, "approval_required");
    await assert.rejects(service.createFocusedTask(parent.id, input), /permission/);
    const retained = await service.transitionFocusedTask(retainedChild.id,{actorIdentityId:agent.id,expectedStates:["pending"],state:"blocked",resultBody:"Work stopped after permission revocation.",retainResultOnly:true});
    assert.ok(retained.task.resultMessageId); assert.equal(retained.report,undefined);
    assert.equal((await service.listMessages(parent.id)).length,4);
    await assert.rejects(service.transitionFocusedTask(retainedChild.id,{actorIdentityId:agent.id,expectedStates:["blocked"],state:"blocked",resultMessageId:retained.task.resultMessageId}), /permission/);
    await service.setAgentTaskPolicy(parent.id,owner.id,"allowed");
    const released = await service.transitionFocusedTask(retainedChild.id,{actorIdentityId:agent.id,expectedStates:["blocked"],state:"blocked",resultMessageId:retained.task.resultMessageId});
    assert.ok(released.report); assert.equal((await service.listMessages(retainedChild.id)).length,1);
    assert.equal((await service.listMessages(parent.id)).length,5);
    await assert.rejects(service.createFocusedTask(parent.id,{...input,requestId:"removed-fields",brief:{objective:"obsolete"}} as never));
    if (adapter === "sqlite") {
      await storage.close?.(); storage = await DrizzleLibSqlConversationStorage.open({ url }); service = new ConversationService(storage);
      const reopened = await service.getConversationMetadata(child.id);
      assert.equal((await service.listMessages(child.id)).find(message => message.id === reopened.thread?.task?.resultMessageId)?.body, resultBody); assert.ok(reopened.thread?.task?.closedAt);
      assert.deepEqual(reopened.thread?.context, snapshot); assert.equal((await service.listMessages(parent.id)).length, 5);
    }
  } finally { await storage.close?.(); await rm(directory, { recursive: true, force: true }); }
});

test("optional titles and normal result messages retain ordinary content bounds", () => {
  assert.equal(taskTitle(undefined), undefined); assert.equal(taskTitle(" "), undefined);
  assert.equal(taskTitle("Check evidence"), "Check evidence");
  assert.equal(threadResultBody(resultBody), resultBody);
  assert.throws(() => taskTitle("x".repeat(161)));
  assert.throws(() => threadResultBody({ summary: "Not a message" }));
  assert.throws(() => threadResultBody(" "));
  assert.throws(() => threadResultBody("x".repeat(65537)));
});
