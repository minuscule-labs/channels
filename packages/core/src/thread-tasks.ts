import type { Conversation, ConversationMessage, ConversationMetadata, Identity, WorkspaceMember } from "./types.ts";
import type { NewConversationMessage } from "./storage.ts";

export type TaskState = "pending" | "starting" | "running" | "completed" | "failed" | "blocked" | "cancelled";
/** Execution bookkeeping only. Instructions and findings live in messages. */
export interface FocusedThreadTask {
  creatorIdentityId: string;
  initiator: "human" | "agent";
  agentIdentityId: string;
  inputMessageId: string;
  state: TaskState;
  resultMessageId?: string;
  reportMessageId?: string;
  closedAt?: string;
}
export interface CreateFocusedTaskInput {
  actorIdentityId: string;
  agentIdentityId: string;
  rootMessageId: string;
  requestId: string;
  title?: string;
}
export interface FocusedTaskCommit {
  candidate: Conversation;
  requestKey: string;
  fingerprint: string;
}
export interface FocusedTaskTransition {
  actorIdentityId: string;
  expectedStates: TaskState[];
  state?: TaskState;
  resultBody?: string;
  resultMessageId?: string;
  /** Service-derived writes, never accepted from an HTTP caller. */
  resultMessage?: NewConversationMessage;
  report?: NewConversationMessage;
  /** Private control may retain a result without releasing it to the parent. */
  retainResultOnly?: boolean;
  /** Issued only by control after idle/stopped verification. */
  closeAdmission?: { expiresAt: string };
}
export interface ThreadExecutionReceipt {
  threadId: string;
  state: TaskState;
  resultMessageId?: string;
  reportMessageId?: string;
  body?: string;
  bodyTruncated?: boolean;
}
export class ThreadTaskUnavailableError extends Error {}
export class ThreadTaskConflictError extends Error {}
export function taskTitle(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.includes("\0") || Buffer.byteLength(value) > 160) throw new ThreadTaskUnavailableError("Invalid thread title");
  return value.trim() ? value : undefined;
}
export function threadResultBody(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") || Buffer.byteLength(value) > 64 * 1024) throw new ThreadTaskUnavailableError("Invalid thread result message");
  return value;
}
/** Bound shared previews for the parent report and native callback; retain the full result in its message. */
export function threadResultPreview(body: string): { body: string; bodyTruncated?: true } {
  const characters = Array.from(body);
  return { body: characters.slice(0,8000).join(""), ...(characters.length > 8000 ? { bodyTruncated: true as const } : {}) };
}
export function taskSeed(root: ConversationMessage): string {
  return `Carry out the request in this thread's starting message below, using the saved public parent background as reference. Attachments and artifact links belong to that message and its captured context. Later parent messages, sibling history and private main-session memory are not supplied. Filesystem changes are shared unless a worktree was explicitly arranged. Return a normal message describing what you did, the actual result, relevant evidence and any limitations. Do not claim checks you did not perform. Finishing this turn records execution completion, not approval or proof that checks passed.\n\n[THREAD ROOT #${root.sequence}]\n${root.body}`;
}
/** Shared transaction-time authority predicate, evaluated from current storage state. */
export function assertTaskActor(parent: ConversationMetadata | undefined, actor: Identity | undefined,
  member: WorkspaceMember | undefined, workspaceActive: boolean, lifecycle: string, agentId?: string,
  task?: FocusedThreadTask): void {
  if (!parent || parent.thread || !workspaceActive || lifecycle !== "active" || actor?.status !== "active"
    || member?.status !== "active" || !parent.participants.some(p => p.id === actor.id && p.status === "active")
    || (actor.type === "human" ? !["owner", "admin"].includes(member.accessRole)
      : actor.type !== "agent" || (!member.manageChannels && parent.agentTaskPolicy !== "allowed"))
    || (task && actor.type !== "human" && task.creatorIdentityId !== actor.id)
    || (agentId && !parent.participants.some(p => p.id === agentId && p.type === "agent" && p.status === "active"))) {
    throw new ThreadTaskUnavailableError("Focused task target or permission changed");
  }
}
export function taskTerminal(task: FocusedThreadTask): boolean { return ["completed", "failed", "blocked", "cancelled"].includes(task.state); }
export interface FocusedTaskReceipt { conversation: Conversation; created: boolean }
