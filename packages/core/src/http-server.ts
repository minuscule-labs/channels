import type { AgentContextInput } from "./agent-context.ts";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ConversationConflictError,
  ConversationGoneError,
  ConversationNotFoundError,
  ConversationPayloadTooLargeError,
  ConversationService,
  ConversationValidationError,
} from "./conversation-service.ts";
import type {
  AddWorkspaceMemberInput,
  AssignConversationFolderInput,
  CreateConversationFolderInput,
  UpdateConversationFolderInput,
  ConversationEvent,
  CreateConversationInput,
  CreateThreadInput,
  ReportThreadInput,
  CreateIdentityInput,
  CreateMessageInput,
  CreateResponseInput,
  CreateWorkspaceInput,
  UpdateConversationInput,
  UpdateConversationLifecycleInput,
  UpdateConversationParticipantsInput,
  UpdateIdentityInput,
  UpdateWorkspaceInput,
  UpdateWorkspaceMemberInput,
} from "./types.ts";
import { MAX_IMAGE_BYTES } from "./image-validation.ts";

const MAX_REQUEST_BYTES = 1024 * 1024;

export interface ConversationHttpServerOptions {
  service?: ConversationService;
  host?: string;
  port?: number;
  heartbeatIntervalMs?: number;
  /** Private credential required by direct collaboration clients. Generated when omitted. */
  serviceToken?: string;
}

export interface ConversationHttpServer {
  endpoint: string;
  service: ConversationService;
  serviceToken: string;
  close(): Promise<void>;
}

async function readAttachmentBytes(request: IncomingMessage): Promise<Uint8Array> {
  const contentLength = request.headers["content-length"];
  if (contentLength !== undefined) {
    if (Array.isArray(contentLength) || !/^\d+$/.test(contentLength)) {
      throw new ConversationValidationError("Content-Length must be a valid integer");
    }
    if (Number(contentLength) > MAX_IMAGE_BYTES) {
      request.resume();
      throw new ConversationPayloadTooLargeError("Image is too large");
    }
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_IMAGE_BYTES) {
      request.resume();
      throw new ConversationPayloadTooLargeError("Image is too large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(request: IncomingMessage, maxBytes = MAX_REQUEST_BYTES): Promise<unknown> {
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
    throw new ConversationValidationError("Content-Type must be application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new ConversationValidationError("request exceeds byte limit");
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ConversationValidationError("request body must be valid JSON");
  }
}

async function readJsonObject(request: IncomingMessage, maxBytes = MAX_REQUEST_BYTES): Promise<Record<string, unknown>> {
  const input = await readJson(request, maxBytes);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ConversationValidationError("request body must be a JSON object");
  }
  return input as Record<string, unknown>;
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(`${JSON.stringify(body)}\n`);
}

type StreamEvent = ConversationEvent | "inbox.updated";
function sendEvent(response: ServerResponse, event: StreamEvent): void {
  if (event === "inbox.updated") { response.write("event: inbox.updated\ndata: {}\n\n"); return; }
  response.write(`id: ${event.id}\n`);
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

function authorized(request: IncomingMessage, token: string): boolean {
  const value = request.headers.authorization;
  if (typeof value !== "string" || !value.startsWith("Bearer ")) return false;
  const candidate = Buffer.from(value.slice(7));
  const expected = Buffer.from(token);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function loopbackHost(request: IncomingMessage): boolean {
  try {
    const hostname = new URL(`http://${request.headers.host ?? ""}`).hostname;
    return hostname === "minu-channels.localhost" || hostname === "127.0.0.1"
      || hostname === "localhost" || hostname === "[::1]" || hostname === "::1";
  } catch { return false; }
}

function authenticatedActor(request: IncomingMessage): string | undefined {
  const value = request.headers["x-minu-actor-id"];
  if (Array.isArray(value)) throw new ConversationValidationError("actor identity must be a single header value");
  return value;
}

function requireActor(input: Record<string, unknown>, actor: string | undefined, field: string): void {
  if (actor !== undefined && input[field] !== actor) {
    throw new ConversationValidationError(`${field} must match the authenticated browser identity`);
  }
}

export async function createConversationHttpServer(
  options: ConversationHttpServerOptions = {},
): Promise<ConversationHttpServer> {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15_000;
  if (!Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1) {
    throw new RangeError("heartbeatIntervalMs must be a positive integer");
  }
  const service = options.service ?? new ConversationService();
  const serviceToken = options.serviceToken ?? randomBytes(32).toString("base64url");
  const streams = new Set<ServerResponse>();
  let closing = false;

  async function openEventStream(
    response: ServerResponse,
    subscribe: (listener: (event: StreamEvent) => void) => Promise<() => void>,
    readiness: { conversationId: string } | { conversationIds: string[] },
  ): Promise<void> {
    let closed = false;
    let ready = false;
    let unsubscribe: (() => void) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const pending: StreamEvent[] = [];
    const cleanup = () => {
      closed = true;
      streams.delete(response);
      clearInterval(heartbeat);
      heartbeat = undefined;
      pending.length = 0;
      const release = unsubscribe;
      unsubscribe = undefined;
      release?.();
    };
    // Install before awaiting setup: close can precede acquisition of unsubscribe.
    response.once("close", cleanup);
    response.once("error", () => { cleanup(); response.destroy(); });
    try {
      unsubscribe = await subscribe((event) => {
        if (closed || closing || response.destroyed) return;
        if (ready) sendEvent(response, event);
        else if (event !== "inbox.updated" || !pending.includes(event)) pending.push(event);
      });
      if (closed || closing || response.destroyed) {
        cleanup();
        return;
      }
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      streams.add(response);
      response.write(`event: ready\ndata: ${JSON.stringify(readiness)}\n\n`);
      ready = true;
      for (const event of pending) sendEvent(response, event);
      pending.length = 0;
      heartbeat = setInterval(() => {
        if (!closed && !closing && !response.destroyed) response.write(": keepalive\n\n");
      }, heartbeatIntervalMs);
      heartbeat.unref();
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  const server = createServer(async (request, response) => {
    try {
      if (!loopbackHost(request)) {
        json(response, 403, { error: "Forbidden host" });
        return;
      }
      if (request.headers.origin !== undefined) {
        json(response, 403, { error: "Direct browser origins are forbidden" });
        return;
      }
      if (!authorized(request, serviceToken)) {
        json(response, 401, { error: "Unauthorized" });
        return;
      }
      const actor = authenticatedActor(request);
      const url = new URL(request.url ?? "/", "http://conversations.local");

      const nativeMutationMatch = url.pathname.match(/^\/internal\/workspaces\/([^/]+)\/agent-collaboration$/);
      if (nativeMutationMatch && request.method === "POST") {
        response.setHeader("cache-control", "private, no-store");
        if (actor) { json(response, 403, { error: "Internal agent host only" }); return; }
        const envelope = await readJsonObject(request, 24 * 1024);
        if (Object.keys(envelope).some(key => !["agentIdentityId", "input"].includes(key)) || typeof envelope.agentIdentityId !== "string")
          throw new ConversationValidationError("Invalid native mutation envelope");
        const result = await service.mutateAgentConversation(nativeMutationMatch[1]!, envelope.agentIdentityId, envelope.input);
        if (!response.destroyed) json(response, 200, result);
        return;
      }

      const nativeContextAuthorizationMatch = url.pathname.match(/^\/internal\/workspaces\/([^/]+)\/agent-context-authorize$/);
      if (nativeContextAuthorizationMatch && request.method === "POST") {
        response.setHeader("cache-control", "private, no-store");
        if (actor) { json(response, 403, { error: "Internal agent host only" }); return; }
        const envelope = await readJsonObject(request, 12 * 1024);
        if (Object.keys(envelope).some(key => !["agentIdentityId", "conversationIds"].includes(key))
          || typeof envelope.agentIdentityId !== "string") throw new ConversationValidationError("Invalid native context authorization");
        const cancellation = new AbortController();
        const abort = () => cancellation.abort();
        request.once("aborted", abort); response.once("close", abort);
        if (request.aborted || response.destroyed) abort();
        try {
          await service.authorizeAgentContext(nativeContextAuthorizationMatch[1]!, envelope.agentIdentityId, envelope.conversationIds as string[], { signal: cancellation.signal });
          if (!cancellation.signal.aborted && !response.destroyed) json(response, 200, { authorized: true });
        } finally { request.off("aborted", abort); response.off("close", abort); }
        return;
      }

      const nativeContextMatch = url.pathname.match(/^\/internal\/workspaces\/([^/]+)\/agent-context$/);
      if (nativeContextMatch && request.method === "POST") {
        response.setHeader("cache-control", "private, no-store");
        if (actor) { json(response, 403, { error: "Internal agent host only" }); return; }
        const envelope = await readJsonObject(request, 4096);
        if (Object.keys(envelope).some(key => !["agentIdentityId", "input"].includes(key))
          || typeof envelope.agentIdentityId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(envelope.agentIdentityId)) {
          throw new ConversationValidationError("Invalid native context envelope");
        }
        const cancellation = new AbortController();
        const abort = () => cancellation.abort();
        request.once("aborted", abort); response.once("close", abort);
        if (request.aborted || response.destroyed) abort();
        try {
          const result = await service.readAgentContext(nativeContextMatch[1]!, envelope.agentIdentityId, envelope.input as AgentContextInput, { signal: cancellation.signal });
          if (!cancellation.signal.aborted && !response.destroyed) json(response, 200, result);
        } finally { request.off("aborted", abort); response.off("close", abort); }
        return;
      }

      const deliveryMatch = url.pathname.match(/^\/conversations\/([^/]+)\/delivery$/);
      if (deliveryMatch && request.method === "POST") {
        if (actor) { json(response, 403, { error: "Internal delivery only" }); return; }
        json(response, 200, await service.deliveryOperation(deliveryMatch[1]!, await readJsonObject(request)));
        return;
      }
      const messageAdmissionMatch = url.pathname.match(/^\/conversations\/([^/]+)\/message-admission$/);
      if (messageAdmissionMatch && request.method === "POST") {
        if (actor) { json(response, 403, { error: "Internal admission only" }); return; }
        json(response, 200, { admitted: await service.admitMessageContext(messageAdmissionMatch[1]!, await readJsonObject(request)) });
        return;
      }

      if (url.pathname === "/identities/me/inbox" && request.method === "GET") {
        response.setHeader("cache-control", "private, no-store");
        if (!actor) { json(response, 403, { error: "Authenticated identity required" }); return; }
        json(response, 200, { summaries: await service.listInbox(actor) });
        return;
      }
      if (url.pathname === "/identities/me/activity" && request.method === "GET") {
        response.setHeader("cache-control", "private, no-store");
        if (!actor) { json(response, 403, { error: "Authenticated identity required" }); return; }
        json(response, 200, await service.listActivity(actor, url.searchParams.get("before") ?? undefined, url.searchParams.get("workspaceId") ?? undefined, url.searchParams.get("view") ?? undefined));
        return;
      }
      const searchMatch = url.pathname.match(/^\/workspaces\/([^/]+)\/messages\/search$/);
      if (searchMatch && request.method === "GET") {
        response.setHeader("cache-control", "private, no-store");
        if (!actor) { json(response, 403, { error: "Authenticated identity required" }); return; }
        const conversationId = url.searchParams.get("conversationId"), cursor = url.searchParams.get("cursor");
        const optional = (name: string) => { const value = url.searchParams.get(name); return value === null ? {} : { [name]: value }; };
        json(response, 200, await service.searchMessages(actor, searchMatch[1]!, {
          query: url.searchParams.get("q") ?? undefined,
          ...(conversationId ? { conversationId } : {}), ...(cursor ? { cursor } : {}),
          ...optional("participantId"), ...optional("since"), ...optional("until"), ...optional("sort"),
        }));
        return;
      }
      const readMatch = url.pathname.match(/^\/conversations\/([^/]+)\/read$/);
      if (readMatch && request.method === "POST") {
        if (!actor) { json(response, 403, { error: "Authenticated identity required" }); return; }
        const input = await readJsonObject(request);
        json(response, 200, { readSequence: await service.acknowledgeRead(readMatch[1]!, actor, input.sequence as number) });
        return;
      }

      if (url.pathname === "/identities" && request.method === "POST") {
        const identity = await service.createIdentity((await readJson(request)) as CreateIdentityInput);
        json(response, 201, { identity });
        return;
      }
      if (url.pathname === "/identities" && request.method === "GET") {
        json(response, 200, { identities: await service.listIdentities() });
        return;
      }
      const identityMatch = url.pathname.match(/^\/identities\/([^/]+)$/);
      if (identityMatch && request.method === "GET") {
        json(response, 200, { identity: await service.getIdentity(identityMatch[1]!) });
        return;
      }
      if (identityMatch && request.method === "PATCH") {
        const input = (await readJson(request)) as UpdateIdentityInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        json(response, 200, { identity: await service.updateIdentity(
          identityMatch[1]!,
          input,
        ) });
        return;
      }

      if (url.pathname === "/workspaces" && request.method === "POST") {
        const workspace = await service.createWorkspace((await readJson(request)) as CreateWorkspaceInput);
        json(response, 201, { workspace });
        return;
      }
      if (url.pathname === "/workspaces" && request.method === "GET") {
        json(response, 200, { workspaces: await service.listWorkspaces() });
        return;
      }
      const workspaceMatch = url.pathname.match(/^\/workspaces\/([^/]+)$/);
      if (workspaceMatch && request.method === "GET") {
        json(response, 200, { workspace: await service.getWorkspace(workspaceMatch[1]!) });
        return;
      }
      if (workspaceMatch && request.method === "PATCH") {
        const input = (await readJson(request)) as UpdateWorkspaceInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        json(response, 200, { workspace: await service.updateWorkspace(
          workspaceMatch[1]!,
          input,
        ) });
        return;
      }
      const workspaceFoldersMatch = url.pathname.match(/^\/workspaces\/([^/]+)\/folders$/);
      if (workspaceFoldersMatch && request.method === "GET") {
        json(response, 200, { folders: await service.listWorkspaceFolders(workspaceFoldersMatch[1]!) });
        return;
      }
      if (workspaceFoldersMatch && request.method === "POST") {
        const input = await readJsonObject(request);
        requireActor(input, actor, "actorIdentityId");
        json(response, 201, { folder: await service.createWorkspaceFolder(
          workspaceFoldersMatch[1]!, input as unknown as CreateConversationFolderInput,
        ) });
        return;
      }
      const workspaceFolderMatch = url.pathname.match(/^\/workspaces\/([^/]+)\/folders\/([^/]+)$/);
      if (workspaceFolderMatch && request.method === "PATCH") {
        const input = await readJsonObject(request);
        requireActor(input, actor, "actorIdentityId");
        json(response, 200, { folder: await service.updateWorkspaceFolder(
          workspaceFolderMatch[1]!, workspaceFolderMatch[2]!, input as unknown as UpdateConversationFolderInput,
        ) });
        return;
      }
      const workspaceMembersMatch = url.pathname.match(/^\/workspaces\/([^/]+)\/members$/);
      if (workspaceMembersMatch && request.method === "POST") {
        const member = await service.addWorkspaceMember(
          workspaceMembersMatch[1]!,
          (await readJson(request)) as AddWorkspaceMemberInput,
        );
        json(response, 201, { member });
        return;
      }
      if (workspaceMembersMatch && request.method === "GET") {
        json(response, 200, { members: await service.listWorkspaceMembers(workspaceMembersMatch[1]!) });
        return;
      }
      const workspaceMemberMatch = url.pathname.match(/^\/workspaces\/([^/]+)\/members\/([^/]+)$/);
      if (workspaceMemberMatch && request.method === "PATCH") {
        const input = (await readJson(request)) as UpdateWorkspaceMemberInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        const member = await service.updateWorkspaceMember(
          workspaceMemberMatch[1]!,
          workspaceMemberMatch[2]!,
          input,
        );
        json(response, 200, { member });
        return;
      }
      const workspaceConversationsMatch = url.pathname.match(/^\/workspaces\/([^/]+)\/conversations$/);
      if (workspaceConversationsMatch && request.method === "POST") {
        const input = (await readJsonObject(request)) as CreateConversationInput;
        if (actor !== undefined && input.actorIdentityId !== undefined && input.actorIdentityId !== actor) {
          throw new ConversationValidationError("actorIdentityId must match the authenticated browser identity");
        }
        const conversation = await service.createConversation({
          ...input,
          workspaceId: workspaceConversationsMatch[1]!,
          ...(actor === undefined ? {} : { actorIdentityId: actor }),
        });
        json(response, 201, { conversation });
        return;
      }
      if (workspaceConversationsMatch && request.method === "GET") {
        json(response, 200, { conversations: await service.listWorkspaceConversations(workspaceConversationsMatch[1]!) });
        return;
      }

      if (request.method === "POST" && url.pathname === "/conversations") {
        const input = (await readJsonObject(request)) as CreateConversationInput;
        if (actor !== undefined && input.actorIdentityId !== undefined && input.actorIdentityId !== actor) {
          throw new ConversationValidationError("actorIdentityId must match the authenticated browser identity");
        }
        const conversation = await service.createConversation(actor === undefined ? input : { ...input, actorIdentityId: actor });
        json(response, 201, { conversation });
        return;
      }

      if (url.pathname === "/conversations/events" && request.method === "GET") {
        const conversationIds = [...new Set(url.searchParams.getAll("conversationId"))];
        const inbox = url.searchParams.get("inbox") === "1";
        if ((!conversationIds.length && !inbox) || conversationIds.length > 100 || conversationIds.some(id => !id)) {
          throw new ConversationValidationError("conversationId must identify between 1 and 100 Conversations, or request inbox updates");
        }
        if (inbox && !actor) { json(response, 403, { error: "Authenticated identity required" }); return; }
        await openEventStream(response, async (listener) => {
          const stopInbox = inbox ? await service.subscribeInbox(actor!, () => listener("inbox.updated")) : () => undefined;
          try {
            const stopConversations = await service.subscribeMany(conversationIds, listener);
            return () => { stopInbox(); stopConversations(); };
          } catch (error) { stopInbox(); throw error; }
        }, { conversationIds });
        return;
      }

      const attachmentContentMatch = url.pathname.match(/^\/conversations\/([^/]+)\/attachments\/([^/]+)\/content$/);
      if (attachmentContentMatch && request.method === "GET") {
        const content = await service.readAttachmentContent(
          attachmentContentMatch[1]!,
          attachmentContentMatch[2]!,
          actor,
        );
        response.writeHead(200, {
          "content-type": content.mimeType,
          "content-length": content.bytes.byteLength,
          "cache-control": "private, no-store",
          "content-security-policy": "default-src 'none'; sandbox",
          "x-content-type-options": "nosniff",
        });
        response.end(Buffer.from(content.bytes));
        return;
      }
      const attachmentsMatch = url.pathname.match(/^\/conversations\/([^/]+)\/attachments$/);
      if (attachmentsMatch && request.method === "POST") {
        if (actor === undefined) throw new ConversationValidationError("An authenticated participant is required to upload images");
        const contentType = request.headers["content-type"];
        if (typeof contentType !== "string") throw new ConversationValidationError("Content-Type must declare the image type");
        const attachment = await service.uploadAttachment(
          attachmentsMatch[1]!,
          actor,
          url.searchParams.get("filename") ?? "",
          contentType.split(";", 1)[0]!.trim().toLowerCase(),
          await readAttachmentBytes(request),
        );
        json(response, 201, { attachment });
        return;
      }

      const taskPolicy = url.pathname.match(/^\/conversations\/([^/]+)\/task-policy$/);
      if (taskPolicy && request.method === "PATCH") {
        const input = await readJson(request) as { actorIdentityId: string; policy: "approval_required" | "allowed" };
        requireActor(input, actor, "actorIdentityId");
        await service.setAgentTaskPolicy(taskPolicy[1]!, input.actorIdentityId, input.policy);
        json(response, 200, { updated: true }); return;
      }
      const tasks = url.pathname.match(/^\/conversations\/([^/]+)\/tasks$/);
      if (tasks && request.method === "POST") {
        const input = await readJson(request) as import("./thread-tasks.ts").CreateFocusedTaskInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        json(response, 200, { thread: await service.createFocusedTask(tasks[1]!, input) }); return;
      }
      const taskTransition = url.pathname.match(/^\/internal\/thread-tasks\/([^/]+)$/);
      if (taskTransition && request.method === "POST") {
        if (actor !== undefined) throw new ConversationValidationError("Private task transition required");
        const input = await readJson(request) as import("./thread-tasks.ts").FocusedTaskTransition;
        json(response, 200, await service.transitionFocusedTask(taskTransition[1]!, input)); return;
      }
      const threadsMatch = url.pathname.match(/^\/conversations\/([^/]+)\/threads$/);
      if (threadsMatch && request.method === "GET") {
        json(response, 200, { threads: await service.listThreads(threadsMatch[1]!) });
        return;
      }
      if (threadsMatch && request.method === "POST") {
        const input = await readJson(request) as CreateThreadInput;
        if (actor && input.administratorAdmission !== undefined) throw new ConversationValidationError("Thread service admission is not a browser input");
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        json(response, 200, { thread: await service.createThread(threadsMatch[1]!, input) });
        return;
      }

      const reportMatch = url.pathname.match(/^\/conversations\/([^/]+)\/reports$/);
      if (reportMatch && request.method === "POST") {
        const input = await readJsonObject(request);
        requireActor(input, actor, "actorIdentityId");
        json(response, 200, await service.reportThread(reportMatch[1]!, input as unknown as ReportThreadInput));
        return;
      }

      if (url.pathname === "/internal/conversation-deletions" && request.method === "GET") {
        if (actor !== undefined) throw new ConversationValidationError("Private deletion transport required");
        json(response, 200, { conversationIds: await service.listPendingConversationDeletions() }); return;
      }
      const deletion = url.pathname.match(/^\/internal\/conversations\/([^/]+)(\/deletion(?:\/retry)?)?$/);
      if (deletion) {
        if (actor !== undefined) throw new ConversationValidationError("Private deletion transport required");
        if (request.method === "POST" && deletion[2] === "/deletion/retry") {
          await service.retryConversationDeletion(deletion[1]!); json(response, 200, { deleted: true }); return;
        }
        if ((request.method === "POST" && deletion[2] === "/deletion") || (request.method === "DELETE" && !deletion[2])) {
          const input = await readJsonObject(request);
          if (request.method === "POST") json(response, 200, { conversation: await service.authorizeConversationDeletion(deletion[1]!, input.actorIdentityId as string, input.confirmedName as string) });
          else { await service.deleteConversation(deletion[1]!, input.actorIdentityId as string, input.confirmedName as string); json(response, 200, { deleted: true }); }
          return;
        }
      }

      const folderAssignmentMatch = url.pathname.match(/^\/conversations\/([^/]+)\/folder$/);
      if (folderAssignmentMatch && request.method === "PATCH") {
        const input = await readJsonObject(request);
        requireActor(input, actor, "actorIdentityId");
        json(response, 200, { conversation: await service.assignConversationFolder(
          folderAssignmentMatch[1]!, input as unknown as AssignConversationFolderInput,
        ) });
        return;
      }

      const lifecycleMatch = url.pathname.match(/^\/conversations\/([^/]+)\/lifecycle$/);
      if (lifecycleMatch && request.method === "GET") {
        json(response, 200, { lifecycle: await service.getConversationLifecycle(lifecycleMatch[1]!) });
        return;
      }
      if (lifecycleMatch && request.method === "PATCH") {
        const input = (await readJson(request)) as UpdateConversationLifecycleInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        json(response, 200, {
          lifecycle: await service.updateConversationLifecycle(lifecycleMatch[1]!, input),
        });
        return;
      }

      const conversationMatch = url.pathname.match(/^\/conversations\/([^/]+)$/);
      if (conversationMatch && request.method === "GET") {
        json(response, 200, { conversation: await service.getConversationMetadata(conversationMatch[1]!) });
        return;
      }
      if (conversationMatch && request.method === "PATCH") {
        const input = (await readJson(request)) as UpdateConversationInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        const conversation = await service.updateConversation(
          conversationMatch[1]!,
          input,
        );
        json(response, 200, { conversation });
        return;
      }

      const participantsMatch = url.pathname.match(/^\/conversations\/([^/]+)\/participants$/);
      if (participantsMatch && request.method === "PATCH") {
        const input = (await readJson(request)) as UpdateConversationParticipantsInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "actorIdentityId");
        const conversation = await service.updateConversationParticipants(
          participantsMatch[1]!,
          input,
        );
        json(response, 200, { conversation });
        return;
      }

      const cursorMatch = url.pathname.match(/^\/conversations\/([^/]+)\/cursors\/([^/]+)$/);
      if (cursorMatch && request.method === "GET") {
        json(response, 200, { sequence: await service.getCursor(cursorMatch[1]!, cursorMatch[2]!) });
        return;
      }

      const messagesMatch = url.pathname.match(/^\/conversations\/([^/]+)\/messages$/);
      if (messagesMatch && request.method === "GET") {
        const integerQuery = (name: string): number | undefined => {
          const value = url.searchParams.get(name);
          if (value === null) return undefined;
          if (!/^\d+$/.test(value)) throw new ConversationValidationError(`${name} must be an integer`);
          return Number(value);
        };
        json(response, 200, { messages: await service.listMessages(messagesMatch[1]!, {
          afterSequence: integerQuery("afterSequence"),
          beforeSequence: integerQuery("beforeSequence"),
          limit: integerQuery("limit"),
        }) });
        return;
      }
      if (messagesMatch && request.method === "POST") {
        const idempotencyKey = request.headers["idempotency-key"];
        if (Array.isArray(idempotencyKey)) {
          throw new ConversationValidationError("idempotency key must be a single header value");
        }
        const input = (await readJson(request)) as CreateMessageInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "participantId");
        const message = await service.createMessage(
          messagesMatch[1]!,
          input,
          idempotencyKey,
        );
        json(response, 201, { message });
        return;
      }

      const responseMatch = url.pathname.match(/^\/conversations\/([^/]+)\/responses$/);
      if (responseMatch && request.method === "POST") {
        const input = (await readJson(request)) as CreateResponseInput;
        requireActor(input as unknown as Record<string, unknown>, actor, "participantId");
        const result = await service.createResponse(
          responseMatch[1]!,
          input,
        );
        json(response, result.created ? 201 : 200, result);
        return;
      }

      const eventsMatch = url.pathname.match(/^\/conversations\/([^/]+)\/events$/);
      if (eventsMatch && request.method === "GET") {
        const conversationId = eventsMatch[1]!;
        await openEventStream(response, (listener) => service.subscribe(conversationId, listener), { conversationId });
        return;
      }

      json(response, 404, { error: "Not found" });
    } catch (error) {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) {
        response.end();
        return;
      }
      const status =
        error instanceof ConversationGoneError
          ? 410
          : error instanceof ConversationNotFoundError
          ? 404
          : error instanceof ConversationPayloadTooLargeError
            ? 413
            : error instanceof ConversationConflictError
            ? 409
            : error instanceof ConversationValidationError
              ? 400
              : 500;
      json(response, status, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  const host = options.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;

  return {
    endpoint: `http://${host}:${address.port}`,
    service,
    serviceToken,
    async close() {
      closing = true;
      for (const stream of streams) stream.end();
      streams.clear();
      try {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeAllConnections();
        });
      } finally {
        await service.close();
      }
    },
  };
}
