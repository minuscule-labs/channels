import {hostedAppRoute} from "./hosted-app-routes.ts";
import { serverHarnesses } from "./hosted-harnesses.ts";
import type { WorkspaceAgentAvailabilityInput } from "./shared-execution-contracts.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_IMAGE_BYTES, type CreateConversationInput, type CreateMessageInput } from "@minu/channels-core";
import { AccountAccessError } from "./account-principal.ts";
import type { HostedAuthorization, HostedWorkspaceGuard } from "./hosted-authorization.ts";
import { HostedEventStream } from "./hosted-events.ts";
import {
  integerQuery, mutationOrigin, onlyFields, queryFields, readBytes, readObject,
  requestHeaders, sendError, sendJson,
} from "./hosted-http.ts";
import { TeamAccessError } from "./team-auth.ts";
import type { HostedServerOptions } from "./hosted-server.ts";

export function createHostedRoutes(options: HostedServerOptions & { policy: HostedAuthorization; streams: Set<HostedEventStream> }) {
  return async (request: IncomingMessage, response: ServerResponse, url: URL, streamReady?: () => void): Promise<void> => {
    // A successful provisional guard is not a commit receipt; report later errors conservatively as uncertain.
    let admitted = false;
    try {
      if (request.method !== "GET" && request.method !== "POST") throw new TeamAccessError("invalid-input", 405, "Method not allowed.");
      if (request.method === "POST") mutationOrigin(request, options.origin);
      if (request.headers["last-event-id"] !== undefined) throw new TeamAccessError("invalid-input", 400, "Event replay is unavailable. Reload authoritative state.");
      const scope = await options.policy.authenticate(requestHeaders(request));
      const path = url.pathname.slice("/api/crew".length), service = options.service, actor = scope.principal.identityId;
      const reply = async (value: unknown, guard: HostedWorkspaceGuard, status = 200) => { await guard.check(); sendJson(response, value, status); };
      const admission = (guard: HostedWorkspaceGuard, admin = false) => async () => {
        const access = await guard.check();
        if (admin && access.role !== "owner" && access.role !== "admin") throw new AccountAccessError("forbidden");
        if (request.aborted || response.destroyed) throw new TeamAccessError("unavailable", 503, "Request closed.");
        admitted = true;
      };
      const workspaceHosts = /^\/workspaces\/([a-zA-Z0-9_-]{1,128})\/execution-hosts$/.exec(path);
      if (options.hostEnrollment && (path === "/execution-hosts" || (workspaceHosts && request.method === "GET"))) {
        queryFields(url, []);
        if (request.method === "GET") {
          const result = await options.hostEnrollment.list(scope, workspaceHosts?.[1]);
          if (workspaceHosts) {
            const access = await (await scope.workspace(workspaceHosts[1]!, "read")).check();
            if (access.role !== "owner" && access.role !== "admin") throw new AccountAccessError("forbidden");
          } else await scope.check();
          sendJson(response, result);
        } else {
          const result = await options.hostEnrollment.manage(scope, await readObject(request), () => {
            if (request.aborted || response.destroyed) throw new TeamAccessError("unavailable", 503, "Request closed.");
            admitted = true;
          });
          await scope.check();
          sendJson(response, result);
        }
        return;
      }
      if(await hostedAppRoute(options,scope,request,response,url,()=>{admitted=true;}))return;
      const actions=/^\/conversations\/([^/]+)\/agent-actions(?:\/([^/]+))?$/.exec(path);
      if(actions){
        if(!options.agentActions)throw new TeamAccessError("not-found",404,"Hosted participant actions unavailable.");
        queryFields(url,[]);const conversationId=decodeURIComponent(actions[1]!),requestId=actions[2]?decodeURIComponent(actions[2]):undefined;
        if(request.method==="GET"){
          const value=requestId?{receipt:await options.agentActions.read(scope,conversationId,requestId)}:{receipts:await options.agentActions.pending(scope,conversationId)};
          await scope.check();sendJson(response,value);return;
        }
        if(requestId)throw new TeamAccessError("not-found",404,"Unknown action route.");
        const body=await readObject(request);onlyFields(body,["requestId","action","identityId"]);
        const receipt=await options.agentActions.submit(scope,conversationId,body,()=>{
          if(request.aborted || response.destroyed)throw new TeamAccessError("unavailable",503,"Request closed before action acceptance.");
          admitted=true;
        });
        await scope.check();sendJson(response,{receipt},202);return;
      }
      const sharing = /^\/workspaces\/([^/]+)\/workspace-agents(?:\/([^/]+)\/availability|\/(harnesses))?$/.exec(path);
      if (sharing) {
        if (!options.sharedExecution) throw new TeamAccessError("not-found",404,"Workspace agents are unavailable.");
        queryFields(url,[]);
        const workspaceId = decodeURIComponent(sharing[1]!), configId = sharing[2] ? decodeURIComponent(sharing[2]) : undefined;
        const guard = await scope.workspace(workspaceId,"read");
        const setup = options.agentSetup;
        if (sharing[3] || (request.method === "POST" && !configId)) {
          const checkAdmin = async () => {
            const { role } = await guard.check();
            if (role !== "owner" && role !== "admin") throw new AccountAccessError("forbidden");
          };
          if (!setup?.available(workspaceId)) throw new TeamAccessError("not-found",404,"Server agent setup unavailable.");
          await checkAdmin();
          if (sharing[3]) {
            if (request.method !== "GET") throw new TeamAccessError("invalid-input",405,"Method not allowed.");
            const harnesses = await setup.harnesses();
            await checkAdmin();
            sendJson(response, { harnesses });
          } else {
            const body = await readObject(request);
            onlyFields(body, ["name", "harness"]);
            const name = typeof body.name === "string" ? body.name.trim() : "";
            const harness = serverHarnesses.find(value => value === body.harness);
            if (!harness || !/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,47}$/.test(name)) {
              throw new TeamAccessError("invalid-input",400,"Choose a supported harness and a valid agent name.");
            }
            await setup.create(workspaceId, { name, harness }, admission(guard, true));
            await checkAdmin();
            sendJson(response, { created: true }, 201);
          }
          return;
        }
        if (request.method === "GET" && !configId) {
          const agents = await options.sharedExecution.policy.catalog(workspaceId,actor);
          for (const agent of agents) {
            if (options.hostDelivery?.connectedOnly(agent.configId)) {
              agent.device = agent.state === "enabled" ? await options.hostDelivery.availability(workspaceId, agent.configId) : "unavailable";
            }
          }
          const access = await guard.check();
          sendJson(response,{agents:access.role === "member" ? agents.filter(agent=>agent.state === "enabled") : agents,role:access.role,
            ...(access.role !== "member" && setup?.available(workspaceId) ? { canCreateServerAgent: true } : {})}); return;
        }
        if (request.method === "POST" && configId) {
          const body = await readObject(request); onlyFields(body,["expectedRevision","enabled"]);
          if (!/^[A-Za-z0-9_-]{1,512}$/.test(configId) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0
            || typeof body.enabled !== "boolean") throw new TeamAccessError("invalid-input",400,"Choose enabled or disabled for this configured workspace agent.");
          await options.sharedExecution.change(requestHeaders(request),scope.principal,scope.sessionId,workspaceId,configId,body as unknown as WorkspaceAgentAvailabilityInput,()=>{
            if (request.aborted || response.destroyed) throw new TeamAccessError("unavailable",503,"Request closed.");
            admitted = true;
          });
          const access = await guard.check();
          if (access.role !== "owner" && access.role !== "admin") throw new AccountAccessError("forbidden");
          sendJson(response,{changed:true}); return;
        }
        throw new TeamAccessError("not-found",404,"Unknown sharing route.");
      }
      if (path === "/workspaces" && request.method === "GET") {
        queryFields(url, []);
        const result = await options.membership.workspaces(options.auth.headers(request.headers.cookie)), workspaces = [],guards:HostedWorkspaceGuard[]=[];
        for (const item of result.workspaces) {
          try { const guard=await scope.workspace(item.id,"read"),access=await guard.check(); const workspace=await service.getWorkspace(item.id);await (await scope.workspace(item.id,"read")).check();guards.push(guard);workspaces.push({ ...workspace, role: access.role }); }
          catch (error) { if (!(error instanceof AccountAccessError) || error.code !== "forbidden") throw error; }
        }
        await Promise.all(guards.map(guard=>guard.check()));await scope.check(); sendJson(response, { workspaces }); return;
      }
      const workspace = /^\/workspaces\/([^/]+)\/(conversations|messages\/search)$/.exec(path);
      if (workspace) {
        const id = decodeURIComponent(workspace[1]!), action = request.method === "POST" ? "participate" : "read";
        const guard = await scope.workspace(id, action);
        if (workspace[2] === "messages/search" && request.method === "GET") {
          queryFields(url, ["q", "conversationId", "participantId", "since", "until", "sort", "cursor"]);
          const conversationId = url.searchParams.get("conversationId") ?? undefined;
          const conversationGuard = conversationId ? await scope.conversation(conversationId, "read") : undefined;
          if (conversationGuard && conversationGuard.workspaceId !== id) throw new AccountAccessError("forbidden");
          const value = (name: string) => url.searchParams.get(name) ?? undefined;
          const result = await service.searchMessages(actor, id, { query: value("q"), conversationId, participantId: value("participantId"), since: value("since"), until: value("until"), sort: value("sort"), cursor: value("cursor") });
          if (conversationGuard) await conversationGuard.check();
          for (const hit of result.items) {
            if (hit.workspaceId !== id || (await scope.conversation(hit.conversationId, "read")).workspaceId !== id
              || (hit.parentConversationId && (await scope.conversation(hit.parentConversationId, "read")).workspaceId !== id)) throw new AccountAccessError("forbidden");
          }
          await reply(result, guard); return;
        }
        if (workspace[2] === "conversations") {
          queryFields(url, []);
          if (request.method === "GET") {
            const conversations = await service.listWorkspaceConversations(id);
            for (const item of conversations) if ((await scope.conversation(item.id, "read")).workspaceId !== id) throw new AccountAccessError("forbidden");
            await reply({ conversations }, guard); return;
          }
          const body = await readObject(request); onlyFields(body, ["id", "name", "participantIds", "folderId"]);
          // A caller-stable ID permits lookup/reconciliation after an uncertain create response.
          if (typeof body.id !== "string") throw new TeamAccessError("invalid-input", 400, "A caller-stable conversation ID is required.");
          const current = await guard.check();
          if (current.role !== "owner" && current.role !== "admin") throw new AccountAccessError("forbidden");
          const result = await service.createConversation({ ...body, workspaceId: id, actorIdentityId: actor } as unknown as CreateConversationInput, admission(guard, true));
          await reply({ conversation: result }, guard, 201); return;
        }
      }
      const conversation = /^\/conversations\/([^/]+)(?:\/(messages|threads|read|attachments|events)(?:\/([^/]+)\/(content))?)?$/.exec(path);
      if (conversation) {
        const id = decodeURIComponent(conversation[1]!), route = conversation[2], attachmentId = conversation[3] ? decodeURIComponent(conversation[3]) : undefined;
        const guard = await scope.conversation(id, request.method === "POST" ? "participate" : "read");
        if (!route && request.method === "GET") { queryFields(url, []); await reply({ conversation: await service.getConversationMetadata(id) }, guard); return; }
        if (route === "messages" && !attachmentId) {
          queryFields(url, request.method === "GET" ? ["afterSequence", "beforeSequence", "limit"] : []);
          if (request.method === "GET") {
            const messages = await service.listMessages(id, { afterSequence: integerQuery(url, "afterSequence", undefined, 0, Number.MAX_SAFE_INTEGER), beforeSequence: integerQuery(url, "beforeSequence", undefined, 0, Number.MAX_SAFE_INTEGER), limit: integerQuery(url, "limit", 100, 1, 100) });
            await reply({ messages }, guard); return;
          }
          const body = await readObject(request); onlyFields(body, ["id", "body", "to", "replyTo", "attachmentIds"]);
          const key = request.headers["idempotency-key"];
          if (typeof key !== "string" || !key.trim()) throw new TeamAccessError("invalid-input", 400, "An idempotency key is required.");
          const input = { ...body, participantId: actor } as unknown as CreateMessageInput;
          await options.agentActions?.validateDeviceMessage(id, input);
          const result = await service.createMessage(id, input, key, admission(guard));
          await options.agentActions?.messageSaved(result);
          await reply({ message: result }, guard, 201); return;
        }
        if (route === "threads" && !attachmentId) {
          queryFields(url, []);
          if (request.method === "GET") { await reply({ threads: await service.listThreads(id) }, guard); return; }
          const body = await readObject(request); onlyFields(body, ["rootMessageId"]);
          const result = await service.createThread(id, { rootMessageId: body.rootMessageId as string, actorIdentityId: actor }, admission(guard));
          await reply({ thread: result }, guard, 201); return;
        }
        if (route === "read" && request.method === "POST" && !attachmentId) {
          queryFields(url, []); const body = await readObject(request); onlyFields(body, ["sequence"]);
          const sequence = await service.acknowledgeRead(id, actor, body.sequence as number, admission(guard));
          await reply({ sequence, readSequence:sequence }, guard); return;
        }
        if (route === "attachments") {
          if (attachmentId && request.method === "GET") {
            queryFields(url, []);
            const content = await service.readAttachmentContent(id, attachmentId, actor); await guard.check();
            response.writeHead(200, { "content-type": content.mimeType, "content-length": content.bytes.byteLength, "content-security-policy": "default-src 'none'; sandbox", "content-disposition": "inline" });
            response.end(Buffer.from(content.bytes)); return;
          }
          if (!attachmentId && request.method === "POST") {
            queryFields(url, ["filename"]); const filename = url.searchParams.get("filename") ?? "";
            const contentType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
            const bytes = await readBytes(request, MAX_IMAGE_BYTES);
            const attachment = await service.uploadAttachment(id, actor, filename, contentType, bytes, admission(guard));
            await reply({ attachment }, guard, 201); return;
          }
        }
        if (route === "events" && request.method === "GET" && !attachmentId) {
          queryFields(url, []);
          if (options.streams.size >= 64) throw new TeamAccessError("rate-limited", 429, "Too many live streams. Close another connection and retry.");
          const stream = new HostedEventStream({ response, conversationId: id, check: guard.check,
            subscribe: listener => service.subscribe(id, listener), heartbeatIntervalMs: options.heartbeatIntervalMs,
            maxQueuedEvents: options.maxQueuedEvents, maxQueuedBytes: options.maxQueuedBytes,
            onReady: streamReady, onClose: () => options.streams.delete(stream) });
          options.streams.add(stream); await stream.open(); return;
        }
      }
      throw new TeamAccessError("not-found", 404, "Unknown hosted route.");
    } catch (error) { sendError(response, error, admitted); }
  };
}
