import type { IncomingMessage, ServerResponse } from "node:http";
import { AgentCredentialError } from "./agent-credentials.ts";
import { AGENT_MESSAGES_BOUNDS, AGENT_MESSAGES_PATH, AGENT_MESSAGE_SEARCH_PATH, type AgentMessageReads } from "./agent-messages.ts";

function respond(response: ServerResponse, status: number, value: unknown, origin?: string) {
  if (response.destroyed || response.writableEnded) return;
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  if (origin) { response.setHeader("access-control-allow-origin", origin); response.setHeader("vary", "Origin"); }
  response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage, signal: AbortSignal): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") throw new AgentCredentialError(400, "invalid_request");
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    if (signal.aborted) throw new AgentCredentialError(503, "messages_unavailable");
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length;
    if (size > AGENT_MESSAGES_BOUNDS.inputBytes) { request.resume(); throw new AgentCredentialError(400, "invalid_request"); }
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
  catch { throw new AgentCredentialError(400, "invalid_request"); }
}

/** Same loopback Host/Origin gate and bearer authority as inspection; never a cookie/service-token fallback. */
export async function handleAgentMessagesHttp(request: IncomingMessage, response: ServerResponse,
  options: { messages?: AgentMessageReads; origin?: string }): Promise<void> {
  const disconnected = new AbortController();
  const abort = () => disconnected.abort();
  const close = () => { if (!response.writableFinished) abort(); };
  request.once("aborted", abort); response.once("close", close);
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (![AGENT_MESSAGES_PATH, AGENT_MESSAGE_SEARCH_PATH].includes(url.pathname) || url.search) throw new AgentCredentialError(400, "invalid_request");
    if (request.method !== "POST") { response.setHeader("allow", "POST"); respond(response, 405, { error: "method_not_allowed" }, options.origin); return; }
    if (!options.messages) throw new AgentCredentialError(503, "messages_unavailable");
    const fields = request.rawHeaders.filter((name, index) => index % 2 === 0 && name.toLowerCase() === "authorization");
    const match = typeof request.headers.authorization === "string" ? /^Bearer (chak_[a-f0-9]{32}_[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization) : undefined;
    if (fields.length !== 1 || !match) throw new AgentCredentialError(401, "unauthenticated");
    await options.messages.read(match[1]!, url.pathname === AGENT_MESSAGES_PATH ? "list" : "search", signal => body(request, signal),
      value => respond(response, 200, value, options.origin), { signal: disconnected.signal });
  } catch (error) {
    if (!request.complete && !response.headersSent && !response.destroyed) response.setHeader("connection", "close");
    const safe = error instanceof AgentCredentialError && ({ 400: "invalid_request", 401: "unauthenticated", 404: "target_unavailable" } as Record<number, string>)[error.status] === error.code;
    respond(response, safe ? error.status : 503, { error: safe ? error.code : "messages_unavailable" }, options.origin);
  } finally { request.removeListener("aborted", abort); response.removeListener("close", close); }
}
