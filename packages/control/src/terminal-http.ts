import type { IncomingMessage, ServerResponse } from "node:http";
import { TerminalSessionError, TerminalSessions, type TerminalSessionScope } from "./terminal-sessions.ts";

export interface TerminalConversationScope { workspaceId: string; conversationId: string; cwd?: string; executionAllowed?: boolean }
export interface TerminalHttpOptions {
  sessions: TerminalSessions;
  terminalTools?: import("./native-terminal-tools.ts").NativeTerminalTools;
  resolveScope(conversationId: string, identityId: string): Promise<TerminalConversationScope>;
  resolveDirectory?(conversationId: string, identityId: string): Promise<TerminalConversationScope>;
  origin?: string;
  authenticated(): boolean;
}

function sendJson(response: ServerResponse, status: number, body: unknown, origin?: string): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "private, no-store");
  response.setHeader("x-content-type-options", "nosniff");
  if (origin) {
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("access-control-allow-credentials", "true");
    response.setHeader("vary", "Origin");
  }
  response.end(JSON.stringify(body));
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) throw new TerminalSessionError("Content-Type must be application/json", 400);
  const chunks: Buffer[] = [];
  let size = 0;
  const deadline = setTimeout(() => request.destroy(), 5_000);
  deadline.unref();
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += value.length;
      if (size > 128 * 1024) throw new TerminalSessionError("Terminal request is too large", 413);
      chunks.push(value);
    }
  } finally { clearTimeout(deadline); }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch { throw new TerminalSessionError("Invalid terminal request", 400); }
}

function integer(value: unknown, fallback?: number): number {
  const selected = value === undefined ? fallback : value;
  if (typeof selected !== "number" || !Number.isSafeInteger(selected)) throw new TerminalSessionError("Terminal dimensions are invalid", 400);
  return selected;
}

function event(response: ServerResponse, name: string, value: unknown, id?: number): void {
  // Disconnect slow consumers; the bounded replay cursor is their recovery path.
  if (response.destroyed) return;
  if (response.writableLength > 512 * 1024) { response.destroy(); return; }
  response.write(`${id === undefined ? "" : `id: ${id}\n`}event: ${name}\ndata: ${JSON.stringify(value)}\n\n`);
}

let pendingRequests = 0;

export async function handleTerminalHttp(request: IncomingMessage, response: ServerResponse,
  identityId: string, options: TerminalHttpOptions): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
  const match = url.pathname.match(/^\/local\/conversations\/([^/]+)\/terminals(?:\/([^/]+)(?:\/(events|input|resize|stop))?)?$/);
  if (!match) return false;
  if (pendingRequests >= 32) {
    response.setHeader("connection", "close");
    sendJson(response, 409, { error: "Terminal host is busy; retry shortly" }, options.origin);
    return true;
  }
  const creationVersion = options.sessions.creationVersion();
  pendingRequests++;
  try {
    const conversationId = decodeURIComponent(match[1]!);
    const sessionId = match[2] ? decodeURIComponent(match[2]) : undefined;
    const action = match[3];
    const resolve = async () => {
      if (!options.authenticated()) throw new TerminalSessionError("Local browser session required", 401);
      const current = await options.resolveScope(conversationId, identityId);
      if (!options.authenticated()) throw new TerminalSessionError("Local browser session required", 401);
      if (current.conversationId !== conversationId) throw new TerminalSessionError("Terminal resource scope changed", 403);
      return current;
    };
    const sharing = sessionId === "sharing" && !action;
    if (sharing && request.method === "GET" && options.authenticated() && !options.terminalTools?.hasRequests(conversationId, identityId)) {
      sendJson(response, 200, { shares: [] }, options.origin);
      return true;
    }
    const resolved = await resolve();
    const scope: TerminalSessionScope = { identityId, workspaceId: resolved.workspaceId, conversationId: resolved.conversationId };
    const recheck = async () => {
      const current = await resolve();
      if (current.workspaceId !== scope.workspaceId) throw new TerminalSessionError("Terminal resource scope changed", 403);
      return current;
    };
    if (sharing && options.terminalTools) {
      if (request.method === "GET") {
        sendJson(response, 200, { shares: options.terminalTools.list(scope) }, options.origin);
        return true;
      }
      if (request.method !== "POST" || url.search) throw new TerminalSessionError("Invalid sharing request", 400);
      const input = await body(request);
      const { id, decision } = input;
      if (typeof id !== "string" || !id || Object.keys(input).length !== 2
        || (decision !== "approve" && decision !== "deny" && decision !== "revoke")) throw new TerminalSessionError("Invalid sharing decision", 400);
      const current = await recheck();
      if (decision === "approve" && current.executionAllowed === false) throw new TerminalSessionError("Conversation unavailable", 409);
      options.terminalTools.decide(scope, id, decision, options.authenticated);
      sendJson(response, 200, { ok: true }, options.origin);
      return true;
    }
    if (!sessionId && request.method === "GET") {
      sendJson(response, 200, { sessions: options.sessions.list(scope), support: options.sessions.support() }, options.origin);
      return true;
    }
    if (!sessionId && request.method === "POST") {
      const input = await body(request);
      const current = options.resolveDirectory ? await options.resolveDirectory(conversationId, identityId) : await recheck();
      const admitted = await recheck();
      if (current.executionAllowed === false || admitted.executionAllowed === false) throw new TerminalSessionError("Conversation deletion is in progress", 409);
      if (!current.cwd || current.workspaceId !== scope.workspaceId || current.conversationId !== conversationId) throw new TerminalSessionError("Terminal working directory unavailable", 409);
      const session = options.sessions.create(scope, current.cwd, { cols: integer(input.cols, 80), rows: integer(input.rows, 24), persistent: input.persistent === true }, creationVersion);
      sendJson(response, 201, { session }, options.origin);
      return true;
    }
    if (sessionId && action === "events" && request.method === "GET") {
      if ([...url.searchParams.keys()].some(key => key !== "after" || url.searchParams.getAll(key).length !== 1)) throw new TerminalSessionError("Invalid terminal event query", 400);
      const rawAfter = request.headers["last-event-id"] ?? url.searchParams.get("after") ?? "0";
      if (typeof rawAfter !== "string" || !/^\d+$/.test(rawAfter)) throw new TerminalSessionError("Invalid terminal replay cursor", 400);
      const after = Number(rawAfter);
      const attached = options.sessions.attach(scope, sessionId, after, item => {
        if (!options.authenticated()) { response.destroy(); return; }
        if ("ended" in item) { event(response, "ended", item.ended); response.end(); }
        else event(response, "output", { data: item.data }, item.sequence);
      });
      // Resource ownership and cursor validity must be established before sending 200.
      response.statusCode = 200;
      response.setHeader("content-type", "text/event-stream; charset=utf-8");
      response.setHeader("cache-control", "private, no-store");
      response.setHeader("x-accel-buffering", "no");
      response.setHeader("x-content-type-options", "nosniff");
      if (options.origin) {
        response.setHeader("access-control-allow-origin", options.origin);
        response.setHeader("access-control-allow-credentials", "true");
        response.setHeader("vary", "Origin");
      }
      response.once("close", attached.detach);
      response.flushHeaders();
      event(response, "attached", { session: attached.session, gap: attached.gap });
      for (const item of attached.replay) event(response, "output", { data: item.data }, item.sequence);
      if (attached.session.state !== "running") { event(response, "ended", attached.session); response.end(); }
      else {
        let validating = false;
        const heartbeat = setInterval(() => {
          if (validating) return;
          validating = true;
          void (async () => {
            await recheck();
            if (response.writableLength > 512 * 1024) response.destroy();
            else response.write(": keepalive\n\n");
          })().catch(() => response.destroy()).finally(() => { validating = false; });
        }, 15_000);
        heartbeat.unref();
        response.once("close", () => clearInterval(heartbeat));
      }
      return true;
    }
    if (sessionId && request.method === "POST" && action) {
      const input = action === "stop" ? {} : await body(request);
      const control = options.sessions.control(scope, sessionId);
      const actor = { kind: "human" as const, id: identityId };
      await recheck();
      // Compatibility input/Stop are explicit human operations. Passive resize cannot steal control.
      const lease = control.claim(actor, action !== "resize");
      await control.run(actor, lease.token, lease.epoch, async () => { if ((await recheck()).executionAllowed === false && action !== "stop") throw new TerminalSessionError("Conversation deletion is in progress", 409); }, () => {
      if (action === "input") {
        if (typeof input.data !== "string") throw new TerminalSessionError("Terminal input is invalid", 400);
        options.sessions.input(scope, sessionId, input.data);
        sendJson(response, 204, undefined, options.origin);
      } else if (action === "resize") {
        options.sessions.resize(scope, sessionId, integer(input.cols), integer(input.rows));
        sendJson(response, 204, undefined, options.origin);
      } else if (action === "stop") {
        sendJson(response, 200, { session: options.sessions.stop(scope, sessionId) }, options.origin);
      }
      });
      return true;
    }
    response.setHeader("allow", sessionId && action === "events" ? "GET" : sessionId ? "POST" : "GET, POST");
    sendJson(response, 405, { error: "Method not allowed" }, options.origin);
    return true;
  } catch (error) {
    if (error instanceof URIError) { sendJson(response, 400, { error: "Invalid terminal resource" }, options.origin); return true; }
    if (response.headersSent) { response.destroy(); return true; }
    if (error instanceof TerminalSessionError || (error && typeof error === "object" && "status" in error)) {
      const typed = error as { status: number; message: string };
      if (typed.status === 400 || typed.status === 413) response.setHeader("connection", "close");
      sendJson(response, typed.status, { error: typed.message }, options.origin);
    } else sendJson(response, 500, { error: "Terminal request failed" }, options.origin);
    return true;
  } finally { pendingRequests--; }
}
