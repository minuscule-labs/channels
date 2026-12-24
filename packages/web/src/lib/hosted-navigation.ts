import { toInternalBrowserPath } from "@minu/channels-core/browser-urls";

export interface HostedDestination {
  workspaceId: string;
  conversationId?: string;
  threadId?: string;
  sequence?: number;
}

const isId = (value: string | null): value is string => Boolean(value && /^[\w~-]{1,180}$/.test(value));
function sequence(value: string | null) {
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
}

// Carry only IDs and a message position through sign-in. Never redirect to a supplied URL.
export function sharedDestination(url: URL): HostedDestination | undefined {
  const match = /^\/app\/workspaces\/([^/]+)\/conversations\/([^/]+)\/?$/.exec(toInternalBrowserPath(url.pathname));
  if (!match || !isId(match[1]) || !isId(match[2]) || match[2] === "new") return;
  const thread = url.searchParams.get("threadId");
  const threadId = isId(thread) ? thread : undefined;
  return { workspaceId: match[1], conversationId: match[2], threadId,
    sequence: sequence(threadId ? url.searchParams.get("threadMessage") : /^#message-(\d+)$/.exec(url.hash)?.[1] ?? null) };
}

export function destinationHash(target?: HostedDestination): string {
  if (!target) return "";
  const params = new URLSearchParams({ workspace: target.workspaceId });
  if (target.conversationId) params.set("conversation", target.conversationId);
  if (target.threadId) params.set("thread", target.threadId);
  if (target.sequence) params.set("message", String(target.sequence));
  return "#" + params.toString();
}

export function readDestination(hash: string): HostedDestination | undefined {
  const params = new URLSearchParams(hash.slice(1));
  const workspaceId = params.get("workspace"), conversationId = params.get("conversation"), threadId = params.get("thread");
  if (!isId(workspaceId)) return;
  if (!isId(conversationId) || conversationId === "new") return { workspaceId };
  return { workspaceId, conversationId, threadId: isId(threadId) ? threadId : undefined, sequence: sequence(params.get("message")) };
}

export function landingWorkspace(workspaces: readonly { id: string }[], remembered: string | null, target?: HostedDestination) {
  return workspaces.find(w => w.id === target?.workspaceId)?.id
    ?? workspaces.find(w => w.id === remembered)?.id ?? workspaces[0]?.id;
}

export function landingConversation(workspaceId: string, conversations: readonly { id: string }[], remembered: string | null, target?: HostedDestination) {
  const requested = target?.workspaceId === workspaceId ? target.conversationId : undefined;
  const conversation = conversations.find(c => c.id === requested) ?? conversations.find(c => c.id === remembered) ?? conversations[0];
  if (!conversation) return;
  const match = conversation.id === requested ? target : undefined;
  return {
    params: { workspaceId, conversationId: conversation.id },
    search: match?.threadId ? { threadId: match.threadId, threadMessage: match.sequence } : {},
    hash: match?.sequence && !match.threadId ? "message-" + match.sequence : "",
  };
}
