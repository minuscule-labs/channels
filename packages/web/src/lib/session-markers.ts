import type { SessionMarker } from "@minu/channels-control/contracts";
import type { ConversationMessage } from "@minu/channels-core/types";

export interface SessionMarkerGroup { id: string; afterSequence: number; markers: SessionMarker[] }
const actions: Record<SessionMarker["intent"], string> = {
  start: "Start session", fresh: "Fresh session", replace: "New session with context", resume: "Resume session",
  restart: "Restart agent", reconnect: "Reconnect agent", pause: "Pause agent", stop: "Stop Runtime",
};
export function sessionMarkerLabel(marker: SessionMarker): string {
  const action = actions[marker.intent] ?? "Session action";
  if (marker.outcome === "pending") return `${action} requested`;
  if (marker.outcome === "failed") return `${action} failed`;
  if (marker.outcome === "unconfirmed") return `${action} · outcome unconfirmed`;
  switch (marker.effect) {
    case "fresh": return "Started fresh · earlier conversation excluded";
    case "new_session": return marker.context === "included" ? "Started a new session · public context included" : "Started a new session · public context enabled";
    case "resumed": return marker.intent === "restart" ? "Restarted · same session resumed" : marker.intent === "reconnect" ? "Reconnected · same session resumed" : "Resumed the same session";
    case "recovered": return marker.context === "included" ? "Recovered in a new session · public recovery context included" : "Recovered in a new session";
    case "reconnected": return "Reconnected · session delivery reattached";
    case "paused": return "Paused delivery · session retained";
    case "stopped": return "Stopped Runtime · session retained";
    default: return "Session action completed";
  }
}

/** Never append off-window retained events to the current end of chat. */
export function groupSessionMarkers(conversationId: string, messages: readonly ConversationMessage[], markers: readonly SessionMarker[]): SessionMarkerGroup[] {
  const loaded = new Set(messages.map(message => message.sequence));
  if (!messages.length || messages.some(message => message.sequence === 1)) loaded.add(0);
  const groups = new Map<string, SessionMarkerGroup>(), seen = new Set<string>();
  for (const marker of markers) {
    if (marker.conversationId !== conversationId || !loaded.has(marker.afterSequence) || seen.has(marker.id)) continue;
    seen.add(marker.id);
    // A malformed group cannot move an event away from its own observed boundary.
    const id = `${marker.afterSequence}:${marker.groupId ?? marker.id}`;
    const group = groups.get(id) ?? { id, afterSequence: marker.afterSequence, markers: [] };
    group.markers.push(marker); groups.set(id, group);
  }
  for (const group of groups.values()) group.markers.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id));
  return [...groups.values()].sort((a, b) => a.afterSequence - b.afterSequence
    || a.markers[0]!.requestedAt.localeCompare(b.markers[0]!.requestedAt) || a.id.localeCompare(b.id));
}
