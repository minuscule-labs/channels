import type { LocalAgentAction, LocalAgentActionReceipt, LocalBulkAgentLifecycleResult, LocalConversationAgent } from "@minu/channels-control/contracts";
import type { Participant } from "@minu/channels-core/types";
import type { AgentSessionAction } from "./agent-diagnostics";
import { actionHasUnknownOutcome, actionIsPending, UNCONFIRMED_BULK_SESSION_NOTICE } from "./agent-actions";

export type BulkAgentAction = "start" | "stop" | "replace" | "replace-fresh";
export type BulkSessionTarget = { participant: Participant; eligible: boolean; reason?: string };
export type BulkRetryIntent = { action: AgentSessionAction; previousRequestId?: string };

export function latestBulkReceipt<T extends LocalAgentActionReceipt>(actions: readonly T[]): T | undefined {
  const bulk = actions.filter(action => !action.identityId && receiptBulkAction(action.action) !== undefined);
  return bulk.find(action => action.state === "pending") ?? bulk.find(actionIsPending) ?? bulk.at(-1);
}

/** A rejected submission may create no new receipt. Never present a pre-existing
 * successful action for this participant as completion of the requested retry. */
export function bulkRetryReceipts(intents: ReadonlyMap<string, BulkRetryIntent>, actions: readonly LocalAgentActionReceipt[]) {
  return new Map(actions.filter(action => {
    const intent = action.identityId ? intents.get(action.identityId) : undefined;
    return intent && action.action === intent.action && action.requestId !== intent.previousRequestId;
  }).map(action => [action.identityId!, action]));
}

/** The bulk API includes every active target, so it cannot safely replay only the
 * known subset when a previous target's replacement outcome remains uncertain. */
export function bulkSessionBlockReason(actions: readonly LocalAgentActionReceipt[]): string | undefined {
  return actions.some(actionHasUnknownOutcome) ? UNCONFIRMED_BULK_SESSION_NOTICE : undefined;
}

export function bulkActionLabel(action: BulkAgentAction): string {
  switch (action) {
    case "start": return "Start eligible agents";
    case "stop": return "Stop active agents";
    case "replace": return "New sessions with context";
    case "replace-fresh": return "Fresh sessions";
  }
}

export function bulkActionRequest(action: BulkAgentAction) {
  switch (action) {
    case "start": return "start-all" as const;
    case "stop": return "stop-all" as const;
    case "replace": return "replace-all" as const;
    case "replace-fresh": return "replace-all-fresh" as const;
  }
}

export function receiptBulkAction(action: LocalAgentAction): BulkAgentAction | undefined {
  switch (action) {
    case "start-all": return "start";
    case "stop-all": return "stop";
    case "replace-all": return "replace";
    case "replace-all-fresh": return "replace-fresh";
    default: return undefined;
  }
}

/** An observed preview, never authority to start/replace a session. The host
 * checks configuration, membership, busy state and generation again per target. */
export function bulkSessionTargets(
  participants: readonly Participant[],
  agents: ReadonlyMap<string, LocalConversationAgent> | undefined,
  statusAvailable: boolean,
): BulkSessionTarget[] {
  return participants.filter(participant => participant.type === "agent" || participant.type === "service").map(participant => {
    const agent = agents?.get(participant.id);
    let reason: string | undefined;
    if (participant.status === "disabled") reason = "Disabled participant";
    else if (!statusAvailable || !agent) reason = "Status unavailable";
    else if (agent.state === "running" || agent.state === "starting" || agent.activity) reason = "Busy";
    else if (agent.state === "uncertain") reason = "Status uncertain";
    else if (!(agent.state === "unbound" ? agent.capabilities.start : agent.capabilities.replace)) reason = "New session unavailable";
    return { participant, eligible: reason === undefined, reason };
  });
}

/** A retry is a new, explicit intent for one definitively failed target only.
 * In particular a paused target is replaced, never resumed, for either new-session mode. */
export function bulkRetryAction(
  action: BulkAgentAction,
  result: LocalBulkAgentLifecycleResult,
  target: BulkSessionTarget | undefined,
  agent: LocalConversationAgent | undefined,
  retry?: LocalAgentActionReceipt,
): AgentSessionAction | undefined {
  if (result.outcome !== "failed" || result.reason === "uncertain" || !target || target.participant.status === "disabled" || target.reason === "Status unavailable" || !agent
    || (retry && retry.state !== "failed")) return undefined;
  if (action === "stop") return agent.capabilities.stop ? "stop" : undefined;
  if (action === "start") {
    if ((agent.state === "unbound" || agent.state === "stopped") && agent.capabilities.start) return "start";
    if (agent.state === "disabled" && target.eligible) return "replace";
    return undefined;
  }
  if (!target.eligible) return undefined;
  if (agent.state === "unbound") return action === "replace-fresh" ? "start-fresh" : "start";
  return action === "replace-fresh" ? "replace-fresh" : "replace";
}

export function bulkResultLabel(result: LocalBulkAgentLifecycleResult, retry?: LocalAgentActionReceipt): string {
  if (!retry) return result.outcome;
  if (retry.state === "pending") return "retry pending";
  if (retry.state === "unconfirmed") return "retry outcome unconfirmed";
  if (retry.state === "failed") return "retry failed";
  return retry.action === "stop" ? "stopped" : "started";
}
