import { decodeBrowserId } from "@minu/channels-core/browser-urls";

const selectorPattern = /^(?:[A-Za-z0-9_-]{1,200}|~[0-9a-f]{32})$/;
export const nativeConversationIdSchema = {
  type: "string",
  pattern: selectorPattern.source,
  description: "Canonical Conversation/thread ID (conversation_<32 lowercase hex digits>) or compact ID copied from its browser URL (<32 lowercase hex digits>). Legacy IDs remain valid; ~<32 lowercase hex digits> selects a literal bare UUID ID. Pass the ID segment, not the full URL.",
};

/** Decode only the native tool selector; Core/API authority and stored IDs stay canonical. */
export function nativeConversationArguments(args: Record<string, unknown>): Record<string, unknown> {
  if (args.conversationId === undefined) return args;
  if (typeof args.conversationId !== "string" || !selectorPattern.test(args.conversationId)) throw new Error("Invalid native conversation ID");
  return { ...args, conversationId: decodeBrowserId(args.conversationId, "conversation") };
}
