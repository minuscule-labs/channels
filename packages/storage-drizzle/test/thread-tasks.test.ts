import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationService, InMemoryConversationStorage, taskBrief, taskResult, type ConversationStorage } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

const brief = { title: "Test with thread context", objective: "Check only the selected feature", constraints: [], decisions: [], acceptanceCriteria: ["Check result"], artifacts: [] };
const result = { outcome: "passed" as const, summary: "Selected check passed", testedState: "revision abc, clean worktree", checks: ["focused test"], artifacts: [], limits: ["Full suite not run"] };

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
    const input = { actorIdentityId: agent.id, agentIdentityId: agent.id, rootMessageId: root.id, requestId: "stable-request-001", brief };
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
    assert.equal((await service.listMessages(child.id)).length, 1);
    await assert.rejects(service.createFocusedTask(parent.id, { ...input, brief: { ...brief, objective: "Changed" } }), /retry/);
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
    const completion = { actorIdentityId: agent.id, expectedStates: ["running" as const], state: "completed" as const, result };
    const first = await service.transitionFocusedTask(child.id, completion), replay = await service.transitionFocusedTask(child.id, completion);
    assert.equal(first.report?.id, replay.report?.id); assert.equal(replay.changed, false);
    assert.deepEqual(first.report?.to, []); assert.match(first.report?.body ?? "", /View task thread/);
    assert.equal((await service.listMessages(parent.id)).length, 4);
    await assert.rejects(service.createFocusedTask(parent.id, { ...input, requestId: "still-sixth" }), /Five/);
    await assert.rejects(service.transitionFocusedTask(child.id, { actorIdentityId: agent.id, expectedStates: ["completed"], closeAdmission: { expiresAt: new Date(Date.now()+10000).toISOString() } }));
    await service.transitionFocusedTask(child.id, { actorIdentityId: owner.id, expectedStates: ["completed"], closeAdmission: { expiresAt: new Date(Date.now()+10000).toISOString() } });
    await assert.rejects(service.createMessage(child.id, { participantId: owner.id, body: "Cannot restart a closed task" }), /closed/);
    await service.createFocusedTask(parent.id, { ...input, requestId: "replacement-slot" });
    await service.setAgentTaskPolicy(parent.id, owner.id, "approval_required");
    await assert.rejects(service.createFocusedTask(parent.id, input), /permission/);
    if (adapter === "sqlite") {
      await storage.close?.(); storage = await DrizzleLibSqlConversationStorage.open({ url }); service = new ConversationService(storage);
      const reopened = await service.getConversationMetadata(child.id);
      assert.deepEqual(reopened.thread?.task?.result, result); assert.ok(reopened.thread?.task?.closedAt);
      assert.deepEqual(reopened.thread?.context, snapshot); assert.equal((await service.listMessages(parent.id)).length, 4);
    }
  } finally { await storage.close?.(); await rm(directory, { recursive: true, force: true }); }
});

test("focused brief/result strict bounds reject extra authority fields and preserve accepted content", () => {
  assert.deepEqual(taskBrief(brief), brief); assert.deepEqual(taskResult(result), result);
  assert.throws(() => taskBrief({ ...brief, parentId: "forged" }));
  assert.throws(() => taskBrief({ ...brief, objective: "x".repeat(6001) }));
  assert.throws(() => taskResult({ ...result, outcome: "probably" }));
  assert.throws(() => taskResult({ ...result, checks: Array(21).fill("check") }));
});
