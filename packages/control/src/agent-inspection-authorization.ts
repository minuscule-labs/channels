import { AgentConversationAuthorization, type AgentConversationAuthorizationOptions, type AgentConversationTarget } from "./agent-conversation-authorization.ts";
import { AgentCredentialError } from "./agent-credentials.ts";

export type AgentInspectionTarget = AgentConversationTarget;
export interface AgentInspectionAuthorizationOptions extends Omit<AgentConversationAuthorizationOptions, "capability" | "canAccessTarget"> {
  canInspectTarget(principalIdentityId: string, target: AgentConversationTarget["conversation"]): Promise<boolean>;
}

/** Compatibility boundary: inspection never gains content authority or changes its public error contract. */
export class AgentInspectionAuthorization extends AgentConversationAuthorization {
  constructor(options: AgentInspectionAuthorizationOptions) {
    super({ ...options, capability: "conversation.inspect", canAccessTarget: options.canInspectTarget });
  }
  async inspect<T>(secret: string, input: unknown, read: (target: AgentInspectionTarget) => Promise<T>,
    release: (value: T) => void, options: { signal?: AbortSignal } = {}): Promise<void> {
    try { await this.read(secret, input, read, release, options); }
    catch (error) {
      if (error instanceof AgentCredentialError && error.status === 503) throw new AgentCredentialError(503, "inspection_unavailable");
      throw error;
    }
  }
}
