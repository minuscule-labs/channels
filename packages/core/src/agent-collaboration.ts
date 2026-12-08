export type AgentCollaborationInput =
  | { operation: "post"; conversationId: string; requestId: string; body: string; to?: string[]; replyTo?: string }
  | { operation: "thread"; conversationId: string; rootMessageId: string }
  | { operation: "report"; conversationId: string; requestId: string; body: string; sourceMessageId?: string };
export interface AgentCollaborationReceipt { conversationId: string; messageId?: string; sequence?: number; link: string }
/** Strict model-selected payload; actor and Workspace are supplied by the owned host. */
export function agentCollaborationInput(value: unknown): AgentCollaborationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid collaboration input");
  const v = value as Record<string, unknown>;
  const keys = v.operation === "post" ? ["operation", "conversationId", "requestId", "body", "to", "replyTo"]
    : v.operation === "thread" ? ["operation", "conversationId", "rootMessageId"]
    : v.operation === "report" ? ["operation", "conversationId", "requestId", "body", "sourceMessageId"] : [];
  const id = (x: unknown) => typeof x === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(x);
  if (!keys.length || Object.keys(v).some(k => !keys.includes(k)) || !id(v.conversationId)
    || (v.operation === "thread" ? !id(v.rootMessageId) : typeof v.requestId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(v.requestId)
      || typeof v.body !== "string" || !v.body.trim() || v.body.includes("\0") || Buffer.byteLength(v.body) > 16000)
    || (v.replyTo !== undefined && !id(v.replyTo)) || (v.sourceMessageId !== undefined && !id(v.sourceMessageId))
    || (v.to !== undefined && (!Array.isArray(v.to) || v.to.length > 128 || v.to.some(x => x !== "@conversation" && !id(x))))) throw new Error("Invalid collaboration input");
  return v as unknown as AgentCollaborationInput;
}
