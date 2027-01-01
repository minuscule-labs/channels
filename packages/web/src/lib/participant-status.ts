import type { LocalConversationAgent, LocalLiveCapabilityState } from "@minu/channels-control/contracts";
import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import type { AgentActivityState } from "./steering";

// A stored human message can still be pending admission to an agent's context
// after teammates have read it. Only direct agent targets imply queued agent work.
export function showHostedQueueBadge(
  message: Pick<ConversationMessage, "to" | "sequence">,
  participants: readonly Participant[],
  agents?: readonly AgentActivityState[],
): boolean {
  return message.to.some(id => participants.some(person => person.id === id && person.type === "agent" && person.status !== "disabled")
    && !agents?.some(agent => agent.identityId === id && (agent.activity?.triggerSequence === message.sequence
      || (agent.device && (agent.device.cursor === undefined || agent.device.cursor >= message.sequence
        || agent.device.turnSequence === message.sequence)))));
}

// Relay may seal a message against edits before the worker goes offline.
// Use the addressed agent's progress for waiting work, even after a reload.
export function hostedQueueStatus(
  message: Pick<ConversationMessage, "to" | "sequence" | "participantId" | "delivery">,
  participants: readonly Participant[],
  agents: readonly AgentActivityState[] | undefined,
): "waiting" | "queued" | "uncertain" | undefined {
  if (message.delivery?.kind !== "queued" || message.delivery.state === "canceled"
    || !participants.some(p => p.id === message.participantId && p.type === "human" && p.status !== "disabled")) return;
  if (agents?.some(agent => agent.state === "uncertain" && agent.device?.turnSequence === message.sequence
    && message.to.includes(agent.identityId) && participants.some(p => p.id === agent.identityId && p.type === "agent" && p.status !== "disabled"))) return "uncertain";
  if (agents?.some(agent => agent.state === "offline" && agent.waitingAfterSequence !== undefined
    && message.sequence > agent.waitingAfterSequence && message.to.includes(agent.identityId)
    && participants.some(p => p.id === agent.identityId && p.type === "agent" && p.status !== "disabled"))) return "waiting";
  if (message.delivery.state === "pending" && showHostedQueueBadge(message, participants, agents)) return "queued";
}

/** Only direct recipients with a known stopped state. Broadcasts follow the server's wake policy. */
export function hostedDraftAgentNotice(
  targets: readonly string[],
  participants: readonly Participant[],
  agents: readonly Pick<LocalConversationAgent, "identityId" | "state" | "capabilities" | "device">[] | undefined,
): string | undefined {
  if (!targets.length || !agents?.length) return;
  const device = agents.find(agent => agent.device && targets.includes(agent.identityId)
    && participants.some(p => p.id === agent.identityId && p.type === "agent" && p.status !== "disabled")
    && ["offline", "uncertain", "unbound"].includes(agent.state));
  if (device) {
    const name = participants.find(p => p.id === device.identityId)?.displayName || "This agent";
    if (device.state === "uncertain") return `${name} has an unconfirmed result. New work will wait.`;
    if (device.state === "unbound") return `Start ${name} in Participants first. Earlier messages won’t run on the device.`;
    return device.device?.cursor === undefined ? `${name} needs an approved device. Check Devices in workspace settings.`
      : `${name} is offline. Your message will wait for the device.`;
  }
  const inactive = agents.filter(agent => (agent.state === "unbound" || agent.state === "stopped")
    && targets.includes(agent.identityId)
    && participants.some(p => p.id === agent.identityId && p.type === "agent" && p.status !== "disabled"));
  const first = inactive[0];
  if (!first) return;
  if (inactive.length > 1) return `${inactive.length} agents aren’t running. Check Participants before sending.`;
  const name = participants.find(p => p.id === first.identityId)?.displayName || "This agent";
  return first.capabilities.start
    ? `${name} isn’t running. Choose Start agent in Participants to get a reply.`
    : `${name} isn’t running and can’t be started here.`;
}

export function runtimeStateLabel(agent: LocalConversationAgent): string {
  if (agent.device) {
    if (agent.state === "offline") return agent.device.cursor === undefined ? "Device unavailable" : "Device offline";
    if (agent.state === "uncertain") return "Result unconfirmed";
    if (agent.state === "running") return "Working on device";
    if (agent.state === "idle") return "Device online";
  }
  switch (agent.state) {
    case "running": return agent.activity?.phase === "retrying"
      ? `Retrying (attempt ${agent.activity.retryAttempt ?? 1})`
      : agent.activity && agent.diagnostics?.capabilities.safeActivityEvents === "available"
        ? "Working" : "Working · activity unavailable";
    case "idle": return "Idle";
    case "sleeping": return agent.wakePolicy === "all_messages" ? "Sleeping · wakes on message"
      : agent.wakePolicy === "muted" ? "Sleeping · muted" : "Sleeping · wakes on mention";
    case "waking": return "Waking…";
    case "unbound": return "Not started";
    case "starting": return "Starting…";
    case "disconnected": return "Disconnected";
    case "uncertain": return "Connection uncertain";
    case "offline": return "Offline";
    case "stopped": return "Stopped · resumable";
    case "disabled": return "Stopped · new session required";
  }
}

export function runtimeStatusTone(agent?: LocalConversationAgent): "idle" | "working" | "attention" | "inactive" {
  if (!agent) return "attention";
  switch (agent.state) {
    case "idle": return "idle";
    case "running": return agent.activity?.phase === "retrying" ? "attention" : "working";
    case "waking":
    case "starting":
    case "disconnected":
    case "uncertain": return "attention";
    case "sleeping":
    case "offline":
    case "stopped":
    case "disabled":
    case "unbound": return "inactive";
  }
}

export function activityLabel(agent?: LocalConversationAgent): string | undefined {
  if (!agent?.activity) return undefined;
  switch (agent.activity.phase) {
    case "retrying": return `Retrying (attempt ${agent.activity.retryAttempt ?? 1})`;
    case "canceling": return "Canceling…";
    case "using_tools": return "Using tools…";
    case "responding": return "Responding…";
    case "running": return "Working…";
  }
}

export function liveCapabilityLabel(state: LocalLiveCapabilityState): string {
  switch (state) {
    case "available": return "Available";
    case "unavailable": return "Unavailable";
    case "not_verified": return "Not verified";
  }
}

export function elapsedLabel(startedAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1_000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
