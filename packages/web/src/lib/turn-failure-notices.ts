import type { LocalTurnFailureNotice } from "@minu/channels-control/contracts";
import type { ConversationMessage } from "@minu/channels-core/types";

/**
 * Groups inline failure notices under their loaded triggering message.
 * Each agent keeps only its latest notice per trigger; retained history whose
 * trigger is outside this message window belongs in diagnostics, not at the
 * end of the current chat. Idle status never resolves a notice here.
 */
export function groupTurnFailureNotices(
  messages: readonly Pick<ConversationMessage, "sequence">[],
  notices: readonly LocalTurnFailureNotice[],
): Map<number, LocalTurnFailureNotice[]> {
  const loadedSequences = new Set(messages.map(message => message.sequence));
  const latest = new Map<string, LocalTurnFailureNotice>();
  for (const notice of notices) {
    if (!loadedSequences.has(notice.triggerSequence)) continue;
    const key = `${notice.participant.identityId}:${notice.triggerSequence}`;
    const previous = latest.get(key);
    if (!previous || previous.failedAt < notice.failedAt) latest.set(key, notice);
  }
  const groups = new Map<number, LocalTurnFailureNotice[]>();
  for (const notice of [...latest.values()].sort((left, right) => left.failedAt.localeCompare(right.failedAt))) {
    const group = groups.get(notice.triggerSequence) ?? [];
    group.push(notice);
    groups.set(notice.triggerSequence, group);
  }
  return groups;
}

/** Visible summary of affected agents; the expanded list carries every name. */
export function summarizeFailedAgents(notices: readonly LocalTurnFailureNotice[], shown = 3): string {
  const names = notices.map(notice => notice.participant.displayLabel);
  if (names.length <= shown) {
    return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  }
  const others = names.length - shown;
  return `${names.slice(0, shown).join(", ")} and ${others} ${others === 1 ? "other" : "others"}`;
}
