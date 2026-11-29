import type { Conversation, ConversationMessage, ConversationMetadata, Identity, WorkspaceMember } from "./types.ts";
import type { NewConversationMessage } from "./storage.ts";

export interface TaskBrief {
  title: string;
  objective: string;
  constraints: string[];
  decisions: string[];
  acceptanceCriteria: string[];
  artifacts: string[];
}
export interface TaskResult {
  outcome: "passed" | "failed" | "blocked" | "cancelled";
  summary: string;
  testedState: string;
  checks: string[];
  artifacts: string[];
  limits: string[];
}
export type TaskState = "pending" | "starting" | "running" | "completed" | "failed" | "blocked" | "cancelled";
export interface FocusedThreadTask {
  creatorIdentityId: string;
  initiator: "human" | "agent";
  agentIdentityId: string;
  brief: TaskBrief;
  seedMessageId: string;
  state: TaskState;
  result?: TaskResult;
  sourceMessageId?: string;
  reportMessageId?: string;
  closedAt?: string;
}
export interface CreateFocusedTaskInput {
  actorIdentityId: string;
  agentIdentityId: string;
  rootMessageId: string;
  requestId: string;
  brief: TaskBrief;
}
export interface FocusedTaskCommit {
  candidate: Conversation;
  seed: NewConversationMessage;
  requestKey: string;
  fingerprint: string;
}
export interface FocusedTaskTransition {
  actorIdentityId: string;
  expectedStates: TaskState[];
  state?: TaskState;
  result?: TaskResult;
  sourceMessageId?: string;
  report?: NewConversationMessage;
  /** Private control may retain an already-admitted task result without releasing it to parent. */
  retainResultOnly?: boolean;
  /** Issued only by control after idle/stopped verification. */
  closeAdmission?: { expiresAt: string };
}
export class ThreadTaskUnavailableError extends Error {}
export class ThreadTaskConflictError extends Error {}
function invalid(): never { throw new ThreadTaskUnavailableError("Invalid focused task"); }
function text(value: unknown, bytes: number): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") || Buffer.byteLength(value) > bytes) invalid();
  return value;
}
function list(value: unknown, count = 12): string[] {
  if (!Array.isArray(value) || value.length > count) invalid();
  return value.map(item => text(item, 1200));
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) invalid();
  return value as Record<string, unknown>;
}
export function taskBrief(value: unknown): TaskBrief {
  const input = object(value, ["title", "objective", "constraints", "decisions", "acceptanceCriteria", "artifacts"]);
  const result = { title: text(input.title, 160), objective: text(input.objective, 6000), constraints: list(input.constraints),
    decisions: list(input.decisions), acceptanceCriteria: list(input.acceptanceCriteria), artifacts: list(input.artifacts) };
  if (Buffer.byteLength(JSON.stringify(result)) > 16000) invalid(); return result;
}
export function taskResult(value: unknown): TaskResult {
  const input = object(value, ["outcome", "summary", "testedState", "checks", "artifacts", "limits"]);
  if (!["passed", "failed", "blocked", "cancelled"].includes(String(input.outcome))) invalid();
  const result = { outcome: input.outcome as TaskResult["outcome"], summary: text(input.summary, 6000),
    testedState: text(input.testedState, 2000), checks: list(input.checks, 20), artifacts: list(input.artifacts), limits: list(input.limits) };
  if (Buffer.byteLength(JSON.stringify(result)) > 16000) invalid(); return result;
}
export function taskSeed(brief: TaskBrief): string {
  return `Focused task. Use the explicit brief below with the saved public parent background supplied at session launch. Later parent messages, sibling history and private main-session memory are not supplied. Filesystem changes are shared unless an explicit worktree is arranged. Perform the authorized task and identify the actual tested revision/workspace state. Your final reply must be only one JSON object in this exact shape: {"outcome":"passed","summary":"concise text","testedState":"plain text identifying actual revision, workspace/file state and any hashes","checks":["checks actually run"],"artifacts":["artifact reference strings"],"limits":["checks not run and uncertainty"]}. Every field is required. Set outcome to exactly one of passed, failed, blocked or cancelled. summary and testedState MUST be strings, never objects; checks, artifacts and limits MUST be arrays of strings (use [] when empty). Keep total JSON at most 16000 UTF-8 bytes. Do not include a transcript or claim unperformed checks.\n\n${JSON.stringify(brief, null, 2)}`;
}
function markdownText(value: string): string { return value.replace(/[\\`*_{}\[\]<>#!~|]/g, "\\$&").replace(/[\r\n]+/g, " "); }
function section(title: string, entries: string[]): string { return entries.length ? `**${title}**\n\n${entries.map(value => `- ${markdownText(value)}`).join("\n")}` : ""; }
export function taskBriefBody(brief: TaskBrief): string {
  return [`**Focused task: ${markdownText(brief.title)}**`,markdownText(brief.objective),
    section("Acceptance criteria",brief.acceptanceCriteria),section("Constraints",brief.constraints),
    section("Selected decisions",brief.decisions),section("Evidence and references",brief.artifacts)].filter(Boolean).join("\n\n");
}
export function taskResultBody(result: TaskResult): string {
  const outcome = { passed:"Passed",failed:"Failed",blocked:"Blocked",cancelled:"Cancelled" }[result.outcome];
  return [`**${outcome}**`,markdownText(result.summary),`**Tested state:** ${markdownText(result.testedState)}`,
    section("Checks",result.checks),section("Evidence and references",result.artifacts),section("Limits",result.limits)].filter(Boolean).join("\n\n");
}
/** Shared transaction-time authority predicate, evaluated from current storage state. */
export function assertTaskActor(parent: ConversationMetadata | undefined, actor: Identity | undefined,
  member: WorkspaceMember | undefined, workspaceActive: boolean, lifecycle: string, agentId?: string,
  task?: FocusedThreadTask): void {
  if (!parent || parent.thread || !workspaceActive || lifecycle !== "active" || actor?.status !== "active"
    || member?.status !== "active" || !parent.participants.some(p => p.id === actor.id && p.status === "active")
    || (actor.type === "human" ? !["owner", "admin"].includes(member.accessRole)
      : actor.type !== "agent" || parent.agentTaskPolicy !== "allowed")
    || (task && actor.type !== "human" && task.creatorIdentityId !== actor.id)
    || (agentId && !parent.participants.some(p => p.id === agentId && p.type === "agent" && p.status === "active"))) {
    throw new ThreadTaskUnavailableError("Focused task target or permission changed");
  }
}
export function taskTerminal(task: FocusedThreadTask): boolean { return ["completed", "failed", "blocked", "cancelled"].includes(task.state); }
export interface FocusedTaskReceipt { conversation: Conversation; seed: ConversationMessage; created: boolean }
