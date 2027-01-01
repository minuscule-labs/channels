import type { LocalRoutine } from "@minu/channels-control/contracts";
import type { ConversationMetadata, Participant } from "@minu/channels-core/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarClock, History, Pencil, Play, Plus } from "lucide-react";
import { useState } from "react";
import { conversations, localControl } from "../lib/api";
import { hostedPage } from "../lib/hosted-scope";
import { queryKeys } from "../lib/query-keys";
import { isRoutineTarget } from "../lib/routine-targets";
import { RoutineEditor, routineAgents, routineLabels, routineTime, scheduleLabel, ScheduleSwitch } from "./routine-editor";
import { outcomes, RoutineRuns, routinesPath } from "./routine-runs";
import { useAppToast } from "./ui/toast";
import { ErrorNotice } from "./ui/error-notice";
import { AdministrationState, useWorkspacePageData, WorkspaceSettingsLayout } from "./workspace-settings-page";

interface Scope { workspaceId: string; identityId: string }

function runAge(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

function RoutineRow({ routine, target, edit, now, ...scope }: Scope & {
  now: number;
  routine: LocalRoutine; target?: ConversationMetadata; edit(): void;
}) {
  const { showToast } = useAppToast();
  const client = useQueryClient();
  const agent = target?.participants.find(p => p.id === routine.agentIdentityId);
  const action = useMutation({
    mutationFn: (action: "turn_on" | "turn_off" | "run_now") =>
      localControl.changeRoutine(scope.workspaceId, routine.id, action === "run_now"
        ? { action, expectedRevision: routine.revision, requestId: crypto.randomUUID() }
        : { action, expectedRevision: routine.revision }),
    onSuccess: result => {
      if (!result) return;
      const { label, detail } = outcomes[result.outcome];
      showToast({ message: result.outcome === "running" ? "Task started" : detail ? `${label} · ${detail}` : label });
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.routines(scope.workspaceId, scope.identityId) }),
  });
  const { paused, lastRun } = routine;
  const status = lastRun && outcomes[lastRun.outcome];
  const runnable = !routine.ended && !!agent && routine.kind === "prompt";
  const showNext = !paused && !routine.ended && (routine.endsAtMs == null || routine.nextDueAtMs < routine.endsAtMs);
  return <article aria-label={routine.name} className="rounded-lg border border-[var(--border)] bg-[var(--panel)]">
    <div className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="break-words text-base font-semibold [overflow-wrap:anywhere]">{routine.name}</h3>
        <div className="ml-auto">{routine.ended ? "Ended" : <ScheduleSwitch on={!paused} disabled={action.isPending || (paused && !runnable)}
          toggle={() => action.mutate(paused ? "turn_on" : "turn_off")} />}</div>
      </div>
      <p className="mt-1 break-words text-sm text-[var(--muted)]">
        {routine.mode === "background" && "Background task · "}
        {routine.kind !== "prompt" && `${routineLabels[routine.kind]} · `}
        {agent && target ? <>{agent.displayName ?? agent.handle ?? agent.id} in <Link className="underline underline-offset-2"
          to="/app/workspaces/$workspaceId/conversations/$conversationId"
          params={{ workspaceId: scope.workspaceId, conversationId: target.id }}>{target.name}</Link></> : "Destination unavailable"}
      </p>
      <p className="mt-3 flex items-center gap-2 text-sm">
        <CalendarClock aria-hidden className="size-4 shrink-0 text-[var(--accent)]" />
        <span>{scheduleLabel(routine)}
          {showNext && <span className="text-[var(--muted)]"> · Next {routineTime.format(routine.nextDueAtMs)}</span>}
          {routine.endsAtMs != null && <span className="text-[var(--muted)]"> · {routine.ended ? "Ended" : "Ends"} {routineTime.format(routine.endsAtMs)}</span>}
        </span>
      </p>
      <p className="mt-1 pl-6 text-xs text-[var(--muted)]">
        {lastRun && status ? <>
          Last run <time dateTime={new Date(lastRun.observedAtMs).toISOString()} title={routineTime.format(lastRun.observedAtMs)}>{runAge(now - lastRun.observedAtMs)}</time>
          {" · "}{status.label}{status.detail && ` · ${status.detail}`}
        </> : "No runs yet"}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className="button-secondary" disabled={action.isPending || !runnable} onClick={() => action.mutate("run_now")}>
          <Play aria-hidden className="size-3.5" />Run now
        </button>
        <button type="button" className="button-secondary" disabled={action.isPending} onClick={edit}><Pencil aria-hidden className="size-3.5" />Edit</button>
        <Link to={routinesPath} params={{ workspaceId: scope.workspaceId }} search={{ runs: routine.id }}
          className="inline-flex min-h-8 items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)] sm:ml-auto">
          <History aria-hidden className="size-3.5" />View runs
        </Link>
      </div>
      {action.error && <ErrorNotice className="mt-3" onDismiss={action.reset}>{action.error.message}</ErrorNotice>}
    </div>
  </article>;
}

function RoutineList({ workspaceAgents, ...scope }: Scope & { workspaceAgents: Participant[] }) {
  const { workspaceId, identityId } = scope;
  const { runs } = useSearch({ from: routinesPath });
  const showRuns = !!runs;
  const client = useQueryClient();
  const [editor, setEditor] = useState<LocalRoutine | "new">();
  const queryKey = queryKeys.routines(workspaceId, identityId);
  const routines = useQuery({ queryKey, queryFn: () => localControl.listRoutines(workspaceId),
    retry: false, gcTime: 0,
    refetchInterval: query => query.state.data?.some(r => r.lastRun?.outcome === "running") ? 2_000 : 15_000 });
  const parents = useQuery({ queryKey: queryKeys.workspaceConversations(workspaceId),
    queryFn: () => conversations.listWorkspaceConversations(workspaceId), enabled: !showRuns });
  if (routines.error || (!showRuns && parents.error)) return <p role="alert" className="text-sm">Couldn’t load routines. <button className="underline" onClick={() => {
    void routines.refetch(); if (!showRuns) void parents.refetch();
  }}>Try again</button></p>;
  if (routines.isPending || (!showRuns && parents.isPending)) return <p role="status">Loading routines…</p>;
  const targets = (parents.data ?? []).filter(c => isRoutineTarget(c, identityId));
  const tab = (active: boolean) => `inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium ${active
    ? "border-[var(--accent)] text-[var(--accent)]" : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"}`;
  return <div className="space-y-4">
    <nav aria-label="Routine views" className="flex gap-1 border-b border-[var(--border)]">
      <Link to={routinesPath} params={{ workspaceId }} search={{}} className={tab(!showRuns)} activeOptions={{ exact: true }}>
        <CalendarClock aria-hidden className="size-4" />Your routines
      </Link>
      <Link to={routinesPath} params={{ workspaceId }} search={{ runs: "all" }} aria-current={showRuns ? "page" : undefined} className={tab(showRuns)}>
        <History aria-hidden className="size-4" />Runs
      </Link>
    </nav>
    {showRuns ? <RoutineRuns {...scope} routines={routines.data} routineId={runs === "all" ? undefined : runs} /> :
      <section aria-label="Your routines" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[var(--muted)]">On follows the schedule. Run now runs once, even when off.</p>
          <button type="button" className="button-primary" disabled={!workspaceAgents.length} onClick={() => setEditor("new")}><Plus aria-hidden className="size-4" />Create routine</button>
        </div>
        {!workspaceAgents.length && <p className="text-sm text-[var(--warning)]">Add an active agent to this workspace to create a routine.</p>}
        {!routines.data.length && <div className="rounded-lg border border-dashed border-[var(--border)] px-5 py-12 text-center">
          <CalendarClock aria-hidden className="mx-auto mb-3 size-7 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold">No routines yet</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">Choose an agent, write a prompt, then set a schedule.</p>
        </div>}
        {routines.data.map(routine => <RoutineRow key={routine.id} {...scope} routine={routine} now={routines.dataUpdatedAt}
          target={targets.find(c => c.id === routine.conversationId)} edit={() => setEditor(routine)} />)}
        <p className="text-xs leading-5 text-[var(--muted)]">Next runs and end times shown in {routineTime.resolvedOptions().timeZone}. Crew skips busy or unavailable agents. Only the latest missed run is attempted on restart.</p>
        {editor && <RoutineEditor workspaceId={workspaceId} identityId={identityId} routine={editor === "new" ? undefined : editor} targets={targets} workspaceAgents={workspaceAgents}
          close={() => setEditor(undefined)} onSaved={() => client.invalidateQueries({ queryKey })} />}
      </section>}
  </div>;
}

export function RoutinesPage() {
  const data = useWorkspacePageData();
  const identityId = data.session.data?.identityId;
  const workspaceAgents = routineAgents(data.participants);
  return <WorkspaceSettingsLayout>
    {hostedPage() ? <p>Routines are available in local Crew.</p> :
      <AdministrationState pending={data.pending} error={data.error} canAdminister={data.canAdminister}>
        {identityId && <RoutineList key={`${data.workspaceId}:${identityId}`} workspaceId={data.workspaceId} identityId={identityId} workspaceAgents={workspaceAgents} />}
      </AdministrationState>}
  </WorkspaceSettingsLayout>;
}
