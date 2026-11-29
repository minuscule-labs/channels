import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { performance } from "node:perf_hooks";
import { request as httpRequest, type IncomingMessage, type ClientRequest } from "node:http";
import { z } from "zod";
import { AGENT_INSPECTION_PATH } from "./agent-inspection-http.ts";
import { AGENT_INSPECTION_BOUNDS, type AgentConversationInspection } from "./agent-inspection-status.ts";

export const AGENT_MCP_TOOL = "conversation_inspect";
export const AGENT_MCP_TIMEOUT_MS = 6_500;
const publicId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const inputSchema = z.strictObject({ conversationId: publicId });
// Validate the existing wire contract, without reinterpreting Runtime state or authorizing locally.
const snapshotSchema = z.strictObject({
  version: z.literal(1), conversationId: publicId, sampledAt: z.iso.datetime(),
  participants: z.array(z.strictObject({
    identityId: z.string().min(1).max(200), handle: z.string().min(1).max(200),
    displayName: z.string().max(200).optional(), type: z.enum(["human", "agent", "service"]),
    membershipStatus: z.enum(["active", "disabled"]),
    runtime: z.strictObject({
      state: z.enum(["unbound", "starting", "idle", "running", "disconnected", "offline", "stopped", "disabled", "uncertain"]),
      lastVerifiedAt: z.iso.datetime().optional(),
    }).optional(),
  })).max(AGENT_INSPECTION_BOUNDS.participants),
});

export interface AgentMcpConfiguration { apiOrigin: string; apiKey: string }

/** Owner-supplied process configuration only. Never read keys/cookies from product databases. */
export function agentMcpConfiguration(env: NodeJS.ProcessEnv = process.env): AgentMcpConfiguration {
  const source = env.CHANNELS_API_URL ?? "http://127.0.0.1:47411";
  let url: URL;
  try { url = new URL(source); } catch { throw new Error("CHANNELS_API_URL must be a numeric-loopback HTTP origin."); }
  if (source !== source.trim() || url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("CHANNELS_API_URL must be a numeric-loopback HTTP origin.");
  }
  const apiKey = env.CHANNELS_API_KEY;
  if (!apiKey || !/^chak_[a-f0-9]{32}_[A-Za-z0-9_-]{43}$/.test(apiKey)) {
    throw new Error("Set CHANNELS_API_KEY privately to an active Channels inspection key.");
  }
  return { apiOrigin: url.origin, apiKey };
}

function failure(error: "unauthenticated" | "invalid_request" | "target_unavailable" | "inspection_unavailable"): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }) }], structuredContent: { error } };
}

type InspectionErrorCode = "unauthenticated" | "invalid_request" | "target_unavailable" | "inspection_unavailable";
class InspectionFailure extends Error {
  constructor(readonly code: InspectionErrorCode) { super(code); }
}

/** Own the request/response until settlement; abort destroys actual I/O, including a partial body. */
function requestInspection(config: AgentMcpConfiguration, input: { conversationId: string }, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let settled = false;
    const finish = (error?: InspectionFailure, body?: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (error) { response?.destroy(); request?.destroy(); reject(error); }
      else resolve(body);
    };
    const abort = () => finish(new InspectionFailure("inspection_unavailable"));
    if (signal.aborted) { abort(); return; }
    request = httpRequest(config.apiOrigin + AGENT_INSPECTION_PATH, {
      method: "POST", agent: false,
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    }, incoming => {
      response = incoming;
      if (settled) { incoming.destroy(); return; }
      incoming.once("error", abort);
      incoming.once("aborted", abort);
      incoming.once("close", () => { if (!incoming.complete) abort(); });
      if (incoming.statusCode !== 200) {
        finish(new InspectionFailure(incoming.statusCode === 401 ? "unauthenticated"
          : incoming.statusCode === 404 ? "target_unavailable" : incoming.statusCode === 400 ? "invalid_request" : "inspection_unavailable"));
        return;
      }
      const limit = AGENT_INSPECTION_BOUNDS.responseBytes;
      if (incoming.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json"
        || Number(incoming.headers["content-length"]) > limit) { abort(); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      incoming.on("data", (chunk: Buffer) => {
        if (settled) return;
        size += chunk.length;
        if (size > limit) abort();
        else chunks.push(chunk);
      });
      incoming.once("end", () => {
        if (settled) return;
        try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown); }
        catch { abort(); }
      });
    });
    request.once("error", abort);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    request.end(JSON.stringify(input));
  });
}

/** One stdio tool calling the shipped generic API. The HTTP service owns all current authority checks. */
export function createAgentInspectionMcpServer(configuration: AgentMcpConfiguration): McpServer {
  // Validate even programmatically supplied configuration; no alternative arbitrary-URL port.
  const config = agentMcpConfiguration({ CHANNELS_API_URL: configuration.apiOrigin, CHANNELS_API_KEY: configuration.apiKey });
  const lifetime = new AbortController();
  let active = 0;
  const server = new McpServer({ name: "minu-channels", version: "1.0.0" }, {
    instructions: "Inspect status for an explicitly permitted Channels Conversation or thread ID. No history, message search, writes or agent lifecycle actions are available.",
    maxToolInputElements: 8,
  });
  server.server.onclose = () => lifetime.abort();
  server.registerTool(AGENT_MCP_TOOL, {
    title: "Inspect Channels Conversation status",
    description: "Inspect participant and agent status for a known permitted Conversation or thread ID. Uses the configured Channels key; never accepts credentials or URLs as tool arguments. Does not return message content or start agents.",
    inputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input, extra): Promise<CallToolResult> => {
    if (active >= AGENT_INSPECTION_BOUNDS.activeInspections || lifetime.signal.aborted || extra.signal.aborted) {
      return failure("inspection_unavailable");
    }
    active++;
    const cutoff = performance.now() + AGENT_MCP_TIMEOUT_MS;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    const timer = setTimeout(abort, AGENT_MCP_TIMEOUT_MS);
    extra.signal.addEventListener("abort", abort, { once: true });
    lifetime.signal.addEventListener("abort", abort, { once: true });
    const signal = cancellation.signal;
    try {
      const snapshot: AgentConversationInspection = snapshotSchema.parse(await requestInspection(config, input, signal));
      if (signal.aborted || performance.now() >= cutoff || snapshot.conversationId !== input.conversationId
        || new Set(snapshot.participants.map(item => item.identityId)).size !== snapshot.participants.length) {
        return failure("inspection_unavailable");
      }
      return { content: [{ type: "text", text: JSON.stringify(snapshot) }], structuredContent: { ...snapshot } };
    } catch (error) { return failure(error instanceof InspectionFailure ? error.code : "inspection_unavailable"); }
    finally {
      clearTimeout(timer);
      extra.signal.removeEventListener("abort", abort);
      lifetime.signal.removeEventListener("abort", abort);
      active--;
    }
  });
  return server;
}

export const AGENT_MCP_HELP = `Usage: minu-channels mcp

Serve the conversation_inspect MCP tool over stdio. Start Channels separately.
CHANNELS_API_KEY  Required. Supply an inspection key privately through the client environment.
CHANNELS_API_URL  Numeric-loopback control origin (default: http://127.0.0.1:47411).

Only the existing status API is available. No hosted listener, message access or writes.
`;

export async function runAgentInspectionMcp(args: string[]): Promise<void> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(AGENT_MCP_HELP);
    return;
  }
  if (args.length) throw new Error("Use minu-channels mcp with private environment configuration; see mcp --help.");
  const server = createAgentInspectionMcpServer(agentMcpConfiguration());
  const onclose = server.server.onclose;
  const cleanup = () => {
    process.stdin.removeListener("end", stop);
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  };
  const stop = () => { void server.close().catch(() => { process.exitCode = 1; cleanup(); }); };
  server.server.onclose = () => { onclose?.(); cleanup(); };
  server.server.onerror = () => {
    process.exitCode = 1;
    process.stderr.write("Channels MCP transport error.\n");
    stop();
  };
  process.stdin.once("end", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 64 * 1024 }));
  } catch {
    await server.close().catch(() => undefined);
    cleanup();
    throw new Error("Channels MCP could not start.");
  }
}
