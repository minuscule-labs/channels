import type { ConversationClient } from "@minu/channels-core/client";
import type { AgentCredentialRecord } from "@minu/channels-relay-storage-drizzle";
import { AgentCredentialError, type AgentCredentialService } from "./agent-credentials.ts";
import type { TerminalSessionScope } from "./terminal-sessions.ts";
import type { SurfaceActor } from "./work-surface-control.ts";

export type SurfaceCapability = "terminal.control" | "browser.control";
export interface SurfaceAdmission { scope: TerminalSessionScope; actor: SurfaceActor; recheck(): Promise<void> }
/** Mutation-specific authority. Never call execution from AgentConversationAuthorization.read. */
export class AgentWorkSurfaces {
  constructor(private readonly options: {
    credentials: Pick<AgentCredentialService, "authenticate" | "authorizeAdministrator">;
    conversations: Pick<ConversationClient, "getConversation">;
    resolveScope(id: string, identityId: string): Promise<{ workspaceId: string; conversationId: string }>;
  }) {}
  async admit(secret: string, conversationId: string, capability: SurfaceCapability): Promise<SurfaceAdmission> {
    if (!/^[\w-]{1,200}$/.test(conversationId)) throw new AgentCredentialError(400, "invalid_request");
    const first = await this.options.credentials.authenticate(secret);
    const denied = () => { throw new AgentCredentialError(404, "target_unavailable"); };
    const policy = async (record: AgentCredentialRecord) => {
      if (!record.capabilities.includes(capability)) denied();
      await this.options.credentials.authorizeAdministrator(record.workspaceId, record.principalIdentityId);
      const conversation = await this.options.conversations.getConversation(conversationId);
      if (conversation.workspaceId !== record.workspaceId || conversation.id !== conversationId) denied();
      const grants = record.scope.mode === "locked" ? [record.scope] : record.scope.grants;
      if (!grants.some(g => g.conversationId === conversationId || (g.includeThreads && g.conversationId === conversation.thread?.parentConversationId))) denied();
      if (conversation.thread) {
        const parent = await this.options.conversations.getConversation(conversation.thread.parentConversationId);
        if (parent.workspaceId !== record.workspaceId || parent.thread) denied();
        await this.options.resolveScope(parent.id, record.principalIdentityId);
      }
      const scope = await this.options.resolveScope(conversationId, record.principalIdentityId);
      if (scope.workspaceId !== record.workspaceId || scope.conversationId !== conversationId) denied();
      return { identityId: record.principalIdentityId, workspaceId: record.workspaceId, conversationId };
    };
    const scope = await policy(first);
    const recheck = async () => {
      await policy(first);
      // Final awaited operation sees revoke, expiry, rotation and scope edits during policy I/O.
      const current = await this.options.credentials.authenticate(secret);
      if (current.id !== first.id || current.revision !== first.revision || current.secretGeneration !== first.secretGeneration
        || current.workspaceId !== first.workspaceId || current.principalIdentityId !== first.principalIdentityId
        || Date.parse(current.expiresAt) <= Date.now()) denied();
    };
    await recheck();
    return { scope, actor: { kind: "agent", id: first.id, generation: first.secretGeneration }, recheck };
  }
}
