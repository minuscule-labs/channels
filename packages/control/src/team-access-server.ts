import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";
import { AccountAccessError } from "./account-principal.ts";
import { HostedAuthorization, type HostedRequestAuthorization } from "./hosted-authorization.ts";
import { requestHeaders, requestTarget, securityHeaders } from "./hosted-http.ts";
import { TeamAuth, TeamAccessError, type TeamAuthResponse } from "./team-auth.ts";
import { TeamMembership } from "./team-membership.ts";
import { TeamAccountAccess } from "./team-account.ts";
import type { TeamSignInInput, TeamRecoveryInput, TeamRegisterInput, TeamSetupInput, TeamInvitationCreateInput, TeamRoleChangeInput, TeamOwnerTransferInput } from "./team-access-contracts.ts";

export interface TeamAccessServerOptions { auth: TeamAuth; membership: TeamMembership; origin: string; webDirectory: string; host?: "127.0.0.1" | "::1"; port?: number; afterSetup?(): Promise<void> }
export type TeamAccessHandlerOptions = Omit<TeamAccessServerOptions, "host" | "port">;
export interface TeamAccessServer { endpoint: string; close(): Promise<void> }
const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2" };
function send(response: ServerResponse, value: unknown, status = 200, cookies: string[] = []) {
  if (cookies.length) response.setHeader("set-cookie", cookies);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); response.end(JSON.stringify(value));
}
async function jsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") throw new TeamAccessError("invalid-input", 415, "Use application/json.");
  const chunks: Buffer[] = []; let size = 0;
  const timer = setTimeout(() => request.destroy(new Error("Authentication request deadline exceeded")), 15_000); timer.unref();
  try {
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += Buffer.byteLength(chunk); if (size > 8192) { request.resume(); throw new TeamAccessError("invalid-input", 413, "Request too large."); } chunks.push(Buffer.from(chunk));
  }
  } finally { clearTimeout(timer); }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new TeamAccessError("invalid-input", 400, "Invalid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TeamAccessError("invalid-input", 400, "Use a JSON object.");
  return value as Record<string, unknown>;
}
function fields(input: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new TeamAccessError("invalid-input", 400, "Unexpected request field.");
}
/** Closed access-only composition: no control/collaboration proxy, local credentials or provider handler. */
export function createTeamAccessHandler(options: TeamAccessHandlerOptions): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  if (options.auth.origin !== options.origin || options.membership.auth !== options.auth) throw new Error("Team access composition mismatch");
  const approved = new URL(options.origin), directory = resolve(options.webDirectory);
  let attempts = 0, resetAt = 0;
  const policy = new HostedAuthorization({ resolver: options.auth.resolver, resources: options.auth.options.publicStorage });
  const accounts = new TeamAccountAccess(options.auth);
  return async (request, response) => {
    securityHeaders(response);
    try {
      const url = requestTarget(request, options.origin), path = url.pathname;
      if (url.search) throw new TeamAccessError("invalid-input", 400, "Team access does not accept query parameters.");
      const headers = requestHeaders(request); headers.set("origin", options.origin);
      let pinned: HostedRequestAuthorization | undefined;
      const admit = () => { if (request.aborted || response.destroyed) throw new TeamAccessError("unavailable", 503, "Request closed."); };
      const wrapped = <T>(result: TeamAuthResponse<T>) => send(response, result.value, 200, result.setCookies);
      if (path.startsWith("/team/api/")) {
        const publicRoute = (request.method === "GET" && path === "/team/api/status")
          || (request.method === "POST" && ["/team/api/setup", "/team/api/setup/preview", "/team/api/register", "/team/api/sign-in", "/team/api/invitations/preview", "/team/api/account/recover", "/team/api/account/reset"].includes(path));
        if (!publicRoute) {
          pinned = await policy.authenticate(requestHeaders(request));
        }
        if (request.method === "GET") {
          if (path === "/team/api/status") { wrapped(await options.auth.status(headers)); return; }
          if (path === "/team/api/account") { const result = await accounts.profile(headers, pinned!); await pinned!.check(); send(response, result); return; }
          if (path === "/team/api/workspaces") {
            const result = await options.membership.workspaces(headers), workspaces = [];
            for (const item of result.workspaces) {
              try { const access = await (await pinned!.workspace(item.id, "read")).check(); workspaces.push({ ...item, role: access.role }); }
              catch (error) { if (!(error instanceof AccountAccessError) || error.code !== "forbidden") throw error; }
            }
            await pinned!.check(); send(response, { workspaces }); return;
          }
          const match = /^\/team\/api\/workspaces\/([^/]+)\/(members|invitations)$/.exec(path);
          if (match) {
            const id = decodeURIComponent(match[1]!), guard = await pinned!.workspace(id, "read");
            const result = match[2] === "members" ? await options.membership.members(headers, id) : await options.membership.list(headers, id);
            const access = await guard.check();
            if (match[2] === "invitations" && access.role === "member") throw new AccountAccessError("forbidden");
            send(response, match[2] === "members" ? { ...result, role: access.role } : result); return;
          }
          throw new TeamAccessError("not-found", 404, "Unknown access route.");
        }
        if (request.method !== "POST") throw new TeamAccessError("invalid-input", 405, "Method not allowed.");
        if (request.headers.origin !== options.origin || request.headers["sec-fetch-site"] === "cross-site") throw new TeamAccessError("forbidden", 403, "Forbidden origin.");
        if (["/team/api/sign-in", "/team/api/register", "/team/api/setup", "/team/api/setup/preview", "/team/api/invitations/preview", "/team/api/account/recover", "/team/api/account/reset", "/team/api/account/recovery-code", "/team/api/account/password"].includes(path)) {
          if (Date.now() >= resetAt) { attempts = 0; resetAt = Date.now() + 60_000; }
          if (++attempts > 20) { response.setHeader("retry-after", String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)))); throw new TeamAccessError("rate-limited", 429, "Too many attempts. Try again shortly."); }
        }
        const body = await jsonBody(request);
        await pinned?.check();
        if (path === "/team/api/account/profile") { fields(body, ["displayName"]); const result = await accounts.saveProfile(headers, body.displayName as string, pinned!, admit); await pinned!.check(); send(response, result); return; }
        if (path === "/team/api/account/password") { fields(body, ["currentPassword", "newPassword"]); send(response, await accounts.changePassword(headers, body.currentPassword as string, body.newPassword as string, pinned!, admit)); return; }
        if (path === "/team/api/account/sign-out-others") { fields(body, []); const result = await accounts.signOutOthers(headers, pinned!, admit); await pinned!.check(); send(response, result); return; }
        if (path === "/team/api/account/recovery-code") {
          fields(body, ["currentPassword"]);
          send(response, await accounts.generateRecoveryCode(headers, body.currentPassword as string, pinned!, admit)); return;
        }
        if (path === "/team/api/account/recover") {
          fields(body, ["login", "recoveryCode", "newPassword"]);
          send(response, await accounts.recover(body as unknown as TeamRecoveryInput, admit)); return;
        }
        if (path === "/team/api/account/reset") { fields(body, ["token", "newPassword"]); send(response, await accounts.reset(body.token as string, body.newPassword as string, admit)); return; }
        if (path === "/team/api/setup/preview") {
          fields(body, ["proof"]);
          send(response, await options.auth.previewSetup(body.proof as string)); return;
        }
        if (path === "/team/api/setup") { fields(body, ["proof", "accountName", "email", "password", "requestRecoveryCode", "displayName", "workspaceName"]); const result = await options.auth.setup(body as unknown as TeamSetupInput); await options.afterSetup?.(); wrapped(result); return; }
        if (path === "/team/api/register") { fields(body, ["token", "accountName", "email", "password", "requestRecoveryCode", "displayName"]); wrapped(await options.auth.register(body as unknown as TeamRegisterInput)); return; }
        if (path === "/team/api/sign-in") { fields(body, [Object.hasOwn(body, "email") ? "email" : "accountName", "password"]); wrapped(await options.auth.signIn(body as unknown as TeamSignInInput)); return; }
        if (path === "/team/api/sign-out") { fields(body, []); wrapped(await options.auth.signOut(headers)); return; }
        if (path === "/team/api/invitations/preview") { fields(body, ["token"]); send(response, await options.membership.preview(body.token as string)); return; }
        if (path === "/team/api/invitations/resume-preview") { fields(body, ["token"]); const result = await options.membership.resumePreview(headers, body.token as string); await pinned!.check(); send(response, result); return; }
        if (path === "/team/api/invitations/accept") { fields(body, ["token"]); const result = await options.membership.accept(headers, body.token as string, admit); await (await pinned!.workspace(result.workspace.id, "read")).check(); send(response, result); return; }
        const create = /^\/team\/api\/workspaces\/([^/]+)\/invitations$/.exec(path);
        if (create) { fields(body, ["requestId", "role", "expiresInHours"]); const id = decodeURIComponent(create[1]!), result = await options.membership.create(headers, id, body as unknown as TeamInvitationCreateInput, admit);
          const access = await (await pinned!.workspace(id, "read")).check(); if (access.role === "member" || (body.role === "admin" && access.role !== "owner")) throw new AccountAccessError("forbidden"); send(response, result); return; }
        const revoke = /^\/team\/api\/workspaces\/([^/]+)\/invitations\/([^/]+)\/revoke$/.exec(path);
        if (revoke) { fields(body, []); const result = await options.membership.revoke(headers, decodeURIComponent(revoke[1]!), decodeURIComponent(revoke[2]!), admit); await pinned!.check(); send(response, result); return; }
        const remove = /^\/team\/api\/workspaces\/([^/]+)\/members\/([^/]+)\/remove$/.exec(path);
        const roleChange = /^\/team\/api\/workspaces\/([^/]+)\/members\/([^/]+)\/(role|transfer-ownership)$/.exec(path);
        if (roleChange) {
          const transfer = roleChange[3] === "transfer-ownership"; fields(body, transfer ? ["expectedRole", "expectedUpdatedAt"] : ["expectedRole", "expectedUpdatedAt", "role"]);
          const result = await options.membership.changeRole(headers, decodeURIComponent(roleChange[1]!), decodeURIComponent(roleChange[2]!), body as unknown as TeamRoleChangeInput | TeamOwnerTransferInput, transfer, pinned!, admit);
          await pinned!.check(); send(response, result); return;
        }
        if (remove) { fields(body, []); const result = await options.membership.remove(headers, decodeURIComponent(remove[1]!), decodeURIComponent(remove[2]!), admit); await pinned!.check(); send(response, result); return; }
        throw new TeamAccessError("not-found", 404, "Unknown access route.");
      }
      if (request.method !== "GET" && request.method !== "HEAD") throw new TeamAccessError("not-found", 404, "Unknown access route.");
      let file: string, type: string;
      if (["/team", "/team/", "/team/setup", "/team/setup/", "/team/invite", "/team/invite/", "/team/sign-in", "/team/sign-in/", "/team/reset", "/team/reset/"].includes(path)) { file = resolve(directory, "team.html"); type = "text/html; charset=utf-8"; }
      else if (path.startsWith("/assets/")) {
        file = resolve(directory, decodeURIComponent(path.slice(1))); type = types[extname(file)]!;
        if (!type || !file.startsWith(`${resolve(directory, "assets")}${sep}`)) throw new TeamAccessError("not-found", 404, "Asset unavailable.");
      } else throw new TeamAccessError("not-found", 404, "Unknown access route.");
      let data: Buffer;
      try { data = await readFile(file); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") throw new TeamAccessError("not-found", 404, "Asset unavailable."); throw error; }
      response.writeHead(200, { "content-type": type }); response.end(request.method === "HEAD" ? undefined : data);
    } catch (error) {
      if (response.headersSent || response.destroyed) { response.destroy(); return; }
      if (error instanceof TeamAccessError) send(response, { code: error.code, error: error.message }, error.status);
      else if (error instanceof AccountAccessError) send(response, { code: error.code === "unauthenticated" ? "unauthorized" : error.code, error: error.message }, error.code === "unauthenticated" ? 401 : error.code === "forbidden" ? 403 : 503);
      else if (error instanceof URIError) send(response, { code: "invalid-input", error: "Malformed route." }, 400);
      else send(response, { code: "unavailable", error: "Team access is temporarily unavailable." }, 503);
    }
  };
}
/** Existing access-only listener; collaboration is enabled only by the separate hosted composition. */
export async function createTeamAccessServer(options: TeamAccessServerOptions): Promise<TeamAccessServer> {
  const server = createServer(createTeamAccessHandler(options));
  server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => { server.off("error", reject); resolve(); }); });
  const address = server.address() as AddressInfo;
  return { endpoint: `http://${address.family === "IPv6" ? "[::1]" : "127.0.0.1"}:${address.port}`, async close() { server.closeIdleConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}
