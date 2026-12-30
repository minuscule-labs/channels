import { agentCollaborationInput, type AgentCollaborationInput } from "@minu/channels-core";
import type { NativeHostCall, NativeHostToolDefinition } from "./native-conversation-tools.ts";
import { nativeConversationArguments, nativeConversationIdSchema as conversationId } from "./native-conversation-ids.ts";
const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,200}$" };
const requestId = { type: "string", pattern: "^[A-Za-z0-9_-]{16,128}$" };
const body = { type: "string", minLength: 1, maxLength: 16000 };
export const NATIVE_COLLABORATION_OPERATIONS = { channels_post_message: "post", channels_create_thread: "thread", channels_report_thread: "report" } as const;
const tool = (name: keyof typeof NATIVE_COLLABORATION_OPERATIONS, description: string, properties: Record<string, unknown>, required: string[]): NativeHostToolDefinition => ({
  name, description, timeoutMs: 10000, replayPolicy: "revalidate", inputSchema: { type: "object", additionalProperties: false, properties, required },
});
export const NATIVE_COLLABORATION_TOOLS = [
  tool("channels_post_message", "Post a public message as yourself in this Workspace. Requires human approval to manage Channels. Optional to lists current recipient IDs or @conversation; default is unaddressed. Explicitly addressed messages use ordinary delivery. No agent autostart, roster change or impersonation. A failure may follow a committed post: retry the exact requestId and payload; never invent a new ID to repeat an uncertain write.", { conversationId, requestId, body, to: { type: "array", items: { anyOf: [id, { const: "@conversation" }] }, maxItems: 128 }, replyTo: id }, ["conversationId", "requestId", "body"]),
  tool("channels_create_thread", "Create or reopen the ordinary discussion thread for an existing message. Requires human approval to manage Channels. Captures normal public background; starts no worker. Retry the exact conversationId/rootMessageId after uncertainty; the same parent/root identifies the same ordinary thread.", { conversationId, rootMessageId: id }, ["conversationId", "rootMessageId"]),
  tool("channels_report_thread", "Post findings from a thread back to its parent as yourself, with a source link. Requires human approval to manage Channels. Optional sourceMessageId must belong to that thread. This is an explicit report, not approval or a task-state transition. Focused tasks already report automatically; do not repeat their report. Retry only the exact requestId/payload after uncertainty.", { conversationId, requestId, body, sourceMessageId: id }, ["conversationId", "requestId", "body"]),
];
export function nativeCollaborationInput(call: NativeHostCall): AgentCollaborationInput {
  if (Object.hasOwn(call.arguments, "operation")) throw new Error("Invalid native collaboration arguments");
  return agentCollaborationInput({ ...nativeConversationArguments(call.arguments), operation: NATIVE_COLLABORATION_OPERATIONS[call.toolName as keyof typeof NATIVE_COLLABORATION_OPERATIONS] });
}
