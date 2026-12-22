import type { AgentCollaborationInput, AgentCollaborationReceipt } from "./agent-collaboration.ts";
import type { AgentContextInput, AgentContextResult } from "./agent-context.ts";
import type {
  AssignConversationFolderInput,
  CreateConversationFolderInput,
  UpdateConversationFolderInput,
  ConversationFolder,
  Conversation,
  ConversationEvent,
  ConversationMessage,
  EffectiveConversationLifecycle,
  ConversationMetadata,
  ConversationThread,
  CreateThreadInput,
  ReportThreadInput,
  ThreadReportResult,
  CreateConversationInput,
  CreateIdentityInput,
  CreateMessageInput,
  CreateResponseInput,
  CreateWorkspaceInput,
  AddWorkspaceMemberInput,
  Identity,
  MessageAttachment,
  ResponseResult,
  Workspace,
  WorkspaceMember,
  UpdateConversationInput,
  UpdateConversationLifecycleInput,
  UpdateConversationParticipantsInput,
  UpdateIdentityInput,
  UpdateWorkspaceInput,
  UpdateWorkspaceMemberInput,
} from "./types.ts";
import type { MessageListOptions } from "./storage.ts";
import type { ActivityPage, ActivityView, ConversationUnreadSummary } from "./inbox.ts";
import type { MessageSearchPage } from "./search.ts";
import { MAX_IMAGE_BYTES } from "./image-validation.ts";

export interface ConversationEventOptions {
  inbox?: boolean;
  onInboxChange?(): void;
  signal?: AbortSignal;
  onReady?(): void;
}

export interface PostMessageOptions {
  idempotencyKey?: string;
}

export interface ClientMessageListOptions extends MessageListOptions {
  signal?: AbortSignal;
}

export interface ConversationClientOptions {
  serviceToken?: string;
  actorIdentityId?: string;
  /** Per-instance browser adapter; unsupported paths must be rejected by that adapter. */
  transport?: (path: string, init: RequestInit) => Promise<Response>;
}

/** HTTP failures retain their status without exposing response internals to callers. */
export class ConversationClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ConversationClientError";
  }
}

function retryAfterMilliseconds(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1_000;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : undefined;
}

export class ConversationClient {
  async mutateAgentConversation(workspaceId: string, agentIdentityId: string, input: AgentCollaborationInput, options: { signal?: AbortSignal } = {}): Promise<AgentCollaborationReceipt> {
    const response = await this.request(`/internal/workspaces/${encodeURIComponent(workspaceId)}/agent-collaboration`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentIdentityId, input }), signal: options.signal,
    });
    return await response.json() as AgentCollaborationReceipt;
  }

  async readAgentContext(workspaceId: string, agentIdentityId: string, input: AgentContextInput, options: { signal?: AbortSignal } = {}): Promise<AgentContextResult> {
    const response = await this.request(`/internal/workspaces/${encodeURIComponent(workspaceId)}/agent-context`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentIdentityId, input }), signal: options.signal,
    });
    return await response.json() as AgentContextResult;
  }

  async authorizeAgentContext(workspaceId: string, agentIdentityId: string, conversationIds: string[], options: { signal?: AbortSignal } = {}): Promise<void> {
    const response = await this.request(`/internal/workspaces/${encodeURIComponent(workspaceId)}/agent-context-authorize`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentIdentityId, conversationIds }), signal: options.signal,
    });
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).length !== 1
      || (result as { authorized?: unknown }).authorized !== true) throw new ConversationClientError("Native context authorization unavailable", 503);
  }

  constructor(readonly endpoint: string, private readonly options: ConversationClientOptions = {}) {}

  async createIdentity(input: CreateIdentityInput): Promise<Identity> {
    const response = await this.request("/identities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { identity: Identity }).identity;
  }

  async updateIdentity(identityId: string, input: UpdateIdentityInput): Promise<Identity> {
    const response = await this.request(`/identities/${identityId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { identity: Identity }).identity;
  }

  async getIdentity(identityId: string): Promise<Identity> {
    const response = await this.request(`/identities/${identityId}`);
    return ((await response.json()) as { identity: Identity }).identity;
  }

  async listIdentities(): Promise<Identity[]> {
    const response = await this.request("/identities");
    return ((await response.json()) as { identities: Identity[] }).identities;
  }

  async createWorkspace(input: CreateWorkspaceInput): Promise<Workspace> {
    const response = await this.request("/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { workspace: Workspace }).workspace;
  }

  async updateWorkspace(workspaceId: string, input: UpdateWorkspaceInput): Promise<Workspace> {
    const response = await this.request(`/workspaces/${workspaceId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { workspace: Workspace }).workspace;
  }

  async getWorkspace(workspaceId: string): Promise<Workspace> {
    const response = await this.request(`/workspaces/${workspaceId}`);
    return ((await response.json()) as { workspace: Workspace }).workspace;
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const response = await this.request("/workspaces");
    return ((await response.json()) as { workspaces: Workspace[] }).workspaces;
  }

  async addWorkspaceMember(
    workspaceId: string,
    input: AddWorkspaceMemberInput,
  ): Promise<WorkspaceMember> {
    const response = await this.request(`/workspaces/${workspaceId}/members`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { member: WorkspaceMember }).member;
  }

  async updateWorkspaceMember(
    workspaceId: string,
    identityId: string,
    input: UpdateWorkspaceMemberInput,
  ): Promise<WorkspaceMember> {
    const response = await this.request(`/workspaces/${workspaceId}/members/${identityId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { member: WorkspaceMember }).member;
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const response = await this.request(`/workspaces/${workspaceId}/members`);
    return ((await response.json()) as { members: WorkspaceMember[] }).members;
  }

  async getCursor(conversationId: string, participantId: string): Promise<number> {
    const response = await this.request(`/conversations/${encodeURIComponent(conversationId)}/cursors/${encodeURIComponent(participantId)}`);
    return (await response.json() as { sequence: number }).sequence;
  }

  async listThreads(conversationId: string): Promise<ConversationThread[]> {
    const response = await this.request(`/conversations/${conversationId}/threads`);
    return (await response.json() as { threads: ConversationThread[] }).threads;
  }

  async setAgentTaskPolicy(conversationId: string, actorIdentityId: string, policy: "approval_required" | "allowed"): Promise<void> {
    await this.request(`/conversations/${conversationId}/task-policy`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ actorIdentityId, policy }) });
  }

  async createFocusedTask(conversationId: string, input: import("./thread-tasks.ts").CreateFocusedTaskInput): Promise<ConversationThread> {
    const response = await this.request(`/conversations/${conversationId}/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    return (await response.json() as { thread: ConversationThread }).thread;
  }

  async transitionFocusedTask(threadId: string, input: import("./thread-tasks.ts").FocusedTaskTransition): Promise<{ task: import("./thread-tasks.ts").FocusedThreadTask; report?: ConversationMessage; changed: boolean }> {
    const response = await this.request(`/internal/thread-tasks/${threadId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    return await response.json() as { task: import("./thread-tasks.ts").FocusedThreadTask; report?: ConversationMessage; changed: boolean };
  }

  async createThread(conversationId: string, input: CreateThreadInput): Promise<ConversationThread> {
    const response = await this.request(`/conversations/${conversationId}/threads`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
    return (await response.json() as { thread: ConversationThread }).thread;
  }

  async reportThread(threadId: string, input: ReportThreadInput, options: { signal?: AbortSignal } = {}): Promise<ThreadReportResult> {
    const response = await this.request(`/conversations/${encodeURIComponent(threadId)}/reports`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input), signal: options.signal,
    });
    return await response.json() as ThreadReportResult;
  }

  async listWorkspaceFolders(workspaceId: string): Promise<ConversationFolder[]> {
    const response = await this.request(`/workspaces/${encodeURIComponent(workspaceId)}/folders`);
    return (await response.json() as { folders: ConversationFolder[] }).folders;
  }

  async createWorkspaceFolder(workspaceId: string, input: CreateConversationFolderInput): Promise<ConversationFolder> {
    const response = await this.request(`/workspaces/${encodeURIComponent(workspaceId)}/folders`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
    return (await response.json() as { folder: ConversationFolder }).folder;
  }

  async updateWorkspaceFolder(workspaceId: string, folderId: string, input: UpdateConversationFolderInput): Promise<ConversationFolder> {
    const response = await this.request(`/workspaces/${encodeURIComponent(workspaceId)}/folders/${encodeURIComponent(folderId)}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
    return (await response.json() as { folder: ConversationFolder }).folder;
  }

  async authorizeConversationDeletion(conversationId: string, actorIdentityId: string, confirmedName: string): Promise<ConversationMetadata | undefined> {
    const response = await this.request(`/internal/conversations/${encodeURIComponent(conversationId)}/deletion`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actorIdentityId, confirmedName }),
    });
    return (await response.json() as { conversation?: ConversationMetadata }).conversation;
  }

  async deleteConversation(conversationId: string, actorIdentityId: string, confirmedName: string): Promise<void> {
    await this.request(`/internal/conversations/${encodeURIComponent(conversationId)}`, {
      method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ actorIdentityId, confirmedName }),
    });
  }

  async listPendingConversationDeletions(): Promise<string[]> {
    const response = await this.request("/internal/conversation-deletions");
    return (await response.json() as { conversationIds: string[] }).conversationIds;
  }

  async retryConversationDeletion(conversationId: string): Promise<void> {
    await this.request(`/internal/conversations/${encodeURIComponent(conversationId)}/deletion/retry`, { method: "POST" });
  }

  async assignConversationFolder(conversationId: string, input: AssignConversationFolderInput): Promise<ConversationMetadata> {
    const response = await this.request(`/conversations/${encodeURIComponent(conversationId)}/folder`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
    return (await response.json() as { conversation: ConversationMetadata }).conversation;
  }

  async listWorkspaceConversations(workspaceId: string): Promise<ConversationMetadata[]> {
    const response = await this.request(`/workspaces/${workspaceId}/conversations`);
    return ((await response.json()) as { conversations: ConversationMetadata[] }).conversations;
  }

  async createConversation(input: CreateConversationInput): Promise<Conversation> {
    const response = await this.request("/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { conversation: Conversation }).conversation;
  }

  async updateConversation(conversationId: string, input: UpdateConversationInput): Promise<ConversationMetadata> {
    const response = await this.request(`/conversations/${conversationId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { conversation: ConversationMetadata }).conversation;
  }

  async getConversationLifecycle(conversationId: string): Promise<EffectiveConversationLifecycle> {
    const response = await this.request(`/conversations/${conversationId}/lifecycle`);
    return ((await response.json()) as { lifecycle: EffectiveConversationLifecycle }).lifecycle;
  }

  async updateConversationLifecycle(
    conversationId: string,
    input: UpdateConversationLifecycleInput,
  ): Promise<EffectiveConversationLifecycle> {
    const response = await this.request(`/conversations/${conversationId}/lifecycle`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { lifecycle: EffectiveConversationLifecycle }).lifecycle;
  }

  async updateConversationParticipants(
    conversationId: string,
    input: UpdateConversationParticipantsInput,
  ): Promise<ConversationMetadata> {
    const response = await this.request(`/conversations/${conversationId}/participants`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { conversation: ConversationMetadata }).conversation;
  }

  async getConversation(conversationId: string): Promise<ConversationMetadata> {
    const response = await this.request(`/conversations/${conversationId}`);
    return ((await response.json()) as { conversation: ConversationMetadata }).conversation;
  }

  async uploadAttachment(
    conversationId: string,
    input: {
      filename: string;
      mimeType: MessageAttachment["mimeType"];
      bytes: Uint8Array;
      actorIdentityId?: string;
      signal?: AbortSignal;
    },
  ): Promise<MessageAttachment> {
    const query = new URLSearchParams({ filename: input.filename });
    const response = await this.request(`/conversations/${conversationId}/attachments?${query}`, {
      method: "POST",
      headers: {
        "content-type": input.mimeType,
        ...(input.actorIdentityId ? { "x-minu-actor-id": input.actorIdentityId } : {}),
      },
      body: new Blob([input.bytes as BlobPart]),
      signal: input.signal,
    });
    return ((await response.json()) as { attachment: MessageAttachment }).attachment;
  }

  /** Bounded authenticated byte read for internal consumers; never follows metadata URLs. */
  async readAttachmentContent(conversationId: string, attachmentId: string, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mimeType: string }> {
    if (!/^attachment_[0-9a-f]{32}$/.test(attachmentId)) throw new Error("Invalid attachment id");
    const response = await this.request(`/conversations/${encodeURIComponent(conversationId)}/attachments/${attachmentId}/content`, { signal, redirect: "error" });
    const maximum = MAX_IMAGE_BYTES;
    const length = Number(response.headers.get("content-length"));
    if (!response.body || !Number.isSafeInteger(length) || length < 1 || length > maximum) {
      await response.body?.cancel();
      throw new Error("Invalid image content length");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > length || size > maximum) throw new Error("Image content is too large");
        chunks.push(next.value);
      }
      if (size !== length) throw new Error("Image content is truncated");
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return { bytes, mimeType: response.headers.get("content-type") ?? "" };
  }

  async postMessage(
    conversationId: string,
    input: CreateMessageInput,
    options: PostMessageOptions = {},
  ): Promise<ConversationMessage> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.idempotencyKey !== undefined) {
      headers["idempotency-key"] = options.idempotencyKey;
    }
    const response = await this.request(`/conversations/${conversationId}/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    });
    return ((await response.json()) as { message: ConversationMessage }).message;
  }

  async postResponse(
    conversationId: string,
    input: CreateResponseInput,
  ): Promise<ResponseResult> {
    const response = await this.request(`/conversations/${conversationId}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return (await response.json()) as ResponseResult;
  }

  /** Private control transport. Browser callers use authenticated /local routes. */
  async deliveryOperation(conversationId: string, input: Record<string, unknown>): Promise<import("./steering-storage.ts").DeliveryResult> {
    const response = await this.request(`/conversations/${encodeURIComponent(conversationId)}/delivery`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
    return await response.json() as import("./steering-storage.ts").DeliveryResult;
  }

  /** Internal agent-host operation. Does not dispatch Runtime work. */
  async admitMessageContext(conversationId: string, messages: Array<{ messageId: string; revision: number }>, options: { signal?: AbortSignal } = {}): Promise<boolean> {
    const response = await this.request(`/conversations/${encodeURIComponent(conversationId)}/message-admission`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages }), signal: options.signal,
    });
    return ((await response.json()) as { admitted: boolean }).admitted;
  }

  async listMessages(conversationId: string, options: ClientMessageListOptions = {}): Promise<ConversationMessage[]> {
    const query = new URLSearchParams();
    if (options.afterSequence !== undefined) query.set("afterSequence", String(options.afterSequence));
    if (options.beforeSequence !== undefined) query.set("beforeSequence", String(options.beforeSequence));
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    const suffix = query.size > 0 ? `?${query}` : "";
    const response = await this.request(`/conversations/${conversationId}/messages${suffix}`, {
      signal: options.signal,
    });
    return ((await response.json()) as { messages: ConversationMessage[] }).messages;
  }

  async listInbox(): Promise<ConversationUnreadSummary[]> {
    return ((await (await this.request("/identities/me/inbox")).json()) as { summaries: ConversationUnreadSummary[] }).summaries;
  }

  async listActivity(before?: string, workspaceId?: string, view?: ActivityView): Promise<ActivityPage> {
    const query = new URLSearchParams();
    if (before) query.set("before", before);
    if (workspaceId !== undefined) query.set("workspaceId", workspaceId);
    if (view !== undefined) query.set("view", view);
    return (await (await this.request(`/identities/me/activity${query.size ? `?${query}` : ""}`)).json()) as ActivityPage;
  }

  async searchMessages(workspaceId: string, options: {
    query: string; conversationId?: string; participantId?: string; since?: string; until?: string; sort?: "newest" | "conversation"; cursor?: string; signal?: AbortSignal;
  }): Promise<MessageSearchPage> {
    const query = new URLSearchParams({ q: options.query });
    for (const name of ["conversationId", "participantId", "since", "until", "sort"] as const) if (options[name]) query.set(name, options[name]);
    if (options.cursor) query.set("cursor", options.cursor);
    return (await (await this.request(`/workspaces/${encodeURIComponent(workspaceId)}/messages/search?${query}`, { signal: options.signal })).json()) as MessageSearchPage;
  }

  async acknowledgeRead(conversationId: string, sequence: number): Promise<number> {
    const response = await this.request(`/conversations/${conversationId}/read`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sequence }),
    });
    return ((await response.json()) as { readSequence: number }).readSequence;
  }

  events(conversationId: string, options: ConversationEventOptions = {}): AsyncIterable<ConversationEvent> {
    return this.eventStream(`/conversations/${conversationId}/events`, options);
  }

  eventsMany(conversationIds: readonly string[], options: ConversationEventOptions = {}): AsyncIterable<ConversationEvent> {
    if (conversationIds.length === 0 && !options.inbox) throw new RangeError("eventsMany requires at least one Conversation or inbox updates");
    const query = new URLSearchParams();
    if (options.inbox) query.set("inbox", "1");
    for (const conversationId of [...new Set(conversationIds)]) query.append("conversationId", conversationId);
    return this.eventStream(`/conversations/events?${query}`, options);
  }

  private async *eventStream(path: string, options: ConversationEventOptions): AsyncIterable<ConversationEvent> {
    const response = await this.request(path, { signal: options.signal });
    if (!response.body) throw new Error("Conversation event response has no body");
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      while (true) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary < 0) break;
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const eventName = frame
          .split("\n")
          .find((line) => line.startsWith("event: "))
          ?.slice(7);
        if (eventName === "inbox.updated") { options.onInboxChange?.(); continue; }
        if (eventName === "ready") {
          options.onReady?.();
          continue;
        }
        const data = frame
          .split("\n")
          .find((line) => line.startsWith("data: "))
          ?.slice(6);
        if ((eventName === "message.created" || eventName === "roster.updated" || eventName === "conversation.updated") && data) {
          yield JSON.parse(data) as ConversationEvent;
        }
      }
    }
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const request = {
      ...init,
      headers: {
        ...(this.options.serviceToken ? { authorization: `Bearer ${this.options.serviceToken}` } : {}),
        ...(this.options.actorIdentityId ? { "x-minu-actor-id": this.options.actorIdentityId } : {}),
        ...init?.headers,
      },
    };
    const response = await (this.options.transport ? this.options.transport(path, request) : fetch(`${this.endpoint}${path}`, request));
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new ConversationClientError(
        body.error ?? `Conversation request failed (${response.status})`,
        response.status,
        retryAfterMilliseconds(response.headers.get("retry-after")),
      );
    }
    return response;
  }
}
