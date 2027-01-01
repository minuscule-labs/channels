import type { LocalRoutine, RoutineRun } from "@minu/channels-control/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, CircleAlert, CircleCheck, CircleMinus, History } from "lucide-react";
import { localControl } from "../lib/api";
import { queryKeys } from "../lib/query-keys";
import { routineTime } from "./routine-editor";

export const routinesPath = "/app/workspaces/$workspaceId/settings/routines";

export const outcomes: Record<RoutineRun["outcome"], { label: string; detail?: string }> = {
  sent: { label: "Prompt sent" },
  running: { label: "Running" },
  quiet: { label: "No update" },
  reported: { label: "Update posted" },
  dry_run: { label: "Dry run recorded" },
  delivery_unknown: { label: "Delivery unconfirmed", detail: "Check the conversation before running again." },
  failed: { label: "Run failed" },
  canceled: { label: "Canceled before sending" },
  agent_busy: { label: "Skipped", detail: "Agent busy" },
  agent_unavailable: { label: "Skipped", detail: "Agent unavailable" },
  agent_muted: { label: "Skipped", detail: "Agent muted" },
  conversation_inactive: { label: "Skipped", detail: "Conversation snoozed or settled" },
  access_revoked: { label: "Turned off", detail: "Access changed" },
};

const runClock = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const runDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function Outcome({ outcome }: Pick<RoutineRun, "outcome">) {
  const { label, detail } = outcomes[outcome];
  return <div>
    <span className="inline-flex items-center gap-1.5 font-medium">
      {outcome === "sent" || outcome === "reported" ? <CircleCheck aria-hidden className="size-4 shrink-0 text-[var(--success)]" />
        : outcome === "failed" || outcome === "delivery_unknown" || outcome === "access_revoked"
          ? <CircleAlert aria-hidden className="size-4 shrink-0 text-[var(--danger)]" />
          : <CircleMinus aria-hidden className="size-4 shrink-0 text-[var(--muted)]" />}
      {label}
    </span>
    {detail && <p className="mt-0.5 text-xs text-[var(--muted)]">{detail}</p>}
  </div>;
}

export function RoutineRuns({ workspaceId, identityId, routines, routineId }: {
  workspaceId: string; identityId: string; routines: LocalRoutine[]; routineId?: string;
}) {
  const navigate = useNavigate({ from: routinesPath });
  const byId = new Map(routines.map(r => [r.id, r]));
  const unavailable = routineId !== undefined && !byId.has(routineId);
  const history = useQuery({
    queryKey: [...queryKeys.routines(workspaceId, identityId), "runs", routineId ?? null],
    queryFn: () => localControl.routineHistory(workspaceId, routineId),
    enabled: !unavailable, retry: false, refetchInterval: 15_000, gcTime: 0,
  });
  return <section aria-label="Run history" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-[var(--muted)]">Latest 50 runs · {routineTime.resolvedOptions().timeZone}</p>
      <select aria-label="Filter by routine" className="settings-input min-w-0 max-w-full sm:max-w-60" value={routineId ?? ""}
        onChange={event => void navigate({ search: { runs: event.target.value || "all" } })}>
        <option value="">All routines</option>
        {unavailable && <option value={routineId}>Unavailable routine</option>}
        {routines.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
    </div>
    {unavailable ? <p role="status">This routine is no longer available. Select another routine to see its runs.</p>
      : history.isError ? <p role="alert">Run history unavailable. <button className="underline" onClick={() => void history.refetch()}>Retry</button></p>
      : history.isPending ? <p role="status">Loading runs…</p>
      : !history.data.length ? <div className="rounded-lg border border-dashed border-[var(--border)] px-5 py-12 text-center">
        <History aria-hidden className="mx-auto mb-3 size-7 text-[var(--accent)]" />
        <h2 className="text-sm font-semibold">No runs yet</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">Scheduled and manual runs will appear here.</p>
      </div>
      : <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)]">
        <table aria-label="Recent runs" className="block w-full table-fixed text-left text-sm lg:table">
          <thead className="sr-only bg-[var(--panel-muted)] text-xs text-[var(--muted)] lg:not-sr-only">
            <tr>{["Routine", "Run time", "Trigger", "Outcome"].map(heading =>
              <th key={heading} scope="col" className="border-b border-[var(--border)] px-4 py-3 font-medium">{heading}</th>)}</tr>
          </thead>
          <tbody className="block divide-y divide-[var(--border)] lg:table-row-group">
            {history.data.map(run => {
              const routine = byId.get(run.routineId);
              return <tr key={run.id} className="grid grid-cols-2 items-start gap-3 p-4 lg:table-row lg:[&>td]:px-4 lg:[&>td]:py-3.5">
                <td className="min-w-0 align-top">
                  {routine ? <Link className="inline-flex max-w-full items-start gap-1 font-semibold [overflow-wrap:anywhere] hover:text-[var(--accent)]"
                    to="/app/workspaces/$workspaceId/conversations/$conversationId"
                    params={{ workspaceId, conversationId: routine.conversationId }} title="Open conversation">
                    {routine.name}<ArrowUpRight aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--muted)]" />
                  </Link> : "Unavailable routine"}
                  <p className="mt-0.5 text-xs text-[var(--muted)]">Revision {run.revision}</p>
                </td>
                <td className="align-top tabular-nums">
                  <time dateTime={new Date(run.observedAtMs).toISOString()}>{runClock.format(run.observedAtMs)}
                    <span className="mt-0.5 block text-xs text-[var(--muted)]">{runDate.format(run.observedAtMs)}</span>
                  </time>
                </td>
                <td className="align-top">
                  {run.dueAtMs === null ? "Manual" : <>Scheduled
                    <p className="mt-0.5 text-xs text-[var(--muted)]">Due {routineTime.format(run.dueAtMs)}</p></>}
                  {run.skippedCount > 0 && <p className="text-xs text-[var(--muted)]">{run.skippedCount} earlier skipped</p>}
                </td>
                <td className="align-top"><Outcome outcome={run.outcome} /></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
  </section>;
}
