import type { LocalRoutine, RoutineRun } from "@minu/channels-control/contracts";
import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { localControl } from "../lib/api";
import { participantLabel } from "../lib/participants";
import { queryKeys } from "../lib/query-keys";
import { outcomes, routinesPath, RunDetails } from "./routine-runs";

export type RoutineGroup = { workspaceId: string; routine: LocalRoutine; afterSequence: number; runs: RoutineRun[] };

export function useRoutineActivity(workspaceId: string, conversationId: string, identityId: string | undefined,
  enabled: boolean, messages: readonly ConversationMessage[]) {
  const key = queryKeys.routines(workspaceId, identityId ?? "");
  const routines = useQuery({
    queryKey: [...key, "conversation", conversationId],
    queryFn: () => localControl.listRoutines(workspaceId, conversationId),
    enabled: enabled && !!identityId, retry: false, gcTime: 0, refetchInterval: 15_000,
  });
  const targets = useMemo(() => new Map(routines.data?.filter(r => r.conversationId === conversationId && r.lastRun)
    .map(r => [r.id, r])), [routines.data, conversationId]);
  const history = useQuery({
    queryKey: [...key, "activity", conversationId],
    queryFn: () => localControl.routineHistory(workspaceId, undefined, conversationId),
    enabled: enabled && !!identityId && targets.size > 0, retry: false, gcTime: 0,
    refetchInterval: query => query.state.data?.some(run => run.outcome === "running") ? 2_000 : 15_000,
  });
  return useMemo(() => {
    const groups: RoutineGroup[] = [];
    if (!enabled || !identityId || routines.isError || history.isError || !history.data) return groups;
    // Project recorded checks between visible messages. Never insert synthetic messages or advance cursors.
    let index = 0;
    let previous: RoutineRun | undefined;
    for (const run of [...history.data].sort((a, b) => a.observedAtMs - b.observedAtMs || a.id - b.id)) {
      const routine = targets.get(run.routineId);
      const consecutive = previous?.outcome === run.outcome && previous.routineId === run.routineId
        && previous.revision === run.revision;
      previous = run;
      if (!routine || ["reported", "sent", "dry_run"].includes(run.outcome)) continue;
      while (index < messages.length && Date.parse(messages[index].createdAt) <= run.observedAtMs) index++;
      const afterSequence = messages[index - 1]?.sequence ?? 0;
      if (!afterSequence && messages.length && messages[0].sequence > 1) continue;
      const last = groups.at(-1);
      if (consecutive && last?.afterSequence === afterSequence && outcomes[run.outcome].grouped) {
        last.runs.push(run);
      } else groups.push({ workspaceId, routine, afterSequence, runs: [run] });
    }
    return groups;
  }, [workspaceId, enabled, identityId, routines.isError, history.isError, history.data, targets, messages]);
}

export function RoutineActivityRow({ group: { workspaceId, routine, runs }, participants }: {
  group: RoutineGroup; participants: readonly Participant[];
}) {
  const agent = participantLabel(participants.find(p => p.id === routine.agentIdentityId), routine.agentIdentityId);
  const first = runs[0];
  const { label, detail, grouped } = outcomes[first.outcome];
  const status = runs.length > 1 && grouped ? `${runs.length} ${grouped}` : label;
  return <aside role="note" aria-label="Routine activity" data-thread-navigation
    className="mx-auto max-w-3xl px-4 py-2 text-xs text-[var(--muted)] sm:px-6">
    <details className="group/check">
      <summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded leading-5 hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <CalendarClock aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{routine.name} · {[status, detail].filter(Boolean).join(" · ")}</span>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 group-open/check:rotate-90" />
      </summary>
      <div className="ml-1.5 mt-2 max-w-xl space-y-2 border-l border-[var(--border)] pl-3">
        <p className="font-medium text-[var(--text)]">{agent}</p>
        {runs.map(run => <RunDetails key={run.id} workspaceId={workspaceId} routine={routine} run={run} />)}
        <Link to={routinesPath} params={{ workspaceId }} search={{ runs: routine.id }}
          className="inline-block font-medium text-[var(--accent)] hover:underline">View all runs</Link>
      </div>
    </details>
  </aside>;
}
