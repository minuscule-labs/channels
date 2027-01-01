import { routineInputs, routinePaths, routineResponseBytes, routineResults } from "./routine-contract.ts";
import { AGENT_THREAD_CREATE_PATH, AGENT_THREAD_BOUNDS, agentThreadInputSchema, agentThreadResultSchema } from "./agent-threads.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { performance } from "node:perf_hooks";
import { request as httpRequest, type IncomingMessage, type ClientRequest } from "node:http";
import { z } from "zod";
import { AGENT_MESSAGES_PATH, AGENT_MESSAGE_SEARCH_PATH, AGENT_MESSAGES_BOUNDS, agentMessagesInputSchema, agentSearchInputSchema, agentMessagesResultSchema } from "./agent-messages.ts";
import { AGENT_INSPECTION_PATH } from "./agent-inspection-http.ts";
import { AGENT_INSPECTION_BOUNDS } from "./agent-inspection-status.ts";

export const AGENT_MCP_TOOL = "conversation_inspect";
export const AGENT_MCP_MESSAGES_TOOL = "conversation_messages";
export const AGENT_MCP_SEARCH_TOOL = "conversation_search";
export const AGENT_MCP_CREATE_THREAD_TOOL = "conversation_thread_create";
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
      state: z.enum(["unbound", "starting", "idle", "sleeping", "waking", "running", "disconnected", "offline", "stopped", "disabled", "uncertain"]),
      lastVerifiedAt: z.iso.datetime().optional(),
    }).optional(),
  })).max(AGENT_INSPECTION_BOUNDS.participants),
}).refine(value => new Set(value.participants.map(item => item.identityId)).size === value.participants.length);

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
    throw new Error("Set CHANNELS_API_KEY privately to an active MinuCrew API key.");
  }
  return { apiOrigin: url.origin, apiKey };
}

function failure(error: OperationErrorCode): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }) }], structuredContent: { error } };
}

type Unavailable = "inspection_unavailable" | "messages_unavailable" | "thread_create_unavailable" | "routines_unavailable";
type OperationErrorCode = "unauthenticated" | "invalid_request" | "target_unavailable" | "routine_conflict" | Unavailable;
class AgentOperationFailure extends Error {
  constructor(readonly code: OperationErrorCode) { super(code); }
}

/** Own the request/response until settlement; abort destroys actual I/O, including a partial body. */
function requestOperation(config: AgentMcpConfiguration, input: Record<string, unknown>, path: string, signal: AbortSignal, limit: number, unavailableCode: Unavailable): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let settled = false;
    const finish = (error?: AgentOperationFailure, body?: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (error) { response?.destroy(); request?.destroy(); reject(error); }
      else resolve(body);
    };
    const abort = () => finish(new AgentOperationFailure(unavailableCode));
    if (signal.aborted) { abort(); return; }
    request = httpRequest(config.apiOrigin + path, {
      method: "POST", agent: false,
      headers: { "x-channels-client": "mcp", authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    }, incoming => {
      response = incoming;
      if (settled) { incoming.destroy(); return; }
      incoming.once("error", abort);
      incoming.once("aborted", abort);
      incoming.once("close", () => { if (!incoming.complete) abort(); });
      if (incoming.statusCode !== 200) {
        finish(new AgentOperationFailure(incoming.statusCode === 401 ? "unauthenticated"
          : incoming.statusCode === 404 ? "target_unavailable" : incoming.statusCode === 400 ? "invalid_request"
          : incoming.statusCode === 409 && unavailableCode === "routines_unavailable" ? "routine_conflict" : unavailableCode));
        return;
      }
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

/** Local tools calling the generic API. The HTTP service owns all current authority checks. */
export function createAgentMcpServer(configuration: AgentMcpConfiguration): McpServer {
  // Validate even programmatically supplied configuration; no alternative arbitrary-URL port.
  const config = agentMcpConfiguration({ CHANNELS_API_URL: configuration.apiOrigin, CHANNELS_API_KEY: configuration.apiKey });
  const lifetime = new AbortController();
  let active = 0;
  const server = new McpServer({ name: "minu-channels", version: "1.3.0" }, {
    instructions: "Read status or message context only in explicitly permitted Conversations/threads. Message access needs conversation.read. Search pages scan bounded history: follow continuation even if a matching page is empty. Thread creation requires conversation.thread.create and the key owner’s active participation. It creates/reopens one existing message thread without starting workers. New threads are attributed to the key’s external-agent identity; the human key owner authorizes access. A failed write may have committed: retry the same parent/root. Routines can send prompts as the human owner or check progress in the background. Only write on explicit request. Never automatically retry routine writes.",
    maxToolInputElements: 24,
  });
  server.server.onclose = () => lifetime.abort();
  const run = async (input: Record<string, unknown> & { conversationId: string }, requestSignal: AbortSignal,
    path: string, schema: z.ZodType, limit: number, unavailableCode: Unavailable): Promise<CallToolResult> => {
    if (active >= AGENT_INSPECTION_BOUNDS.activeInspections || lifetime.signal.aborted || requestSignal.aborted) {
      return failure(unavailableCode);
    }
    active++;
    const cutoff = performance.now() + AGENT_MCP_TIMEOUT_MS;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    const timer = setTimeout(abort, AGENT_MCP_TIMEOUT_MS);
    requestSignal.addEventListener("abort", abort, { once: true });
    lifetime.signal.addEventListener("abort", abort, { once: true });
    const signal = cancellation.signal;
    try {
      const snapshot = schema.parse(await requestOperation(config, input, path, signal, limit, unavailableCode)) as Record<string, unknown>;
      if (signal.aborted || performance.now() >= cutoff || snapshot.conversationId !== input.conversationId) {
        return failure(unavailableCode);
      }
      return { content: [{ type: "text", text: JSON.stringify(snapshot) }], structuredContent: { ...snapshot } };
    } catch (error) { return failure(error instanceof AgentOperationFailure ? error.code : unavailableCode); }
    finally {
      clearTimeout(timer);
      requestSignal.removeEventListener("abort", abort);
      lifetime.signal.removeEventListener("abort", abort);
      active--;
    }
  };
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  server.registerTool(AGENT_MCP_TOOL, {
    title: "Inspect MinuCrew Conversation status", description: "Inspect public participant and agent status for a permitted Conversation/thread ID. Requires conversation.inspect; does not return messages or start agents.",
    inputSchema, annotations,
  }, (input, extra) => run(input, extra.signal, AGENT_INSPECTION_PATH, snapshotSchema, AGENT_INSPECTION_BOUNDS.responseBytes, "inspection_unavailable"));
  server.registerTool(AGENT_MCP_MESSAGES_TOOL, {
    title: "Read MinuCrew Conversation messages", description: "Read a bounded page of full message text in a known permitted Conversation/thread. Requires conversation.read. Defaults to recent history; use either beforeSequence (older) or afterSequence (newer). Follow continuation. No attachment bytes, posting or read acknowledgments.",
    inputSchema: agentMessagesInputSchema, annotations,
  }, (input, extra) => run(input, extra.signal, AGENT_MESSAGES_PATH, agentMessagesResultSchema, AGENT_MESSAGES_BOUNDS.responseBytes, "messages_unavailable"));
  server.registerTool(AGENT_MCP_SEARCH_TOOL, {
    title: "Search MinuCrew Conversation messages", description: "Search one permitted Conversation/thread using Unicode-lowercase literal substring matching. Requires conversation.read. Scans at most 50 history messages per call. Follow continuation, including after an empty matching page; moreHistory means history remains to scan, not that more matches are guaranteed. Use only one sequence cursor.",
    inputSchema: agentSearchInputSchema, annotations,
  }, (input, extra) => run(input, extra.signal, AGENT_MESSAGE_SEARCH_PATH, agentMessagesResultSchema, AGENT_MESSAGES_BOUNDS.responseBytes, "messages_unavailable"));
  server.registerTool(AGENT_MCP_CREATE_THREAD_TOOL, {
    title: "Create a MinuCrew message thread", description: "Create or reopen the existing message thread for one message in a permitted top-level Conversation. Requires conversation.thread.create and the key owner’s current owner/admin role and active parent participation. Returns only the thread ID, captures normal public parent background, and starts no agents. A failure/disconnect may follow a committed write: retry the exact same conversationId/rootMessageId; one parent/root always identifies the same thread. Read access needs its own permission and scope.",
    inputSchema: agentThreadInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, (input, extra) => run(input, extra.signal, AGENT_THREAD_CREATE_PATH, agentThreadResultSchema, AGENT_THREAD_BOUNDS.responseBytes, "thread_create_unavailable"));
  server.registerTool("routine_list", {
    description: "List the key owner’s routines in a granted top-level Conversation. Requires routine.read. Pass returned after for the next page.",
    inputSchema: routineInputs.list, annotations,
  }, (input, extra) => run(input, extra.signal, routinePaths.list, routineResults.list, routineResponseBytes, "routines_unavailable"));
  server.registerTool("routine_runs", {
    description: "Latest 50 runs in a granted Conversation, optionally for one routine. Requires routine.read. Sent means the prompt was accepted. Check running entries again later. A quiet check had no update. Confirm the actual goal before stopping a monitor.",
    inputSchema: routineInputs.runs, annotations,
  }, (input, extra) => run(input, extra.signal, routinePaths.runs, routineResults.runs, routineResponseBytes, "routines_unavailable"));
  server.registerTool("routine_create", {
    description: "Create a prompt routine for one participating agent with routine.create. Use mode background to run in the participating agent’s usual session with its normal tools and keep instructions out of chat. The agent can stop the schedule by reporting verified completion. Message (default) posts the prompt as the owner. Save the returned routineId and revision. Use a fresh UUID requestId; never change it after uncertainty. Elapsed FREQ=MINUTELY;INTERVAL=N uses UTC. FREQ=DAILY, FREQ=WEEKLY;BYDAY=MO,WE or FREQ=MONTHLY use IANA tzid and a matching minute start. Optional endsAtMs is exclusive.",
    inputSchema: routineInputs.create,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, (input, extra) => run(input, extra.signal, routinePaths.create, routineResults.create, routineResponseBytes, "routines_unavailable"));
  server.registerTool("routine_change", {
    description: "Requires routine.manage and current expectedRevision. Use turn_off when an authorized monitoring goal is met to keep history. Use delete only to remove the routine and history. Also supports turn_on, edit (omit mode or endsAtMs to preserve, null clears endsAtMs), and run_now even while off. Message mode posts as the owner. Use a fresh run_now requestId UUID; after uncertainty inspect history, never retry with a new ID.",
    inputSchema: routineInputs.change,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, (input, extra) => run(input, extra.signal, routinePaths.change, routineResults.change, routineResponseBytes, "routines_unavailable"));
  return server;
}

// Keep the original internal entry point compatible with existing callers.
export const createAgentInspectionMcpServer = createAgentMcpServer;

export const AGENT_MCP_HELP = `Usage: minu-channels mcp

Serve conversation_inspect, conversation_messages, conversation_search, conversation_thread_create, routine_list, routine_runs, routine_create and routine_change over stdio. Start MinuCrew separately.
CHANNELS_API_KEY  Required. Supply an API key privately through the client environment.
CHANNELS_API_URL  Numeric-loopback control origin (default: http://127.0.0.1:47411).

Status requires conversation.inspect; message reads/search require conversation.read.
Thread creation requires conversation.thread.create and active owner participation. Failed writes may have committed; retry the same parent/root.
Routine tools require routine.read, routine.create or routine.manage. Writes can send prompts as the human owner. No hosted listener.
`;

export async function runAgentInspectionMcp(args: string[]): Promise<void> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(AGENT_MCP_HELP);
    return;
  }
  if (args.length) throw new Error("Use minu-channels mcp with private environment configuration; see mcp --help.");
  const server = createAgentMcpServer(agentMcpConfiguration());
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
    process.stderr.write("MinuCrew MCP transport error.\n");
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
    throw new Error("MinuCrew MCP could not start.");
  }
}
