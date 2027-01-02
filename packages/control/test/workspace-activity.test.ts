import test from "node:test";
import assert from "node:assert/strict";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { LocalControlBrowserSessions, LocalControlService, createLocalControlHttpServer } from "../src/server.ts";
import { LOCAL_CONTROL_PROTOCOL_VERSION } from "../src/contracts.ts";

test("workspace activity is browser-authenticated, member-scoped, rolls up threads and never probes Runtime", async t => {
  const core = await createConversationHttpServer({ port: 0 });
  t.after(() => core.close());
  const client = new ConversationClient(core.endpoint, { serviceToken: core.serviceToken });
  const owner = await client.createIdentity({ type: "human" });
  const member = await client.createIdentity({ type: "human" });
  const outsider = await client.createIdentity({ type: "human" });
  const agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "activity", name: "Activity" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: member.id, mentionHandle: "member" });
  await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
  const parent = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
  const root = await client.postMessage(parent.id, { participantId: owner.id, body: "Work" });
  const thread = await client.createThread(parent.id, { actorIdentityId: owner.id, rootMessageId: root.id });
  const otherWorkspace = await client.createWorkspace({ slug: "other-activity", name: "Other" });
  await client.addWorkspaceMember(otherWorkspace.id, { identityId: outsider.id, mentionHandle: "outsider", accessRole: "owner" });
  const other = await client.createConversation({ workspaceId: otherWorkspace.id, participantIds: [outsider.id] });
  let active = [parent.id, thread.id, other.id];
  const service = new LocalControlService({
    conversations: client,
    async routineConversationIds(workspaceId, actorId) {
      assert.equal(workspaceId, workspace.id);
      assert.equal(actorId, owner.id);
      return [parent.id];
    },
    bindings: { async listConversationBindings() { throw new Error("Activity must not inspect bindings"); } },
    runtimes: { private: { async status() { throw new Error("Activity must not probe Runtime"); } } },
    lifecycle: { available: true, activeConversationIds: () => active,
      async startConversationAgent() { assert.fail("Activity must not start agents"); },
      async replaceConversationAgent() { assert.fail("Activity must not replace agents"); },
      async stopConversationAgent() { assert.fail("Activity must not stop agents"); },
      async cancelCurrentConversationAgent() { assert.fail("Activity must not cancel agents"); } },
  });
  const sessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5174", currentHumanIdentityId: member.id });
  const control = await createLocalControlHttpServer({ service, browserSessions: sessions, port: 0 });
  t.after(() => control.close());
  const path = `${control.endpoint}/local/workspaces/${workspace.id}/activity`;
  assert.equal((await fetch(path)).status, 401);
  const boot = await fetch(sessions.issueLaunchUrl(control.endpoint), { redirect: "manual" });
  const headers = { cookie: boot.headers.get("set-cookie")!.split(";", 1)[0]! };
  const response = await fetch(path, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { protocolVersion: LOCAL_CONTROL_PROTOCOL_VERSION, workspaceId: workspace.id, workingConversationIds: [parent.id] });
  assert.deepEqual((await service.workspaceActivity(workspace.id, owner.id)).routineConversationIds, [parent.id]);
  active = [thread.id];
  assert.deepEqual((await service.workspaceActivity(workspace.id, member.id)).workingConversationIds, [parent.id]);
  active = [];
  assert.deepEqual((await service.workspaceActivity(workspace.id, member.id)).workingConversationIds, []);
  assert.equal((await fetch(`${control.endpoint}/local/workspaces/${otherWorkspace.id}/activity`, { headers })).status, 403);
  await assert.rejects(service.workspaceActivity(workspace.id, agent.id), { status: 403 });
  await client.updateWorkspaceMember(workspace.id, member.id, { actorIdentityId: owner.id, status: "disabled" });
  assert.equal((await fetch(path, { headers })).status, 403);
});

test("workspace activity rechecks membership after resolving active conversations", async t => {
  const core = await createConversationHttpServer({ port: 0 });
  t.after(() => core.close());
  const client = new ConversationClient(core.endpoint, { serviceToken: core.serviceToken });
  const human = await client.createIdentity({ type: "human" });
  const owner = await client.createIdentity({ type: "human" });
  const workspace = await client.createWorkspace({ slug: "activity-revoked", name: "Activity revoked" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "human" });
  const conversation = await client.createConversation({ workspaceId: workspace.id, participantIds: [human.id] });
  const service = new LocalControlService({ conversations: {
    getWorkspace: client.getWorkspace.bind(client), getIdentity: client.getIdentity.bind(client), listWorkspaceMembers: client.listWorkspaceMembers.bind(client),
    async getConversation(id) {
      const value = await client.getConversation(id);
      await client.updateWorkspaceMember(workspace.id, human.id, { actorIdentityId: owner.id, status: "disabled" });
      return value;
    },
  }, bindings: { async listConversationBindings() { return []; } }, runtimes: {},
  lifecycle: { available: true, activeConversationIds: () => [conversation.id],
    async startConversationAgent() {}, async replaceConversationAgent() {}, async stopConversationAgent() {}, async cancelCurrentConversationAgent() {} } });
  await assert.rejects(service.workspaceActivity(workspace.id, human.id), { status: 403 });
});
