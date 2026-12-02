import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";
import { AccountAccessError } from "./account-principal.ts";
import { TeamAuth, TeamAccessError, type TeamAuthResponse } from "./team-auth.ts";
import { TeamMembership } from "./team-membership.ts";
import type { TeamCredentials, TeamRegisterInput, TeamSetupInput, TeamInvitationCreateInput } from "./team-access-contracts.ts";

export interface TeamAccessServerOptions { auth: TeamAuth; membership: TeamMembership; origin: string; webDirectory: string; host?: "127.0.0.1" | "::1"; port?: number }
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
export async function createTeamAccessServer(options: TeamAccessServerOptions): Promise<TeamAccessServer> {
  if (options.auth.origin !== options.origin || options.membership.auth !== options.auth) throw new Error("Team access composition mismatch");
  const approved = new URL(options.origin), directory = resolve(options.webDirectory);
  let attempts = 0, resetAt = 0;
  const server = createServer(async (request, response) => {
    response.setHeader("cache-control", "no-store"); response.setHeader("referrer-policy", "no-referrer"); response.setHeader("x-frame-options", "DENY"); response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (request.headers.host !== approved.host) throw new TeamAccessError("forbidden", 403, "Forbidden host.");
      const url = new URL(request.url ?? "/", options.origin), path = url.pathname;
      if (url.search) throw new TeamAccessError("invalid-input", 400, "Team access does not accept query parameters.");
      const headers = options.auth.headers(request.headers.cookie);
      const wrapped = <T>(result: TeamAuthResponse<T>) => send(response, result.value, 200, result.setCookies);
      if (path.startsWith("/team/api/")) {
        const publicRoute = (request.method === "GET" && path === "/team/api/status")
          || (request.method === "POST" && ["/team/api/setup", "/team/api/register", "/team/api/sign-in", "/team/api/invitations/preview"].includes(path));
        if (!publicRoute) {
          const session = await options.auth.requireSession(headers);
          if (request.headers["x-minu-team-account"] !== session.principal.accountId || request.headers["x-minu-team-service"] !== session.principal.serviceId) {
            throw new TeamAccessError("unauthorized", 401, "Account changed. Refresh before continuing.");
          }
        }
        if (request.method === "GET") {
          if (path === "/team/api/status") { wrapped(await options.auth.status(headers)); return; }
          if (path === "/team/api/workspaces") { send(response, await options.membership.workspaces(headers)); return; }
          const match = /^\/team\/api\/workspaces\/([^/]+)\/(members|invitations)$/.exec(path);
          if (match) { const id = decodeURIComponent(match[1]!); send(response, match[2] === "members" ? await options.membership.members(headers, id) : await options.membership.list(headers, id)); return; }
          throw new TeamAccessError("not-found", 404, "Unknown access route.");
        }
        if (request.method !== "POST") throw new TeamAccessError("invalid-input", 405, "Method not allowed.");
        if (request.headers.origin !== options.origin || request.headers["sec-fetch-site"] === "cross-site") throw new TeamAccessError("forbidden", 403, "Forbidden origin.");
        if (["/team/api/sign-in", "/team/api/register", "/team/api/setup", "/team/api/invitations/preview"].includes(path)) {
          if (Date.now() >= resetAt) { attempts = 0; resetAt = Date.now() + 60_000; }
          if (++attempts > 20) { response.setHeader("retry-after", String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)))); throw new TeamAccessError("rate-limited", 429, "Too many attempts. Try again shortly."); }
        }
        const body = await jsonBody(request);
        if (path === "/team/api/setup") { fields(body, ["proof", "accountName", "password", "displayName", "workspaceName"]); wrapped(await options.auth.setup(body as unknown as TeamSetupInput)); return; }
        if (path === "/team/api/register") { fields(body, ["token", "accountName", "password", "displayName"]); wrapped(await options.auth.register(body as unknown as TeamRegisterInput)); return; }
        if (path === "/team/api/sign-in") { fields(body, ["accountName", "password"]); wrapped(await options.auth.signIn(body as unknown as TeamCredentials)); return; }
        if (path === "/team/api/sign-out") { fields(body, []); wrapped(await options.auth.signOut(headers)); return; }
        if (path === "/team/api/invitations/preview") { fields(body, ["token"]); send(response, await options.membership.preview(body.token as string)); return; }
        if (path === "/team/api/invitations/resume-preview") { fields(body, ["token"]); send(response, await options.membership.resumePreview(headers, body.token as string)); return; }
        if (path === "/team/api/invitations/accept") { fields(body, ["token"]); send(response, await options.membership.accept(headers, body.token as string)); return; }
        const create = /^\/team\/api\/workspaces\/([^/]+)\/invitations$/.exec(path);
        if (create) { fields(body, ["requestId", "role", "expiresInHours"]); send(response, await options.membership.create(headers, decodeURIComponent(create[1]!), body as unknown as TeamInvitationCreateInput)); return; }
        const revoke = /^\/team\/api\/workspaces\/([^/]+)\/invitations\/([^/]+)\/revoke$/.exec(path);
        if (revoke) { fields(body, []); send(response, await options.membership.revoke(headers, decodeURIComponent(revoke[1]!), decodeURIComponent(revoke[2]!))); return; }
        const remove = /^\/team\/api\/workspaces\/([^/]+)\/members\/([^/]+)\/remove$/.exec(path);
        if (remove) { fields(body, []); send(response, await options.membership.remove(headers, decodeURIComponent(remove[1]!), decodeURIComponent(remove[2]!))); return; }
        throw new TeamAccessError("not-found", 404, "Unknown access route.");
      }
      if (request.method !== "GET" && request.method !== "HEAD") throw new TeamAccessError("not-found", 404, "Unknown access route.");
      let file: string, type: string;
      if (["/team", "/team/", "/team/setup", "/team/setup/", "/team/invite", "/team/invite/", "/team/sign-in", "/team/sign-in/"].includes(path)) { file = resolve(directory, "team.html"); type = "text/html; charset=utf-8"; }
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
  });
  server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => { server.off("error", reject); resolve(); }); });
  const address = server.address() as AddressInfo;
  return { endpoint: `http://${address.family === "IPv6" ? "[::1]" : "127.0.0.1"}:${address.port}`, async close() { server.closeIdleConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}
