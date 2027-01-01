import { TERMINAL_TOOL } from "./native-terminal-tools.ts";
import { NATIVE_COLLABORATION_OPERATIONS } from "./native-collaboration-tools.ts";
import type { AgentContextInput } from "@minu/channels-core";
import { nativeConversationArguments, nativeConversationIdSchema as conversationId } from "./native-conversation-ids.ts";

export interface NativeHostToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  timeoutMs?: number;
  replayPolicy?: "revalidate";
}

const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,200}$" };
const query = { type: "string", minLength: 1, maxLength: 256 };
const cursor = { type: "string", minLength: 1, maxLength: 2048 };
const limit = { type: "integer", minimum: 1, maximum: 20 };
const sequence = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 };
const operations = {
  channels_list_conversations: "conversations",
  channels_search_messages: "search",
  channels_read_messages: "messages",
  channels_list_threads: "threads",
  channels_inspect_conversation: "inspect",
} as const;
export type NativeConversationToolName = keyof typeof operations;
const tool = (name: NativeConversationToolName, description: string, properties: Record<string, unknown>, required: string[] = []): NativeHostToolDefinition => ({
  name, description, timeoutMs: 10_000, replayPolicy: "revalidate",
  inputSchema: { type: "object", additionalProperties: false, properties, required },
});
export const NATIVE_CONVERSATION_TOOLS: readonly NativeHostToolDefinition[] = [
  tool("channels_list_conversations", "Discover Conversations you can read in this Workspace, optionally by name. Use sort=recent and optional since (ISO time) to review recent activity including thread replies. Returns IDs, names, lastActivityAt, links and a bounded page. Follow nextCursor using cursor; an empty page does not grant wider access. No messages or worker starts.", { query, cursor, limit, sort: { type: "string", enum: ["recent"] }, since: { type: "string", format: "date-time" } }),
  tool("channels_search_messages", "Search persisted messages across Conversations and threads you can read in this Workspace. Literal Unicode-folded terms must all match. Optional conversationId scopes a top-level Conversation, including its threads; participantId filters the author. since is inclusive, until exclusive ISO time. Follow nextCursor using cursor. Results include excerpts and links; use channels_read_messages for full text. No posting or read acknowledgments.", { query, conversationId, participantId: id, since: { type: "string", format: "date-time" }, until: { type: "string", format: "date-time" }, cursor, limit }, ["query"]),
  tool("channels_read_messages", "Read a bounded chronological page of full public messages in a permitted Conversation or thread. Default is recent history. Use either beforeSequence for older history or afterSequence for newer history, never both; follow continuation while moreHistory is true. No attachment bytes, private steering, read acknowledgments or delivery-cursor changes. Oversized messages fail explicitly rather than being skipped.", { conversationId, beforeSequence: sequence, afterSequence: sequence, limit }, ["conversationId"]),
  tool("channels_list_threads", "Discover a bounded page of threads and safe public task state under a permitted top-level Conversation. Follow nextCursor using cursor. Does not expose captured background, read messages, create threads or start workers.", { conversationId, cursor, limit }, ["conversationId"]),
  tool("channels_inspect_conversation", "Inspect public Conversation metadata and participants under your current permissions. Agent availability is uncertain unless freshly verified; metadata is not execution evidence. No private configuration, Runtime session IDs, transcripts or worker starts.", { conversationId }, ["conversationId"]),
];

export interface NativeHostCall {
  toolName: string;
  operationId: string;
  toolCallId: string;
  arguments: Record<string, unknown>;
}

/** Validate authority envelope separately from model-selected operation arguments. */
export function nativeHostCall(value: unknown): NativeHostCall {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid native tool call");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["toolName", "toolCallId", "operationId", "arguments"].includes(key))
    || typeof input.toolName !== "string" || (input.toolName !== "channels_delegate_task" && input.toolName !== TERMINAL_TOOL.name && !Object.hasOwn(operations, input.toolName) && !Object.hasOwn(NATIVE_COLLABORATION_OPERATIONS, input.toolName))
    || typeof input.operationId !== "string" || !input.operationId || input.operationId.length > 700
    || typeof input.toolCallId !== "string" || !input.toolCallId || input.toolCallId.length > 200
    || !input.arguments || typeof input.arguments !== "object" || Array.isArray(input.arguments)) throw new Error("Invalid native tool call");
  return input as unknown as NativeHostCall;
}

export function nativeConversationInput(call: NativeHostCall): AgentContextInput {
  const definition = NATIVE_CONVERSATION_TOOLS.find(tool => tool.name === call.toolName);
  if (!definition) throw new Error("Unknown native read tool");
  const properties = definition.inputSchema.properties as Record<string, unknown>;
  if (Object.keys(call.arguments).some(key => !Object.hasOwn(properties, key))) throw new Error("Invalid native read arguments");
  // Core validates the complete strict input and bounds at the authorization boundary.
  return { ...nativeConversationArguments(call.arguments), operation: operations[call.toolName as NativeConversationToolName] } as AgentContextInput;
}
