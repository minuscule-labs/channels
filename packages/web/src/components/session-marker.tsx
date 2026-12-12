import type { Participant } from "@minu/channels-core/types";
import { History } from "lucide-react";
import { participantLabel } from "../lib/participants";
import { sessionMarkerLabel, type SessionMarkerGroup } from "../lib/session-markers";

export function SessionMarkerRow({ group, participants }: { group: SessionMarkerGroup; participants: readonly Participant[] }) {
  const name = (id: string) => participantLabel(participants.find(p => p.id === id), id);
  const first = group.markers[0]!;
  return <aside role="note" data-session-marker={group.id} data-thread-navigation className="mx-auto max-w-3xl px-4 py-2 text-xs text-[var(--muted)] sm:px-6" aria-label="Session update">
    <details className="rounded">
      <summary className="cursor-pointer rounded leading-5 focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <History aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-text-bottom" />
        {group.markers.length > 1 ? `${group.markers.length} recorded session updates` : `${name(first.participantId)} · ${sessionMarkerLabel(first)}`}
      </summary>
      <ul className="mt-2 space-y-3 border-l border-[var(--border)] pl-3">
        {group.markers.map(marker => <li key={marker.id}>
          <p className="font-medium">{name(marker.participantId)} · {sessionMarkerLabel(marker)}</p>
          <p className="mt-1">Requested by {name(marker.actorIdentityId)} · <time dateTime={marker.requestedAt}>{new Date(marker.requestedAt).toLocaleString()}</time></p>
          {marker.newSessionActivated && marker.outcome !== "confirmed" ? <p className="mt-1">A new session was activated; completion was not confirmed.</p> : null}
          {marker.context === "excluded" ? <p className="mt-1">Earlier conversation context excluded. Configured instructions still apply.</p> : null}
          {marker.generatedBriefIncluded ? <p className="mt-1">A generated brief from public conversation history was included. Private working memory was not transferred.</p> : null}
          {marker.contextThroughSequence !== undefined ? <p className="mt-1">{marker.contextThroughSequence === 0 ? "Session began before the first message." : `Context boundary: message ${marker.contextThroughSequence}.`} Later messages remain separate work.</p> : null}
        </li>)}
      </ul>
      <p className="mt-2 leading-5">Records explicit participant actions. Automatic restarts and native compaction are not reported here.</p>
    </details>
  </aside>;
}
