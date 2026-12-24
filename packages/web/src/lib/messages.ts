import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { hasChannelMentionCollision, mentionHandles } from "@minu/channels-core/mentions";

export function mergeMessages(
  current: ConversationMessage[] | undefined,
  incoming: ConversationMessage[],
): ConversationMessage[] {
  const byId = new Map((current ?? []).map((message) => [message.id, message]));
  for (const message of incoming) {
    // A late send response or replay of message.created can predate agent admission.
    const known = byId.get(message.id)?.delivery;
    if (known?.state === "sealed" && message.delivery?.state === "pending" && known.revision === message.delivery.revision) continue;
    byId.set(message.id, message);
  }
  return [...byId.values()].sort((left, right) => left.sequence - right.sequence);
}

/** Check only the affected part of the hosted history, within its 100-message page limit. */
export function hostedDeliveryRange(messages: readonly ConversationMessage[], reply: ConversationMessage) {
  const pending = messages.filter(message => message.sequence < reply.sequence
    && message.delivery?.state === "pending" && message.to.includes(reply.participantId));
  const first = pending[0], last = pending.at(-1);
  if (!first || !last) return;
  return { beforeSequence: last.sequence + 1, limit: Math.min(100, last.sequence - first.sequence + 1) };
}

/** A reply prompts a check. Only the server can confirm admission of a particular revision. */
export function applyConfirmedDeliveries(current: ConversationMessage[], snapshot: ConversationMessage[]): ConversationMessage[] {
  const confirmed = new Map(snapshot.filter(message => message.delivery?.state === "sealed").map(message => [message.id, message.delivery]));
  return current.map(message => {
    const delivery = confirmed.get(message.id);
    return message.delivery?.state === "pending" && delivery?.revision === message.delivery.revision
      ? { ...message, delivery } : message;
  });
}

export function structuredTargets(body: string, participants: Participant[]): string[] {
  const byHandle = new Map(
    participants
      .filter((participant) => participant.status !== "disabled")
      .map((participant) => [(participant.handle ?? participant.id).toLowerCase(), participant.id]),
  );
  const channelMentionCollision = hasChannelMentionCollision(participants);
  const targets: string[] = [];
  for (const mention of mentionHandles(body)) {
    const handle = mention.toLowerCase();
    // Preserve direct routing for grandfathered channel handles. Disabled ones
    // must not silently turn into broadcast either; core rejects those mentions.
    const broadcast = handle === "conversation" || (handle === "channel" && !channelMentionCollision);
    const target = broadcast ? "@conversation" : byHandle.get(handle);
    if (target && !targets.includes(target)) targets.push(target);
  }
  return targets;
}

export function shortId(id: string): string {
  const typed = /^([a-z]+)_([0-9a-f]{32})$/.exec(id);
  if (typed) return `${typed[1]}_…${typed[2]!.slice(-8)}`;
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}
