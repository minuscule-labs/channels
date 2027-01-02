import type { LocalConversationSessionMarkers } from "./contracts.ts";
import type { LocalConversationAgentProfiles } from "./contracts.ts";
import type {
  ConversationMetadata,
  EffectiveConversationLifecycle,
  ConversationLifecycleState,
  ConversationMessage,
  CreateMessageInput,
} from "@minu/channels-core/types";
import type {
  CreateRoutineInput, LocalRoutine, RoutineChange, RoutineRun,
  WorkspaceCompositionPlan, WorkspaceCompositionRequest, WorkspaceComposition, WorkspaceCompositionSummary,
  CreateWorkspaceAgentFromAccountTemplateInput,
  CreateWorkspaceAgentFromAccountTemplateResult,
  LocalAgentRuntimeOptions,
  CreateLocalAuthoredDocumentInput,
  LocalAccountLibraryItem,
  LocalAccountLibraryContent,
  UpdateLocalAccountLibraryItemInput,
  LocalAuthoredDocument,
  LocalAuthoredDocumentRevision,
  LocalAuthoredDocumentSummary,
  LocalAuthoredSkillInvocationInput,
  LocalAuthoredSkillInvocationReceipt,
  LocalAuthoredSkillInvocationPublicationReceipt,
  LocalConversationAuthoredContext,
  LocalConversationAuthoredSkillCatalog,
  UpdateLocalAuthoredDocumentInput,
  LocalAgentActionInput, LocalAgentActionReceipt,
  LocalAgentOperationHistory, LocalAgentOperationDetail, LocalAgentDiagnosticReport, LocalAgentSessionInspection, LocalAgentSessionEvents, LocalAgentDeliveryTrails,
  LocalBulkAgentLifecycleResponse,
  LocalConversationAgent,
  LocalConversationAgentsResponse,
  LocalWorkspaceActivity,
  LocalConversationWorkingFolders,
  LocalConversationWorkingFolderPreview,
  LocalTerminalSession,
  LocalTerminalSessions, TerminalShare, TerminalShareDecision,
  LocalConversationTurnFailuresResponse,
  LocalControlCapabilities,
  LocalControlHealth,
  LocalCurrentSession,
  LocalRuntimeOptions,
  LocalSessionContextMode,
  LocalWorkspaceAgentConfiguration,
  LocalWorkspaceConfigurationSummary,
  ProvisionLocalWorkspaceInput,
  ProvisionLocalWorkspaceResult,
  UpdateLocalConversationWorkingFoldersInput,
  UpdateLocalRuntimeModelPolicyInput,
  UpdateLocalWorkspaceAgentConfigurationInput,
  UpdateLocalWorkspaceConfigurationInput,
  LocalConversationPresets,
  LocalConversationCreationSetup,
  LocalConversationSettings,
  UpdateConversationSettingsInput,
  ConversationPreset,
  SaveConversationPresetInput,
  CreateLocalConversationInput,
  CreateLocalAgentCredentialInput,
  LocalAgentCredentialIssue,
  LocalAgentCredentialSummary,
  UpdateLocalAgentCredentialInput,
} from "./contracts.ts";

export class LocalControlClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly compositionOutcome?: "rejected-before-reservation",
    readonly delivery?: import("@minu/channels-core").MessageMutationError,
  ) {
    super(message);
    this.name = "LocalControlClientError";
  }
}

export class LocalControlClient {
  readonly timeoutMs: number;
  readonly lifecycleTimeoutMs: number;
  private readonly transport?: (path: string, init: RequestInit) => Promise<Response>;

  constructor(readonly endpoint: string, options: { timeoutMs?: number; lifecycleTimeoutMs?: number; transport?: (path: string, init: RequestInit) => Promise<Response> } = {}) {
    this.transport = options.transport;
    this.timeoutMs = options.timeoutMs ?? 3_000;
    this.lifecycleTimeoutMs = options.lifecycleTimeoutMs ?? 30_000;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1) {
      throw new RangeError("timeoutMs must be a positive integer");
    }
    if (!Number.isSafeInteger(this.lifecycleTimeoutMs) || this.lifecycleTimeoutMs < 1) {
      throw new RangeError("lifecycleTimeoutMs must be a positive integer");
    }
  }

  async conversationMessages(conversationId: string): Promise<import("@minu/channels-core").ConversationMessage[]> {
    return (await this.get<{ messages: import("@minu/channels-core").ConversationMessage[] }>(`/local/conversations/${encodeURIComponent(conversationId)}/messages`)).messages;
  }
  async editPendingMessage(conversationId: string, messageId: string, input: { expectedRevision: number; body: string }) {
    return (await this.request<{ message: import("@minu/channels-core").ConversationMessage }>(`/local/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`, { method: "PATCH", body: JSON.stringify(input) })).message;
  }
  async cancelPendingMessage(conversationId: string, messageId: string, expectedRevision: number) {
    return (await this.request<{ message: import("@minu/channels-core").ConversationMessage }>(`/local/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/cancel`, { method: "POST", body: JSON.stringify({ expectedRevision }) })).message;
  }
  steeringEligibility(conversationId: string, participantId: string): Promise<import("@minu/channels-core").SteeringEligibility> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(participantId)}/steering-eligibility`);
  }
  submitSteering(conversationId: string, input: import("@minu/channels-core").SteeringSubmission): Promise<import("@minu/channels-core").SteeringReceipt> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/steering`, { method: "POST", body: JSON.stringify(input) });
  }
  steeringReceipt(conversationId: string, requestId: string): Promise<import("@minu/channels-core").SteeringReceipt> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/steering/${encodeURIComponent(requestId)}`);
  }

  async health(): Promise<LocalControlHealth> {
    return this.get<LocalControlHealth>("/local/health");
  }

  async postConversationMessage(conversationId: string, input: CreateMessageInput, options: { idempotencyKey: string }): Promise<ConversationMessage> {
    const result = await this.request<{ message: ConversationMessage }>(`/local/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: "POST", headers: { "idempotency-key": options.idempotencyKey }, body: JSON.stringify(input),
    }, this.lifecycleTimeoutMs);
    return result.message;
  }

  async currentSession(): Promise<LocalCurrentSession> {
    return this.get<LocalCurrentSession>("/local/session");
  }

  async createConversationTask(conversationId: string, input: { requestId: string; agentIdentityId: string; rootMessageId: string; title?: string }) {
    const result = await this.request<{ thread: import("@minu/channels-core").ConversationThread }>(`/local/conversations/${encodeURIComponent(conversationId)}/tasks`,
      { method:"POST",body:JSON.stringify(input) },this.lifecycleTimeoutMs);
    return result.thread;
  }

  async closeConversationTask(threadId: string): Promise<void> {
    await this.request(`/local/conversations/${encodeURIComponent(threadId)}/tasks/close`,{method:"POST"},this.lifecycleTimeoutMs);
  }

  async capabilities(): Promise<LocalControlCapabilities> {
    return this.get<LocalControlCapabilities>("/local/capabilities");
  }

  async selectLocalFolder(): Promise<string | undefined> {
    const result = await this.request<{ path: string } | undefined>(
      "/local/folders/select",
      { method: "POST" },
      120_000,
    );
    return result?.path;
  }

  async provisionWorkspace(input: ProvisionLocalWorkspaceInput): Promise<ProvisionLocalWorkspaceResult> {
    return this.request<ProvisionLocalWorkspaceResult>("/local/workspaces", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async listConversationAgents(conversationId: string): Promise<LocalConversationAgentsResponse> {
    return this.get<LocalConversationAgentsResponse>(`/local/conversations/${encodeURIComponent(conversationId)}/agents`);
  }

  async workspaceActivity(workspaceId: string, signal?: AbortSignal): Promise<LocalWorkspaceActivity> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/activity`, { signal });
  }

  async listConversationPresets(workspaceId: string): Promise<LocalConversationPresets> {
    return this.get(`/local/workspaces/${encodeURIComponent(workspaceId)}/conversation-presets`);
  }

  async saveConversationPreset(workspaceId: string, presetId: string, input: SaveConversationPresetInput): Promise<ConversationPreset> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/conversation-presets/${encodeURIComponent(presetId)}`,
      { method: "PUT", body: JSON.stringify(input) });
  }

  async deleteConversationPreset(workspaceId: string, presetId: string, expectedRevision: number): Promise<void> {
    await this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/conversation-presets/${encodeURIComponent(presetId)}`,
      { method: "DELETE", body: JSON.stringify({ expectedRevision }) });
  }

  async createConversationWithSetup(workspaceId: string, input: CreateLocalConversationInput): Promise<ConversationMetadata> {
    const result = await this.request<{ conversation: ConversationMetadata }>(`/local/workspaces/${encodeURIComponent(workspaceId)}/conversations`,
      { method: "POST", body: JSON.stringify(input) });
    return result.conversation;
  }

  async getConversationSettings(conversationId: string): Promise<LocalConversationSettings> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/settings`);
  }
  async updateConversationSettings(conversationId: string, input: UpdateConversationSettingsInput): Promise<LocalConversationSettings> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/settings`, { method: "PUT", body: JSON.stringify(input) });
  }

  async getConversationCreationSetup(conversationId: string): Promise<LocalConversationCreationSetup> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/creation-setup`);
  }

  async conversationAgent(conversationId: string, identityId: string): Promise<LocalConversationAgent> {
    return (await this.request<{ agent: LocalConversationAgent }>(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}`)).agent;
  }

  async submitAgentAction(conversationId: string, input: LocalAgentActionInput): Promise<LocalAgentActionReceipt> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agent-actions`, { method: "POST", body: JSON.stringify(input) });
  }

  async agentAction(conversationId: string, requestId: string, signal?: AbortSignal): Promise<LocalAgentActionReceipt> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agent-actions/${encodeURIComponent(requestId)}`, { signal });
  }

  async pendingAgentActions(conversationId: string, signal?: AbortSignal): Promise<{ actions: LocalAgentActionReceipt[] }> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agent-actions`, { signal });
  }

  async sessionMarkers(conversationId: string, input: { fromSequence: number; throughSequence: number; cursor?: string }, signal?: AbortSignal): Promise<LocalConversationSessionMarkers> {
    const query = new URLSearchParams({ fromSequence: String(input.fromSequence), throughSequence: String(input.throughSequence) });
    if (input.cursor) query.set("cursor", input.cursor);
    return this.request<LocalConversationSessionMarkers>(`/local/conversations/${encodeURIComponent(conversationId)}/session-markers?${query}`, { signal });
  }

  async listConversationTurnFailures(conversationId: string, limit?: number): Promise<LocalConversationTurnFailuresResponse> {
    const search = limit === undefined ? "" : `?limit=${encodeURIComponent(String(limit))}`;
    return this.get<LocalConversationTurnFailuresResponse>(
      `/local/conversations/${encodeURIComponent(conversationId)}/turn-failures${search}`,
    );
  }

  async conversationAgentProfiles(conversationId: string, signal?: AbortSignal): Promise<LocalConversationAgentProfiles> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agent-profiles`, { signal });
  }

  async agentSessionInspection(conversationId: string, identityId: string, signal?: AbortSignal): Promise<LocalAgentSessionInspection> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/session-inspection`, { signal });
  }

  async agentDeliveryTrails(conversationId: string, identityId: string, options: { cursor?: string; trailId?: string; signal?: AbortSignal } = {}): Promise<LocalAgentDeliveryTrails> {
    const search = new URLSearchParams();
    if (options.cursor !== undefined) search.set("cursor", options.cursor);
    if (options.trailId !== undefined) search.set("trailId", options.trailId);
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/delivery-trails${search.size ? `?${search}` : ""}`, { signal: options.signal });
  }

  async agentSessionEvents(conversationId: string, identityId: string, signal?: AbortSignal): Promise<LocalAgentSessionEvents> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/session-events`, { signal });
  }

  async agentOperationHistory(conversationId: string, identityId: string, options: { cursor?: string; signal?: AbortSignal } = {}): Promise<LocalAgentOperationHistory> {
    const search = options.cursor === undefined ? "" : `?cursor=${encodeURIComponent(options.cursor)}`;
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/operations${search}`, { signal: options.signal });
  }

  async agentOperationDetail(conversationId: string, identityId: string, operationId: string, signal?: AbortSignal): Promise<LocalAgentOperationDetail> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/operations/${encodeURIComponent(operationId)}`, { signal });
  }

  /** Every preview/copy call obtains a new permission-checked snapshot; never a cached export. */
  async agentDiagnosticReport(conversationId: string, identityId: string, operationId: string, signal?: AbortSignal): Promise<LocalAgentDiagnosticReport> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/diagnostic-report?operationId=${encodeURIComponent(operationId)}`, { signal });
  }

  async getConversationLifecycle(conversationId: string): Promise<EffectiveConversationLifecycle> {
    return (await this.get<{ lifecycle: EffectiveConversationLifecycle }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/lifecycle`,
    )).lifecycle;
  }

  async updateConversationLifecycle(
    conversationId: string,
    input: { state: ConversationLifecycleState; snoozedUntil?: string },
  ): Promise<EffectiveConversationLifecycle> {
    return (await this.request<{ lifecycle: EffectiveConversationLifecycle }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/lifecycle`,
      { method: "PATCH", body: JSON.stringify(input) },
      this.lifecycleTimeoutMs,
    )).lifecycle;
  }

  async deleteConversation(conversationId: string, confirmedName: string): Promise<void> {
    await this.request(`/local/conversations/${encodeURIComponent(conversationId)}`, {
      method: "DELETE", body: JSON.stringify({ confirmedName }),
    }, this.lifecycleTimeoutMs);
  }

  async getConversationWorkingFolders(conversationId: string): Promise<LocalConversationWorkingFolders> {
    return this.get<LocalConversationWorkingFolders>(
      `/local/conversations/${encodeURIComponent(conversationId)}/working-folders`,
    );
  }

  async previewConversationWorkingFolder(
    conversationId: string,
    path: string,
  ): Promise<LocalConversationWorkingFolderPreview> {
    return this.request<LocalConversationWorkingFolderPreview>(
      `/local/conversations/${encodeURIComponent(conversationId)}/working-folders/preview`,
      { method: "POST", body: JSON.stringify({ path, primary: false }) },
    );
  }

  async updateConversationWorkingFolders(
    conversationId: string,
    input: UpdateLocalConversationWorkingFoldersInput,
  ): Promise<LocalConversationWorkingFolders> {
    return this.request<LocalConversationWorkingFolders>(
      `/local/conversations/${encodeURIComponent(conversationId)}/working-folders`,
      { method: "PUT", body: JSON.stringify(input) },
    );
  }

  async terminalShares(conversationId: string): Promise<{ shares: TerminalShare[] }> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/terminals/sharing`);
  }

  async decideTerminalShare(conversationId: string, id: string, decision: TerminalShareDecision): Promise<void> {
    await this.request(`/local/conversations/${encodeURIComponent(conversationId)}/terminals/sharing`,
      { method: "POST", body: JSON.stringify({ id, decision }) });
  }

  async listTerminalSessions(conversationId: string): Promise<LocalTerminalSessions> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/terminals`);
  }

  async createTerminalSession(conversationId: string, dimensions: { cols: number; rows: number; persistent?: boolean }): Promise<LocalTerminalSession> {
    return (await this.request<{ session: LocalTerminalSession }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/terminals`,
      { method: "POST", body: JSON.stringify(dimensions) },
    )).session;
  }

  async writeTerminalSession(conversationId: string, sessionId: string, data: string): Promise<void> {
    await this.request(`/local/conversations/${encodeURIComponent(conversationId)}/terminals/${encodeURIComponent(sessionId)}/input`,
      { method: "POST", body: JSON.stringify({ data }) });
  }

  async resizeTerminalSession(conversationId: string, sessionId: string, dimensions: { cols: number; rows: number }): Promise<void> {
    await this.request(`/local/conversations/${encodeURIComponent(conversationId)}/terminals/${encodeURIComponent(sessionId)}/resize`,
      { method: "POST", body: JSON.stringify(dimensions) });
  }

  async stopTerminalSession(conversationId: string, sessionId: string): Promise<LocalTerminalSession> {
    return (await this.request<{ session: LocalTerminalSession }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/terminals/${encodeURIComponent(sessionId)}/stop`, { method: "POST" },
    )).session;
  }

  async browserRequest<T>(conversationId: string, input: Record<string, unknown>): Promise<T> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/browsers`, { method: "POST", body: JSON.stringify(input) }, this.lifecycleTimeoutMs);
  }

  surfaceSocketUrl(conversationId: string, kind: "terminals" | "browsers", sessionId: string, base: string): string {
    const url = new URL(`${this.endpoint}/local/conversations/${encodeURIComponent(conversationId)}/${kind}/${encodeURIComponent(sessionId)}/socket`, base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.href;
  }

  terminalEventsUrl(conversationId: string, sessionId: string, after?: number): string {
    return `${this.endpoint}/local/conversations/${encodeURIComponent(conversationId)}/terminals/${encodeURIComponent(sessionId)}/events${after === undefined ? "" : `?after=${after}`}`;
  }

  async startAllConversationAgents(conversationId: string): Promise<LocalBulkAgentLifecycleResponse> {
    return this.request<LocalBulkAgentLifecycleResponse>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/start-all`,
      { method: "POST" },
      this.lifecycleTimeoutMs,
    );
  }

  async stopAllConversationAgents(conversationId: string): Promise<LocalBulkAgentLifecycleResponse> {
    return this.request<LocalBulkAgentLifecycleResponse>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/stop-all`,
      { method: "POST" },
      this.lifecycleTimeoutMs,
    );
  }

  async startConversationAgent(
    conversationId: string,
    identityId: string,
    contextMode?: LocalSessionContextMode,
  ): Promise<LocalConversationAgent> {
    const response = await this.request<{ agent: LocalConversationAgent }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/start`,
      { method: "POST", ...(contextMode ? { body: JSON.stringify({ contextMode }) } : {}) },
      this.lifecycleTimeoutMs,
    );
    return response.agent;
  }

  async reconnectConversationAgent(conversationId: string, identityId: string): Promise<LocalConversationAgent> {
    const response = await this.request<{ agent: LocalConversationAgent }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/reconnect`,
      { method: "POST" },
      this.lifecycleTimeoutMs,
    );
    return response.agent;
  }

  async replaceConversationAgent(
    conversationId: string,
    identityId: string,
    contextMode?: LocalSessionContextMode,
  ): Promise<LocalConversationAgent> {
    const response = await this.request<{ agent: LocalConversationAgent }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/replace`,
      { method: "POST", ...(contextMode ? { body: JSON.stringify({ contextMode }) } : {}) },
      this.lifecycleTimeoutMs,
    );
    return response.agent;
  }

  async stopConversationAgent(conversationId: string, identityId: string): Promise<LocalConversationAgent> {
    const response = await this.request<{ agent: LocalConversationAgent }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/stop`,
      { method: "POST" },
      this.lifecycleTimeoutMs,
    );
    return response.agent;
  }

  async cancelCurrentConversationAgent(conversationId: string, identityId: string): Promise<LocalConversationAgent> {
    const response = await this.request<{ agent: LocalConversationAgent }>(
      `/local/conversations/${encodeURIComponent(conversationId)}/agents/${encodeURIComponent(identityId)}/cancel-current`,
      { method: "POST" },
      this.lifecycleTimeoutMs,
    );
    return response.agent;
  }

  async acceptAuthoredSkillInvocation(conversationId: string, input: LocalAuthoredSkillInvocationInput, options: { idempotencyKey: string }): Promise<LocalAuthoredSkillInvocationReceipt> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/skill-invocations`, {
      method: "POST", headers: { "idempotency-key": options.idempotencyKey }, body: JSON.stringify(input),
    });
  }

  async getAuthoredSkillInvocation(conversationId: string, requestId: string): Promise<LocalAuthoredSkillInvocationReceipt> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/skill-invocations/${encodeURIComponent(requestId)}`);
  }

  /** Publish only the exact accepted receipt identity, not a reinterpreted raw header key. */
  async publishAuthoredSkillInvocation(conversationId: string, receipt: Pick<LocalAuthoredSkillInvocationReceipt, "id" | "requestId">): Promise<LocalAuthoredSkillInvocationPublicationReceipt> {
    return this.request(`/local/conversations/${encodeURIComponent(conversationId)}/skill-invocation-publications`, {
      method: "POST", body: JSON.stringify({ requestId: receipt.requestId, invocationId: receipt.id }),
    });
  }

  async getAuthoredSkillInvocationPublication(conversationId: string, requestId: string): Promise<LocalAuthoredSkillInvocationPublicationReceipt> {
    const query = new URLSearchParams({ requestId });
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/skill-invocation-publications?${query}`);
  }

  async getConversationAuthoredSkillCatalog(conversationId: string): Promise<LocalConversationAuthoredSkillCatalog> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/authored-skill-catalog`);
  }

  async getConversationAuthoredContext(conversationId: string): Promise<LocalConversationAuthoredContext> {
    return this.get(`/local/conversations/${encodeURIComponent(conversationId)}/authored-context`);
  }

  async previewWorkspacePreset(id: string): Promise<WorkspaceCompositionPlan> {
    return this.get(`/local/account/library/${encodeURIComponent(id)}/preview`);
  }
  async composeWorkspace(input: WorkspaceCompositionRequest): Promise<ProvisionLocalWorkspaceResult> {
    return this.request("/local/workspace-compositions", { method: "POST", body: JSON.stringify(input) });
  }
  async listWorkspaceCompositions(): Promise<WorkspaceCompositionSummary[]> {
    return this.get("/local/workspace-compositions");
  }
  async getWorkspaceComposition(id: string): Promise<WorkspaceComposition> {
    return this.get(`/local/workspace-compositions/${encodeURIComponent(id)}`);
  }

  async copyAccountSkillToWorkspace(workspaceId: string, skillId: string, expectedVersion: number): Promise<LocalAuthoredDocument> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/account-skills/${encodeURIComponent(skillId)}/copy`, {
      method: "POST", body: JSON.stringify({ expectedVersion }),
    });
  }

  async createWorkspaceAgentFromAccountTemplate(workspaceId: string, input: CreateWorkspaceAgentFromAccountTemplateInput): Promise<CreateWorkspaceAgentFromAccountTemplateResult> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/agents/from-account-template`, {
      method: "POST", body: JSON.stringify(input),
    });
  }

  async listAccountLibraryItems(): Promise<LocalAccountLibraryItem[]> {
    return this.get("/local/account/library");
  }

  async getAccountLibraryItem(itemId: string): Promise<LocalAccountLibraryItem> {
    return this.get(`/local/account/library/${encodeURIComponent(itemId)}`);
  }

  async listAccountLibraryVersions(itemId: string): Promise<LocalAccountLibraryItem[]> {
    return this.get(`/local/account/library/${encodeURIComponent(itemId)}/versions`);
  }

  async createAccountLibraryItem(input: LocalAccountLibraryContent): Promise<LocalAccountLibraryItem> {
    return this.request("/local/account/library", { method: "POST", body: JSON.stringify(input) });
  }

  async updateAccountLibraryItem(itemId: string, input: UpdateLocalAccountLibraryItemInput): Promise<LocalAccountLibraryItem> {
    return this.request(`/local/account/library/${encodeURIComponent(itemId)}`, { method: "PATCH", body: JSON.stringify(input) });
  }

  async listAuthoredDocuments(workspaceId: string): Promise<LocalAuthoredDocumentSummary[]> {
    return this.get(`/local/workspaces/${encodeURIComponent(workspaceId)}/authored-documents`);
  }

  async getAuthoredDocument(workspaceId: string, documentId: string): Promise<LocalAuthoredDocument> {
    return this.get(`/local/workspaces/${encodeURIComponent(workspaceId)}/authored-documents/${encodeURIComponent(documentId)}`);
  }

  async listAuthoredDocumentRevisions(workspaceId: string, documentId: string): Promise<LocalAuthoredDocumentRevision[]> {
    return this.get(`/local/workspaces/${encodeURIComponent(workspaceId)}/authored-documents/${encodeURIComponent(documentId)}/revisions`);
  }

  async createAuthoredDocument(workspaceId: string, input: CreateLocalAuthoredDocumentInput): Promise<LocalAuthoredDocument> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/authored-documents`, {
      method: "POST", body: JSON.stringify(input),
    });
  }

  async updateAuthoredDocument(workspaceId: string, documentId: string, input: UpdateLocalAuthoredDocumentInput): Promise<LocalAuthoredDocument> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/authored-documents/${encodeURIComponent(documentId)}`, {
      method: "PATCH", body: JSON.stringify(input),
    });
  }

  async getWorkspaceConfiguration(workspaceId: string): Promise<LocalWorkspaceConfigurationSummary> {
    return this.get<LocalWorkspaceConfigurationSummary>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/config`,
    );
  }

  async getWorkspaceAgentConfiguration(
    workspaceId: string,
    agentIdentityId: string,
  ): Promise<LocalWorkspaceAgentConfiguration> {
    return this.get<LocalWorkspaceAgentConfiguration>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentIdentityId)}/config`,
    );
  }

  async getWorkspaceRuntimeOptions(
    workspaceId: string,
    runtimeAdapter: string,
  ): Promise<LocalRuntimeOptions> {
    return this.get<LocalRuntimeOptions>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/runtime-options?adapter=${encodeURIComponent(runtimeAdapter)}`,
    );
  }

  async getAgentRuntimeOptions(
    workspaceId: string,
    agentIdentityId: string,
  ): Promise<LocalAgentRuntimeOptions> {
    return this.get<LocalAgentRuntimeOptions>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentIdentityId)}/runtime-options`,
    );
  }

  async updateAgentRuntimeModelPolicy(
    workspaceId: string,
    agentIdentityId: string,
    input: UpdateLocalRuntimeModelPolicyInput,
  ): Promise<LocalAgentRuntimeOptions> {
    return this.request<LocalAgentRuntimeOptions>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentIdentityId)}/runtime-options`,
      { method: "PUT", body: JSON.stringify(input) },
    );
  }

  async updateWorkspaceConfiguration(
    workspaceId: string,
    input: UpdateLocalWorkspaceConfigurationInput,
  ): Promise<LocalWorkspaceConfigurationSummary> {
    return this.request<LocalWorkspaceConfigurationSummary>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/config`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  }

  async updateWorkspaceAgentConfiguration(
    workspaceId: string,
    agentIdentityId: string,
    input: UpdateLocalWorkspaceAgentConfigurationInput,
  ): Promise<LocalWorkspaceConfigurationSummary> {
    return this.request<LocalWorkspaceConfigurationSummary>(
      `/local/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentIdentityId)}/config`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  }

  async listAgentCredentials(workspaceId: string): Promise<LocalAgentCredentialSummary[]> {
    const result = await this.get<{ credentials: LocalAgentCredentialSummary[] }>(this.agentCredentialPath(workspaceId));
    return result.credentials;
  }

  async getAgentCredential(workspaceId: string, credentialId: string): Promise<LocalAgentCredentialSummary> {
    const result = await this.get<{ credential: LocalAgentCredentialSummary }>(this.agentCredentialPath(workspaceId, credentialId));
    return result.credential;
  }

  /** Mutations are never retried: a lost response must be resolved by reading metadata. */
  async createAgentCredential(workspaceId: string, input: CreateLocalAgentCredentialInput): Promise<LocalAgentCredentialIssue> {
    return this.request(this.agentCredentialPath(workspaceId), { method: "POST", body: JSON.stringify(input) });
  }

  async updateAgentCredential(workspaceId: string, credentialId: string, input: UpdateLocalAgentCredentialInput): Promise<LocalAgentCredentialSummary> {
    const result = await this.request<{ credential: LocalAgentCredentialSummary }>(this.agentCredentialPath(workspaceId, credentialId),
      { method: "PATCH", body: JSON.stringify(input) });
    return result.credential;
  }

  async rotateAgentCredential(workspaceId: string, credentialId: string, expectedRevision: number): Promise<LocalAgentCredentialIssue> {
    return this.request(`${this.agentCredentialPath(workspaceId, credentialId)}/rotate`,
      { method: "POST", body: JSON.stringify({ expectedRevision }) });
  }

  async revokeAgentCredential(workspaceId: string, credentialId: string, expectedRevision: number): Promise<LocalAgentCredentialSummary> {
    const result = await this.request<{ credential: LocalAgentCredentialSummary }>(`${this.agentCredentialPath(workspaceId, credentialId)}/revoke`,
      { method: "POST", body: JSON.stringify({ expectedRevision }) });
    return result.credential;
  }

  listRoutines(workspaceId: string, conversationId?: string): Promise<LocalRoutine[]> {
    const filter = conversationId === undefined ? "" : `?conversationId=${encodeURIComponent(conversationId)}`;
    return this.get(`/local/workspaces/${encodeURIComponent(workspaceId)}/routines${filter}`);
  }

  routineHistory(workspaceId: string, id?: string, conversationId?: string): Promise<RoutineRun[]> {
    const routine = id === undefined ? "" : `/${encodeURIComponent(id)}`;
    const filter = conversationId === undefined ? "" : `?conversationId=${encodeURIComponent(conversationId)}`;
    return this.get(`/local/workspaces/${encodeURIComponent(workspaceId)}/routines${routine}/runs${filter}`);
  }

  createRoutine(workspaceId: string, input: CreateRoutineInput): Promise<LocalRoutine> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/routines`,
      { method: "POST", body: JSON.stringify(input) });
  }

  changeRoutine(workspaceId: string, id: string, input: RoutineChange): Promise<Pick<RoutineRun, "outcome"> | void> {
    return this.request(`/local/workspaces/${encodeURIComponent(workspaceId)}/routines/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) });
  }

  private agentCredentialPath(workspaceId: string, credentialId?: string): string {
    const collection = `/local/workspaces/${encodeURIComponent(workspaceId)}/agent-credentials`;
    return credentialId ? `${collection}/${encodeURIComponent(credentialId)}` : collection;
  }

  private async get<T>(path: string): Promise<T> {
    return this.request<T>(path);
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs = this.timeoutMs,
  ): Promise<T> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (init.signal?.aborted) controller.abort();
    else init.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const request = {
        ...init,
        headers: {
          accept: "application/json",
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        credentials: "include" as const,
        signal: controller.signal,
      };
      const response = await (this.transport ? this.transport(path, request) : fetch(`${this.endpoint}${path}`, request));
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string; compositionOutcome?: string; code?: import("@minu/channels-core").MessageMutationErrorCode; current?: import("@minu/channels-core").MessageMutationError["current"] };
        throw new LocalControlClientError(body.error ?? `Local control request failed (${response.status})`, response.status,
          body.compositionOutcome === "rejected-before-reservation" ? body.compositionOutcome : undefined,
          body.code ? { code: body.code, current: body.current } : undefined);
      }
      if (response.status === 204) return undefined as T;
      return await response.json() as T;
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener("abort", abort);
    }
  }
}
