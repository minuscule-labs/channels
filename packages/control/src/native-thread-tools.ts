import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { taskTitle } from "@minu/channels-core";
import { TERMINAL_TOOL } from "./native-terminal-tools.ts";
import { NATIVE_COLLABORATION_OPERATIONS } from "./native-collaboration-tools.ts";
import { nativeHostCall, type NativeHostCall } from "./native-conversation-tools.ts";

/** Saved with the activation; reconnecting cannot change Runtime declarations. */
// Baseline immutable catalogue. Local main sessions with terminal access use TERMINAL_TOOL_VERSION.
export const NATIVE_TASK_TOOL_VERSION = 4;
export const NATIVE_TASK_TOOL = { name: "channels_delegate_task",
  // Control owns the workspace deadline; Runtime still fences cancellation and turn ownership.
  timeoutMs: 0,
  description: "Run the request from a starting message in this conversation in a separate thread session of this agent, wait for its result, then continue this main session. By default use the current incoming message; rootMessageId can select another existing message in this same conversation. Put instructions, constraints and artifact references in that message; do not copy them into tool fields. The child receives the same saved public parent snapshot as an ordinary thread, without private session memory or sibling history. Its result is a normal message; completed means execution finished, not that checks passed. Requires human Workspace approval to manage Channels (or the legacy Allowed delegation policy); at most five open agent-created children until a human closes them. Retry the exact same requestId, starting message and optional title after uncertainty; do not invent a new key to repeat effects.",
  inputSchema: { type: "object", additionalProperties: false,
    properties: { requestId: { type: "string", minLength: 16, maxLength: 128 }, title: { type: "string", maxLength: 160 },
      rootMessageId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,200}$" } },
    required: ["requestId"] },
};
/** Keep native adapter limits explicit without changing the Workspace's execution policy. */
export function nativeTaskToolOptions(runtime: { readonly hostToolCapabilities?: { unboundedWait: boolean; maxCallMs?: number } }): { hostTools?: Array<typeof NATIVE_TASK_TOOL> } {
  const capability = runtime.hostToolCapabilities;
  if (capability?.unboundedWait !== false) return { hostTools: [NATIVE_TASK_TOOL] };
  const limit = capability.maxCallMs;
  if (!Number.isSafeInteger(limit) || !limit || limit < 1 || limit > 2_147_483_647) return {};
  return { hostTools: [{ ...NATIVE_TASK_TOOL, description: NATIVE_TASK_TOOL.description
    + ` This harness also has a native maximum of ${limit} ms (about ${(limit / 86_400_000).toFixed(1)} days) per tool call. Workspace Indefinite removes the Channels deadline; it does not remove this native limit.` }] };
}
export interface NativeTaskCall { operationId: string; toolCallId: string; requestId: string; title?: string; rootMessageId?: string }
export function nativeTaskCall(value: unknown): NativeTaskCall {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["toolName", "toolCallId", "operationId", "arguments"].includes(key))
    || input.toolName !== NATIVE_TASK_TOOL.name || typeof input.operationId !== "string" || input.operationId.length > 700
    || typeof input.toolCallId !== "string" || !input.toolCallId || input.toolCallId.length > 200
    || !input.arguments || typeof input.arguments !== "object" || Array.isArray(input.arguments)) throw new Error();
  const args = input.arguments as Record<string, unknown>;
  if (Object.keys(args).some(key => !["requestId", "title", "rootMessageId"].includes(key))) throw new Error();
  const { requestId } = args;
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) throw new Error();
  if (args.rootMessageId !== undefined && (typeof args.rootMessageId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(args.rootMessageId))) throw new Error();
  return { operationId: input.operationId, toolCallId: input.toolCallId, requestId, ...(args.rootMessageId === undefined ? {} : { rootMessageId: args.rootMessageId as string }), ...(args.title === undefined ? {} : { title: taskTitle(args.title) }) };
}
async function body(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new Error();
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of request) { const next = Buffer.from(chunk); bytes += next.length; if (bytes > 65536) throw new Error(); chunks.push(next); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
/** One process-private loopback server; a separate volatile capability for each binding generation. */
export async function createNativeThreadTools() {
  const handlers = new Map<string, { token: string; requiresNewSession: boolean; run(call: NativeHostCall, signal: AbortSignal): Promise<unknown>; calls: Set<AbortController> }>();
  // A waiting parent must not consume its child's bounded read capacity.
  const taskCalls = new Set<AbortController>(), readCalls = new Set<AbortController>(), writeCalls = new Set<AbortController>();
  // A human approval can outlast other writes. Reserve separate capacity while waiting.
  const approvalCalls = new Set<AbortController>();
  const calls = new Set<AbortController>(); let authority = "", closed = false;
  const server = createServer((request, response) => { void (async () => {
    const send = (status: number, value: unknown) => { if (!response.destroyed && !response.writableEnded) {
      response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify(value)); } };
    const secret = request.headers.authorization?.startsWith("Bearer ") ? request.headers.authorization.slice(7) : "";
    const entry = [...handlers.values()].find(value => Buffer.byteLength(secret) === Buffer.byteLength(value.token)
      && timingSafeEqual(Buffer.from(secret), Buffer.from(value.token)));
    if (closed || request.method !== "POST" || request.url !== "/invoke" || request.headers.host !== authority
      || request.headers.origin !== undefined || request.rawHeaders.filter((value,index) => index % 2 === 0 && value.toLowerCase() === "authorization").length !== 1 || !entry) { send(401, { error: "native_task_unavailable" }); return; }
    if (entry.requiresNewSession) {
      send(200, { error: "native_task_session_refresh_required", message: "This session has older native tools. Ask a human to choose New session with context to adopt Conversation discovery, search, reads and current delegation. No session was replaced or task restarted." });
      return;
    }
    if (entry.calls.size >= 1 || calls.size >= 12) { send(503, { error: "native_task_unavailable" }); return; }
    const controller = new AbortController(); calls.add(controller); entry.calls.add(controller);
    const abort = () => controller.abort(); response.once("close", abort);
    controller.signal.addEventListener("abort", () => { if (!request.complete) request.destroy(); }, { once: true });
    const timer = setTimeout(abort, 5_000);
    let taskCall = false, writeCall = false, terminalCall = false;
    let operationTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const call = nativeHostCall(await body(request)); controller.signal.throwIfAborted();
      taskCall = call.toolName === NATIVE_TASK_TOOL.name;
      if (taskCall) nativeTaskCall(call);
      terminalCall = call.toolName === TERMINAL_TOOL.name;
      writeCall = Object.hasOwn(NATIVE_COLLABORATION_OPERATIONS, call.toolName) || (terminalCall && call.arguments.action !== "read");
      const awaitingApproval = terminalCall && call.arguments.action === "open";
      const pool = awaitingApproval ? approvalCalls : taskCall ? taskCalls : writeCall ? writeCalls : readCalls;
      if (pool.size >= 4) throw new Error("Native tool capacity reached");
      pool.add(controller);
      // Parsing is bounded; the admitted task uses the Workspace execution deadline.
      clearTimeout(timer);
      if (!taskCall) operationTimer = setTimeout(abort, awaitingApproval ? 98_000 : 10_000);
      const value = await entry.run(call, controller.signal); controller.signal.throwIfAborted();
      if (Buffer.byteLength(JSON.stringify(value)) > 65536) throw new Error(); send(200, value);
    } catch { send(503, terminalCall
      ? { error: "terminal_unavailable", message: "Check access, the active turn and terminal state. Input may have been dispatched. Never repeat uncertain input." }
      : taskCall
      ? { error: "native_task_unavailable", message: "Task may have been created or completed. Inspect its thread; retry only the original requestId and optional title." }
      : writeCall ? { error: "native_write_unavailable", message: "A write may have committed. Retry only the exact original request and payload after checking access and session availability." }
      : { error: "native_context_unavailable", message: "Conversation context could not be released under the current permissions and turn. Check access, input bounds and session availability." }); }
    finally { clearTimeout(timer); clearTimeout(operationTimer); response.off("close", abort); calls.delete(controller); approvalCalls.delete(controller); taskCalls.delete(controller); readCalls.delete(controller); writeCalls.delete(controller); entry.calls.delete(controller); }
  })().catch(() => response.destroy()); });
  await new Promise<void>((resolve,reject) => { server.once("error",reject); server.listen(0,"127.0.0.1",resolve); });
  authority = `127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    register(key: string, run: (call: NativeHostCall, signal: AbortSignal) => Promise<unknown>, requiresNewSession = false) {
      if (closed) throw new Error("Native tools unavailable");
      const existing = handlers.get(key); if (existing) return { origin: `http://${authority}`, token: existing.token };
      if (handlers.size >= 256) throw new Error("Native tool capacity reached");
      const token = randomBytes(32).toString("base64url"); handlers.set(key,{ token,run,requiresNewSession,calls:new Set() });
      return { origin: `http://${authority}`, token };
    },
    revoke(key: string) {
      const entry = handlers.get(key); handlers.delete(key);
      for (const call of entry?.calls ?? []) call.abort();
    },
    async close() { closed = true; handlers.clear(); for (const call of calls) call.abort(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); },
  };
}
