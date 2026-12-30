import assert from "node:assert/strict";
import test from "node:test";
import { conversationBrowserPath, encodeBrowserId } from "@minu/channels-core/browser-urls";
import { NATIVE_CONVERSATION_TOOLS, nativeConversationInput, type NativeHostCall } from "../src/native-conversation-tools.ts";
import { NATIVE_COLLABORATION_TOOLS, nativeCollaborationInput } from "../src/native-collaboration-tools.ts";

const payload = "01a24404d65474868ebcadd2a8a01f38";
const canonical = `conversation_${payload}`;
const compact = conversationBrowserPath("workspace_test", canonical).split("/").at(-1)!;
function call(toolName: string, args: Record<string, unknown>): NativeHostCall {
  return { toolName, operationId: "trusted-turn", toolCallId: "call", arguments: args };
}

test("all native conversation selectors accept browser IDs and retain unrelated arguments", () => {
  const reads = ["channels_search_messages", "channels_read_messages", "channels_list_threads", "channels_inspect_conversation"];
  const writes = [
    { tool: "channels_post_message", args: { requestId: "compact-post-request-01", body: "Status", to: ["identity_test"], replyTo: "message_test" } },
    { tool: "channels_create_thread", args: { rootMessageId: "message_test" } },
    { tool: "channels_report_thread", args: { requestId: "compact-report-request-01", body: "Report", sourceMessageId: "message_test" } },
  ];
  for (const [input, expected] of [
    [compact, canonical], [canonical, canonical], [`channel_${payload}`, `channel_${payload}`],
    ["legacy-id", "legacy-id"], [encodeBrowserId(payload, "conversation"), payload],
  ]) {
    for (const toolName of reads) {
      const args = { conversationId: input, ...(toolName === "channels_search_messages" ? { query: "Status", participantId: "identity_test" } : {}) };
      const result = nativeConversationInput(call(toolName, args));
      assert.equal(result.conversationId, expected, `${toolName}: ${input}`);
      assert.equal(args.conversationId, input, "normalization must not mutate the call payload");
      if (toolName === "channels_search_messages") assert.equal(result.participantId, "identity_test");
    }
    for (const { tool, args } of writes) {
      const result = nativeCollaborationInput(call(tool, { ...args, conversationId: input }));
      assert.deepEqual(result, { ...args, conversationId: expected, operation: result.operation });
    }
  }
  assert.deepEqual(nativeConversationInput(call("channels_search_messages", { query: "Status" })), { operation: "search", query: "Status" });
});

test("conversation selector schemas document compact IDs without widening other identifier fields", () => {
  const tools = [...NATIVE_CONVERSATION_TOOLS, ...NATIVE_COLLABORATION_TOOLS];
  for (const tool of tools) {
    const properties = tool.inputSchema.properties as Record<string, { pattern?: string; description?: string }>;
    if (!properties.conversationId) continue;
    const selector = properties.conversationId;
    assert.match(selector.description!, /compact/i);
    const pattern = new RegExp(selector.pattern!);
    for (const value of [canonical, compact, `channel_${payload}`, `~${payload}`, "legacy-id"]) assert.ok(pattern.test(value));
    for (const value of ["", "~legacy", `https://example.com/conversations/${compact}`, "../other", "a".repeat(201)]) assert.ok(!pattern.test(value));
    for (const field of ["participantId", "replyTo", "rootMessageId", "sourceMessageId"]) {
      if (properties[field]?.pattern) assert.ok(!new RegExp(properties[field].pattern!).test(`~${payload}`));
    }
  }
  assert.throws(() => nativeCollaborationInput(call("channels_create_thread", { conversationId: "~legacy", rootMessageId: "message_test" })));
  assert.throws(() => nativeConversationInput(call("channels_read_messages", { conversationId: "~legacy" })));
  assert.throws(() => nativeConversationInput(call("channels_read_messages", { conversationId: compact, actorIdentityId: "human" })));
});
