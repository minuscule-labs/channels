import type { ConversationMetadata } from "@minu/channels-core/types";

/** A human-created thread needs no title prompt; preserve explicit names when present. */
export function threadDisplayName(conversation: Pick<ConversationMetadata, "name" | "thread">): string {
  const name = conversation.name.trim();
  if (name && !/^Thread #\d+$/.test(name)) return name;
  const root = conversation.thread?.context.find(message => message.id === conversation.thread!.rootMessageId);
  const preview = root?.body.trim().split(/\r?\n/)[0]?.replace(/\s+/g, " ").trim();
  if (preview) return preview.length > 80 ? `${preview.slice(0, 79).trimEnd()}…` : preview;
  return name || (root ? `Thread #${root.sequence}` : "Thread");
}
