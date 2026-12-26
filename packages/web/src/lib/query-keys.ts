export const queryKeys = {
  localCurrentSession: () => ["local", "session"] as const,
  localCapabilities: () => ["local", "capabilities"] as const,
  identities: () => ["identities"] as const,
  workspaces: () => ["workspaces"] as const,
  workspace: (workspaceId: string) => ["workspace", workspaceId] as const,
  workspaceMembers: (workspaceId: string) => ["workspace", workspaceId, "members"] as const,
  workspaceConversations: (workspaceId: string) => ["workspace", workspaceId, "conversations"] as const,
  workspaceFolders: (workspaceId: string) => ["workspace", workspaceId, "folders"] as const,
  workspaceActivity: (workspaceId: string, identityId?: string) => ["local", "workspace", workspaceId, "activity", identityId] as const,
  routines: (workspaceId: string, identityId: string) => ["local", "workspace", workspaceId, "routines", identityId] as const,
  workspaceConfiguration: (workspaceId: string) => ["workspace", workspaceId, "configuration"] as const,
  /** Metadata only; one-time secrets are never cached. */
  agentCredentials: (workspaceId: string) => ["local", "workspace", workspaceId, "agent-credentials"] as const,
  /** Conversations and threads selectable as key targets; loaded only while an access surface is open. */
  agentCredentialTargets: (workspaceId: string) => ["local", "workspace", workspaceId, "agent-credential-targets"] as const,
  conversationSettings: (conversationId: string) => ["local", "conversation", conversationId, "settings"] as const,
  conversationPresets: (workspaceId: string) => ["workspace", workspaceId, "conversation-presets"] as const,
  conversationCreationSetup: (conversationId: string) => ["local", "conversation", conversationId, "creation-setup"] as const,
  workspaceAgentConfiguration: (workspaceId: string, identityId: string) =>
    ["workspace", workspaceId, "agent", identityId, "configuration"] as const,
  workspaceRuntimeOptions: (workspaceId: string, runtimeAdapter: string) =>
    ["workspace", workspaceId, "runtime", runtimeAdapter, "options"] as const,
  agentRuntimeOptions: (workspaceId: string, identityId: string) =>
    ["workspace", workspaceId, "agent", identityId, "runtime-options"] as const,
  conversation: (conversationId: string) => ["conversation", conversationId] as const,
  conversationThreads: (conversationId: string) => ["conversation", conversationId, "threads"] as const,
  conversationMessages: (conversationId: string) => ["conversation", conversationId, "messages"] as const,
  localConversationAgentProfiles: (conversationId: string, identityId?: string) => ["local", "conversation", conversationId, "agent-profiles", identityId] as const,
  localConversationAgents: (conversationId: string) => ["local", "conversation", conversationId, "agents"] as const,
  /** Viewer-specific steering eligibility; never shared across identities or scopes. */
  steeringEligibility: (conversationId: string, viewerId: string, participantId: string) => ["local", "conversation", conversationId, "steering-eligibility", viewerId, participantId] as const,
  /** Viewer-specific pending/steering projection overlaid on public messages. */
  messageDeliveries: (conversationId: string, viewerId: string) => ["local", "conversation", conversationId, "message-deliveries", viewerId] as const,
  /** Prefixes covering every viewer/participant variant, for invalidation only. */
  steeringEligibilityAll: (conversationId: string) => ["local", "conversation", conversationId, "steering-eligibility"] as const,
  messageDeliveriesAll: (conversationId: string) => ["local", "conversation", conversationId, "message-deliveries"] as const,
  localSessionMarkers: (conversationId: string, identityId?: string) => ["local", "conversation", conversationId, "session-markers", identityId] as const,
  localConversationTurnFailures: (conversationId: string, identityId?: string) => ["local", "conversation", conversationId, "turn-failures", identityId] as const,
  localConversationLifecycle: (conversationId: string) => ["local", "conversation", conversationId, "lifecycle"] as const,
  conversationWorkingFolders: (conversationId: string) => ["local", "conversation", conversationId, "working-folders"] as const,
};
