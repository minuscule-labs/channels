import type { IncomingMessage, ServerResponse } from "node:http";
import {
  ConversationConflictError, ConversationGoneError, ConversationNotFoundError,
  ConversationPayloadTooLargeError, ConversationValidationError,
} from "@minu/channels-core";
import { AccountAccessError } from "./account-principal.ts";
import { TeamAccessError } from "./team-auth.ts";

export function securityHeaders(response: ServerResponse): void {
  response.setHeader("cache-control", "no-store");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("x-frame-options", "DENY");
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
}
export function requestTarget(request: IncomingMessage, origin: string): URL {
  if (request.headers.host !== new URL(origin).host) throw new TeamAccessError("forbidden", 403, "Forbidden host.");
  if (!request.url?.startsWith("/") || request.url.startsWith("//") || request.url.includes("\\")) throw new TeamAccessError("invalid-input", 400, "Invalid request target.");
  return new URL(request.url, origin);
}
export function mutationOrigin(request: IncomingMessage, origin: string): void {
  if (request.headers.origin !== origin || request.headers["sec-fetch-site"] === "cross-site") throw new TeamAccessError("forbidden", 403, "Forbidden origin.");
}
export function requestHeaders(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const name of ["cookie", "x-minu-team-account", "x-minu-team-service"]) {
    const value = request.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  return headers;
}
export function sendJson(response: ServerResponse, value: unknown, status = 200): void {
  if (response.destroyed) return;
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}
export function sendError(response: ServerResponse, error: unknown, outcomeUnknown = false): void {
  if (response.headersSent || response.destroyed) { response.destroy(); return; }
  let status = 503, code = "unavailable", message = "Service is temporarily unavailable.";
  if (error instanceof AccountAccessError) {
    status = error.code === "unauthenticated" ? 401 : error.code === "forbidden" ? 403 : 503;
    code = error.code === "unauthenticated" ? "unauthorized" : error.code; message = error.message;
  } else if (error instanceof TeamAccessError) { status = error.status; code = error.code; message = error.message; }
  else if (error instanceof ConversationNotFoundError) { status = 404; code = "not-found"; message = "Resource unavailable."; }
  else if (error instanceof ConversationGoneError) { status = 410; code = "not-found"; message = "Resource unavailable."; }
  else if (error instanceof ConversationConflictError) { status = 409; code = "conflict"; message = "Request conflicts with current state."; }
  else if (error instanceof ConversationPayloadTooLargeError) { status = 413; code = "invalid-input"; message = "Request too large."; }
  else if (error instanceof ConversationValidationError || error instanceof URIError) { status = 400; code = "invalid-input"; message = "Invalid request."; }
  sendJson(response, { code, error: message, ...(outcomeUnknown ? { outcome: "unknown" } : {}) }, status);
}
export async function readBytes(request: IncomingMessage, limit: number): Promise<Buffer> {
  const length = request.headers["content-length"];
  if (length !== undefined && (typeof length !== "string" || !/^\d+$/.test(length))) throw new TeamAccessError("invalid-input", 400, "Invalid Content-Length.");
  if (length !== undefined && Number(length) > limit) { request.resume(); throw new TeamAccessError("invalid-input", 413, "Request too large."); }
  let size = 0; const chunks: Buffer[] = [];
  const timer = setTimeout(() => request.destroy(), 15_000); timer.unref();
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      const bytes = Buffer.from(chunk); size += bytes.length;
      if (size > limit) { request.resume(); throw new TeamAccessError("invalid-input", 413, "Request too large."); }
      chunks.push(bytes);
    }
  } finally { clearTimeout(timer); }
  return Buffer.concat(chunks);
}
export async function readObject(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") throw new TeamAccessError("invalid-input", 415, "Use application/json.");
  let value: unknown;
  try { value = JSON.parse((await readBytes(request, 128 * 1024)).toString("utf8")); }
  catch (error) { if (error instanceof TeamAccessError) throw error; throw new TeamAccessError("invalid-input", 400, "Invalid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TeamAccessError("invalid-input", 400, "Use a JSON object.");
  return value as Record<string, unknown>;
}
export function onlyFields(input: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new TeamAccessError("invalid-input", 400, "Unexpected request field.");
}
export function queryFields(url: URL, allowed: readonly string[]): void {
  for (const key of url.searchParams.keys()) if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) throw new TeamAccessError("invalid-input", 400, "Invalid query.");
}
export function integerQuery(url: URL, key: string, fallback: number | undefined, min: number, max: number): number | undefined {
  const value = url.searchParams.get(key); if (value === null) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) throw new TeamAccessError("invalid-input", 400, "Invalid query.");
  return Number(value);
}
