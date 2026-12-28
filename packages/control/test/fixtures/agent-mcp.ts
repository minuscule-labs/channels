import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DrizzleLibSqlConversationStorage } from "@minu/channels-storage-drizzle";
import { ConversationService, createConversationHttpServer } from "@minu/channels-core";
import { ConversationClient } from "@minu/channels-core/client";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import type { AgentCredentialIssue } from "../../src/agent-credentials.ts";
import { createLocalControlDaemon } from "../../src/daemon.ts";

/** Disposable real daemon/credential HTTP/SQLite fixture; never opens the installed product. */
export async function createMcpInspectionFixture(options: { capabilities?: AgentCredentialIssue["credential"]["capabilities"]; includeThreads?: boolean; persistentConversations?: boolean; now?: () => Date } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "channels-local-mcp-"));
  let conversations: DrizzleLibSqlConversationStorage | undefined;
  let core: Awaited<ReturnType<typeof createConversationHttpServer>> | undefined;
  let daemon: Awaited<ReturnType<typeof createLocalControlDaemon>> | undefined;
  let store: DrizzleLibSqlRelayStorage | undefined;
  const close = async () => {
    await daemon?.close(); await store?.close(); await core?.close(); await conversations?.close();
    await rm(directory, { recursive: true, force: true });
  };
  try {
    if (options.persistentConversations) conversations = await DrizzleLibSqlConversationStorage.open({ url: `file:${join(directory, "conversations.db")}` });
    core = await createConversationHttpServer(conversations ? { service: new ConversationService(conversations) } : {});
    const client = new ConversationClient(core.endpoint, { serviceToken: core.serviceToken });
    const owner = await client.createIdentity({ type: "human", displayName: "MCP fixture owner" });
    const agent = await client.createIdentity({ type: "agent", displayName: "MCP fixture agent" });
    const workspace = await client.createWorkspace({ slug: "local-mcp", name: "Local MCP fixture" });
    await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
    await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
    const conversation = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id], name: "Inspectable" });
    const denied = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id], name: "Not granted" });
    const relayPath = join(directory, "relay.db");
    store = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(relayPath) });
    daemon = await createLocalControlDaemon({ currentHumanIdentityId: owner.id, now: options.now, conversationsEndpoint: core.endpoint,
      conversationsServiceToken: core.serviceToken, relayDatabasePath: relayPath, webUrl: "http://127.0.0.1:5174", port: 0,
      runtimes: {}, recordAgentDiagnostics: false, autoResumeOfflineAgents: false });
    const bootstrap = await fetch(daemon.issueBrowserLaunchUrl(), { redirect: "manual" });
    const cookie = bootstrap.headers.get("set-cookie")!.split(";", 1)[0]!;
    const adminPath = `${daemon.endpoint}/local/workspaces/${workspace.id}/agent-credentials`;
    const created = await fetch(adminPath, { method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ requestId: randomUUID(), name: "Local MCP fixture",
        capabilities: options.capabilities ?? ["conversation.inspect"], scope: { mode: "locked", conversationId: conversation.id, includeThreads: options.includeThreads ?? false } }) });
    assert.equal(created.status, 201);
    const issue = await created.json() as AgentCredentialIssue;
    return { directory, client, conversation, denied, owner, agent, workspace, store, issue, cookie, apiOrigin: daemon.endpoint, close,
      async revoke() {
        const result = await fetch(`${adminPath}/${issue.credential.id}/revoke`, { method: "POST",
          headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ expectedRevision: issue.credential.revision }) });
        assert.equal(result.status, 200); await result.json();
      } };
  } catch (error) { await close(); throw error; }
}
