import type { IncomingMessage, ServerResponse } from "node:http";
import { AgentCredentialError } from "./agent-credentials.ts";
import type { AgentWorkSurfaces, SurfaceAdmission } from "./agent-work-surfaces.ts";
import type { BrowserAction, BrowserSessions } from "./browser-sessions.ts";
import { TerminalSessionError, type TerminalSessions, type TerminalSessionScope } from "./terminal-sessions.ts";
import type { TerminalConversationScope } from "./terminal-http.ts";
import type { SurfaceActor, SurfaceLease } from "./work-surface-control.ts";

export interface WorkSurfaceHost {
  terminals: TerminalSessions;
  browsers: BrowserSessions;
  agents?: AgentWorkSurfaces;
  resolveScope(conversationId: string, identityId: string): Promise<TerminalConversationScope>;
  resolveDirectory?(conversationId: string, identityId: string): Promise<TerminalConversationScope>;
}
export function surfaceJson(response: ServerResponse, status: number, body: unknown): void {
  let payload = JSON.stringify(body);
  if (payload && Buffer.byteLength(payload) > 2 * 1024 * 1024) { status = 413; payload = JSON.stringify({ error: "Private response exceeds limit" }); }
  response.writeHead(status, { "content-type": "application/json", "cache-control": "private, no-store", "x-content-type-options": "nosniff" }); response.end(payload);
}
export async function surfaceBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new TerminalSessionError("JSON required", 400);
  const chunks: Buffer[] = []; let size = 0;
  const timer = setTimeout(() => request.destroy(), 5000); timer.unref();
  try { for await (const raw of request) { const chunk = Buffer.from(raw); size += chunk.length; if (size > 96 * 1024) throw new TerminalSessionError("Request too large", 413); chunks.push(chunk); } }
  finally { clearTimeout(timer); }
  try { const body = JSON.parse(Buffer.concat(chunks).toString()); if (!body || Array.isArray(body) || typeof body !== "object") throw new Error(); return body; } catch { throw new TerminalSessionError("Invalid JSON", 400); }
}
export function surfaceError(response: ServerResponse, error: unknown): void {
  const status = error instanceof TerminalSessionError || error instanceof AgentCredentialError ? error.status : 503;
  // Never serialize native/Playwright errors (can contain capability URLs or input text).
  surfaceJson(response, status, { error: error instanceof AgentCredentialError ? error.code : error instanceof TerminalSessionError ? error.message : "Work surface operation unavailable" });
}
export async function humanSurfaceAdmission(host: WorkSurfaceHost, conversationId: string, identityId: string, authenticated: () => boolean): Promise<SurfaceAdmission> {
  const resolve = async () => { if (!authenticated()) throw new TerminalSessionError("Browser session required", 401); const result = await host.resolveScope(conversationId, identityId); if (!authenticated() || result.conversationId !== conversationId) throw new TerminalSessionError("Resource denied", 403); return result; };
  const initial = await resolve();
  return { scope: { identityId, workspaceId: initial.workspaceId, conversationId }, actor: { kind: "human", id: identityId }, recheck: async () => { if ((await resolve()).workspaceId !== initial.workspaceId) throw new TerminalSessionError("Resource denied", 403); } };
}
let active = 0;
/** Private, bounded discovery/snapshot/control API. No human cookie fallback for agent routes. */
export async function handleSurfaceHttp(request: IncomingMessage, response: ServerResponse, host: WorkSurfaceHost,
  human?: { id: string; authenticated(): boolean }): Promise<boolean> {
  const path = new URL(request.url ?? "/", "http://local").pathname;
  const agent = path.match(/^\/api\/agent\/v1\/work-surfaces\/(terminal|browser)$/);
  const browser = path.match(/^\/local\/conversations\/([\w-]+)\/browsers$/);
  if (!agent && !browser) return false;
  const terminalVersion = host.terminals.creationVersion(), browserVersion = host.browsers.creationVersion();
  if (active >= 16) { surfaceJson(response, 409, { error: "Work surface host busy" }); return true; }
  active++;
  try {
    if (request.method !== "POST") throw new TerminalSessionError("Use POST for private work-surface requests", 400);
    const input = await surfaceBody(request);
    const kind = agent?.[1] ?? "browser";
    const conversationId = agent ? input.conversationId : browser![1];
    if (typeof conversationId !== "string") throw new TerminalSessionError("Conversation required", 400);
    let admission: SurfaceAdmission;
    if (agent) {
      const auth = request.headers.authorization;
      if (!host.agents || !auth?.startsWith("Bearer chak_")) throw new AgentCredentialError(401, "unauthenticated");
      admission = await host.agents.admit(auth.slice(7), conversationId, kind === "terminal" ? "terminal.control" : "browser.control");
    } else {
      if (!human) throw new TerminalSessionError("Browser session required", 401);
      admission = await humanSurfaceAdmission(host, conversationId, human.id, human.authenticated);
    }
    const { scope, actor, recheck } = admission;
    const operation = input.operation;
    let result: unknown;
    const alive = async () => { if (response.destroyed || request.aborted) throw new TerminalSessionError("Request ended", 409); await recheck(); };
    if (operation === "list") result = kind === "terminal" ? { sessions: host.terminals.list(scope), support: host.terminals.support() } : { sessions: host.browsers.list(scope), support: host.browsers.support() };
    else if (operation === "create") {
      await alive();
      if (kind === "terminal") { const current = host.resolveDirectory ? await host.resolveDirectory(conversationId, scope.identityId) : await host.resolveScope(conversationId, scope.identityId); await alive(); if (current.executionAllowed === false) throw new TerminalSessionError("Conversation deletion is in progress", 409); if (!current.cwd || current.workspaceId !== scope.workspaceId || current.conversationId !== conversationId) throw new TerminalSessionError("Terminal working directory unavailable", 409); result = { session: host.terminals.create(scope, current.cwd, { cols: 80, rows: 24, persistent: input.persistent === true }, terminalVersion) }; }
      else result = { session: await host.browsers.create(scope, alive, browserVersion) };
    } else {
      if (typeof input.sessionId !== "string") throw new TerminalSessionError("Session required", 400);
      const id = input.sessionId;
      const control = kind === "terminal" ? host.terminals.control(scope, id) : host.browsers.control(scope, id);
      if (operation === "snapshot") result = kind === "terminal" ? host.terminals.snapshot(scope, id) : await host.browsers.snapshot(scope, id);
      else if (operation === "claim") { await alive(); result = { lease: control.claim(actor, actor.kind === "human" && input.takeover === true) }; }
      else {
        const lease = input.lease as SurfaceLease | undefined;
        if (!lease || typeof lease.token !== "string" || !Number.isSafeInteger(lease.epoch)) throw new TerminalSessionError("Control lease required", 409);
        result = await control.run<unknown>(actor, lease.token, lease.epoch, alive, () => {
          if (operation === "release") { control.release(actor, lease.token, lease.epoch); return { ok: true }; }
          if (operation !== "action" || !input.input || typeof input.input !== "object") throw new TerminalSessionError("Invalid operation", 400);
          if (kind === "browser") return host.browsers.act(scope, id, input.input as BrowserAction);
          const command = input.input as Record<string, unknown>;
          if (command.action === "input" && typeof command.data === "string") host.terminals.input(scope, id, command.data);
          else if (command.action === "resize") host.terminals.resize(scope, id, command.cols as number, command.rows as number);
          else if (command.action === "stop") return { session: host.terminals.stop(scope, id) };
          else throw new TerminalSessionError("Invalid terminal action", 400);
          return { ok: true };
        });
      }
    }
    await alive(); // Revoke/rotation/scope edit during asynchronous snapshot or side effect withholds private result.
    surfaceJson(response, 200, result);
  } catch (error) { if (!response.headersSent && !response.destroyed) surfaceError(response, error); }
  finally { active--; }
  return true;
}
