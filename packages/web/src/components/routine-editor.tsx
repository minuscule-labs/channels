import type { LocalRoutine, RoutineSchedule } from "@minu/channels-control/contracts";
import { calendarEnd, calendarStart, repeatPattern, routineSchedule, sameSchedule, wallTime, weekdays, workweek } from "@minu/channels-control/routine-calendar";
import { createResourceId } from "@minu/channels-core/ids";
import type { ConversationMetadata, Participant } from "@minu/channels-core/types";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, X } from "lucide-react";
import { useState } from "react";
import { localControl } from "../lib/api";
import { cacheConversationMetadata } from "../lib/conversation-folders";
import { queryKeys } from "../lib/query-keys";
import { isRoutineTarget } from "../lib/routine-targets";
import { RoutineConversationPicker } from "./routine-conversation-picker";
import { ErrorNotice } from "./ui/error-notice";
import { useWorkspaceParticipants, type WorkspaceParticipant } from "./workspace-participants";

export const routineLabels = { prompt: "Prompt", playbook: "Playbook instructions", workflow: "Workflow reference" };
export const routineTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function ScheduleSwitch({ on, disabled, toggle }: { on: boolean; disabled?: boolean; toggle(): void }) {
  return <button type="button" role="switch" aria-label="Schedule" aria-checked={on} disabled={disabled} onClick={toggle}
    className="inline-flex min-h-8 items-center gap-2 text-sm font-medium disabled:opacity-50">
    <span className={`flex h-5 w-9 items-center rounded-full p-0.5 ${on ? "bg-[var(--accent)]" : "bg-[var(--muted)]"}`}>
      <span className={`size-4 rounded-full bg-white shadow-sm transition-transform ${on ? "translate-x-4" : ""}`} />
    </span>
    {on ? "On" : "Off"}
  </button>;
}

function localInput(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const repeats = { interval: "Interval", daily: "Daily", weekdays: "Weekdays", weekly: "Weekly", monthly: "Monthly" };
const dayNames = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };
const localZone = routineTime.resolvedOptions().timeZone;
const zones = Intl.supportedValuesOf("timeZone");

export function scheduleLabel(routine: LocalRoutine) {
  const pattern = repeatPattern(routine.rrule);
  if (pattern.kind === "interval") return pattern.minutes === 1 ? "Every minute" : `Every ${pattern.minutes} minutes`;
  const start = wallTime(routine.firstDueAtMs, routine.tzid);
  const label = pattern.kind === "monthly" ? `Monthly on day ${Number(start.slice(8, 10))}`
    : pattern.kind === "daily" ? "Daily" : routine.rrule === workweek ? "Weekdays"
    : pattern.days.map(day => dayNames[day]).join(", ");
  return `${label} at ${start.slice(11)} ${routine.tzid}`;
}

function preview(start: string, end: string, rrule: string, zone: string, routine?: LocalRoutine) {
  try {
    const elapsed = repeatPattern(rrule).kind === "interval";
    const tzid = elapsed ? "UTC" : zone;
    // Preserve sub-minute precision and the original side of a repeated hour on interval edits.
    const unchanged = routine && repeatPattern(routine.rrule).kind === "interval" && start === localInput(routine.firstDueAtMs);
    const firstDueAtMs = elapsed ? (unchanged ? routine.firstDueAtMs : Date.parse(start)) : calendarStart(start, tzid, rrule);
    if (elapsed && localInput(firstDueAtMs) !== start) return undefined;
    const schedule: RoutineSchedule = { firstDueAtMs, rrule, tzid };
    const calculator = routineSchedule(schedule);
    const now = Date.now();
    const endZone = elapsed ? localZone : tzid;
    const originalEnd = routine?.endsAtMs;
    const endsAtMs = !end ? null : originalEnd != null && wallTime(originalEnd, endZone) === end
      ? originalEnd : calendarEnd(end, endZone);
    if (endsAtMs !== null && endsAtMs <= Math.max(firstDueAtMs, now)) return undefined;
    const next = calculator.next(now);
    const first = routine && sameSchedule(schedule, routine) ? Math.max(next, routine.nextDueAtMs) : next;
    const format = elapsed ? routineTime : new Intl.DateTimeFormat(undefined, { timeZone: tzid, dateStyle: "medium", timeStyle: "short" });
    const upcoming = [first, calculator.next(first)].filter(ms => endsAtMs === null || ms < endsAtMs);
    return { schedule: { ...schedule, endsAtMs }, immediate: !routine && firstDueAtMs <= now, upcoming, format };
  } catch { return undefined; }
}

export function routineAgents(participants: WorkspaceParticipant[]) {
  return participants
    .filter(({ member, identity }) => member.status === "active" && identity.status === "active" && identity.type === "agent")
    .map(({ member, identity }) => ({ ...identity, handle: member.mentionHandle }));
}

export function ConversationRoutineEditor({ workspaceId, identityId, conversations, ...props }: {
  workspaceId: string; identityId: string; conversations: ConversationMetadata[]; initialConversationId: string;
  close(): void; onCloseAutoFocus(event: Event): void;
}) {
  const client = useQueryClient();
  const data = useWorkspaceParticipants(workspaceId, true);
  if (data.pending) return <span role="status">Loading routine…</span>;
  if (data.error || !data.canAdminister || data.session.data?.identityId !== identityId) {
    return <ErrorNotice onDismiss={props.close}>Couldn’t load routine destinations.</ErrorNotice>;
  }
  return <RoutineEditor {...props} workspaceId={workspaceId} workspaceAgents={routineAgents(data.participants)}
    targets={conversations.filter(c => isRoutineTarget(c, identityId))}
    onSaved={() => client.invalidateQueries({ queryKey: queryKeys.routines(workspaceId, identityId) })} />;
}

export function RoutineEditor({ workspaceId, targets, workspaceAgents, routine, initialConversationId, onSaved, close, onCloseAutoFocus }: {
  workspaceId: string; targets: ConversationMetadata[]; workspaceAgents: Participant[]; routine?: LocalRoutine;
  initialConversationId?: string; onCloseAutoFocus?(event: Event): void;
  onSaved(): Promise<void>; close(): void;
}) {
  const client = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const [draftId] = useState(() => createResourceId("conversation"));
  const [name, setName] = useState(routine?.name ?? "");
  const [paused, setPaused] = useState(!!(routine?.paused || routine?.ended));
  // Preserve the type of drafts saved before the editor was simplified.
  const kind = routine?.kind ?? "prompt";
  const [instructions, setInstructions] = useState(routine?.instructions ?? "");
  const [conversationId, setConversationId] = useState(routine?.conversationId ?? initialConversationId ?? "");
  const destinationFixed = !!routine || conversationId === draftId;
  function agentsFor(id: string) {
    if (!id) return workspaceAgents;
    const target = targets.find(c => c.id === id);
    return workspaceAgents.filter(agent => target?.participants.some(p => p.id === agent.id && p.status === "active"));
  }
  const agents = agentsFor(conversationId);
  const [agentIdentityId, setAgent] = useState(routine?.agentIdentityId ?? (agents.length === 1 ? agents[0].id : ""));
  const pattern = routine && repeatPattern(routine.rrule);
  const calendar = routine && pattern?.kind !== "interval" ? routine : undefined;
  const [start, setStart] = useState(() => calendar ? wallTime(calendar.firstDueAtMs, calendar.tzid)
    : localInput(routine?.firstDueAtMs ?? Date.now() + 15 * 60_000));
  const [end, setEnd] = useState(() => routine?.endsAtMs == null ? "" : wallTime(routine.endsAtMs, calendar?.tzid ?? localZone));
  const [repeat, setRepeat] = useState<keyof typeof repeats>(routine?.rrule === workweek ? "weekdays" : pattern?.kind ?? "interval");
  const [zone, setZone] = useState(calendar?.tzid ?? localZone);
  const [days, setDays] = useState(() => pattern?.kind === "weekly" ? pattern.days : []);
  const [minutes, setMinutes] = useState(String(pattern?.kind === "interval" ? pattern.minutes : 15));
  const [deleting, setDeleting] = useState(false);
  const rrule = repeat === "interval" ? `FREQ=MINUTELY;INTERVAL=${Number(minutes)}`
    : repeat === "weekly" ? `FREQ=WEEKLY;BYDAY=${weekdays.filter(day => days.includes(day)).join(",")}`
    : repeat === "weekdays" ? workweek : repeat === "monthly" ? "FREQ=MONTHLY" : "FREQ=DAILY";
  const times = preview(start, end, rrule, zone, routine);
  const valid = times && name.trim() && instructions.trim() && agents.some(agent => agent.id === agentIdentityId);
  const save = useMutation({
    mutationFn: async () => {
      if (routine && deleting) {
        return localControl.changeRoutine(workspaceId, routine.id, { action: "delete", expectedRevision: routine.revision });
      }
      if (!times) throw new Error("Invalid schedule");
      const definition = { name, kind, instructions, ...times.schedule };
      if (routine) {
        await localControl.changeRoutine(workspaceId, routine.id, { action: "edit", expectedRevision: routine.revision, definition });
      } else {
        let targetId = conversationId;
        if (!targetId) {
          // Keep the same ID across lost responses and reuse the conversation if saving the routine fails.
          const created = await localControl.createConversationWithSetup(workspaceId, {
            id: draftId, name: name.trim(), participants: [{ identityId: agentIdentityId }],
          });
          targetId = created.id;
          cacheConversationMetadata(client, created);
          setConversationId(created.id);
          void client.invalidateQueries({ queryKey: queryKeys.workspaceConversations(workspaceId), exact: true });
        }
        await localControl.createRoutine(workspaceId, { ...definition, requestId, conversationId: targetId, agentIdentityId, paused });
      }
    },
    onSuccess: async () => { await onSaved(); close(); },
    onError: () => { void onSaved(); },
  });
  const title = deleting ? "Delete routine" : routine ? "Edit routine" : "Create routine";
  return <Dialog.Root open onOpenChange={open => { if (!open && !save.isPending) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/55" />
      <Dialog.Content onCloseAutoFocus={onCloseAutoFocus} onEscapeKeyDown={event => {
        // Radix handles Escape during capture, before the open combobox can dismiss its list.
        if (event.target instanceof Element && event.target.matches('[role="combobox"][aria-expanded="true"]')) event.preventDefault();
      }} className="minu-scroll fixed left-1/2 top-1/2 z-[71] max-h-[calc(100dvh-2rem)] w-[min(37rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 text-sm shadow-2xl">
        <div className="flex items-center justify-between">
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Close disabled={save.isPending} aria-label="Close editor" className="icon-button"><X className="size-4" /></Dialog.Close>
        </div>
        <Dialog.Description className="mt-1 mb-5 break-words text-[var(--muted)]">
          {deleting ? `Delete “${routine?.name}” and its run history? Messages stay in the conversation.`
            : kind !== "prompt" ? "This saved draft cannot run yet."
            : "Each run posts the prompt under your name, addressed to the agent. Everyone in the conversation can read it."}
        </Dialog.Description>
        <form onSubmit={event => { event.preventDefault(); if (!save.isPending && (deleting || valid)) save.mutate(); }}>
          {!deleting && <fieldset className="grid min-w-0 gap-4" disabled={save.isPending}>
            <label>Name<input required maxLength={100} className="settings-input mt-1" placeholder="Daily project review" value={name} onChange={e => setName(e.target.value)} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              {destinationFixed ? <label className="min-w-0">Conversation<select disabled className="settings-input mt-1" value={conversationId}>
                <option value={conversationId}>{targets.find(c => c.id === conversationId)?.name ?? "Unavailable"}</option>
              </select></label> : <RoutineConversationPicker workspaceId={workspaceId} targets={targets} value={conversationId} onChange={id => {
                setConversationId(id);
                const available = agentsFor(id);
                setAgent(available.length === 1 ? available[0].id : "");
              }} />}
              <label className="min-w-0">Agent<select required disabled={destinationFixed} className="settings-input mt-1" value={agentIdentityId} onChange={e => setAgent(e.target.value)}>
                <option value="">Choose an agent</option>
                {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.displayName ?? agent.handle ?? agent.id}</option>)}
              </select></label>
            </div>
            {!conversationId && <p className="text-xs text-[var(--muted)]">Crew creates one conversation named after this routine. Open it and start the agent before the first run.</p>}
            {conversationId === draftId && !save.isPending && <p role="status">The conversation was created. Retrying will use it again.</p>}
            {destinationFixed && !agents.some(agent => agent.id === agentIdentityId) && <p role="alert">The destination is no longer available. Restore participation to edit this routine.</p>}
            <label>{routineLabels[kind]}
              <textarea className="settings-input mt-1 resize-y" rows={3} maxLength={16_000} required value={instructions}
                placeholder={kind === "prompt" ? "Summarize yesterday’s discussion and flag open questions." : undefined}
                onChange={e => setInstructions(e.target.value)} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="min-w-0">Starts<input className="settings-input mt-1" type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
              <label className="min-w-0">Ends (optional)<input className="settings-input mt-1" type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} /></label>
            </div>
            <label>Repeat<select className="settings-input mt-1" value={repeat} onChange={e => {
                if (e.target.value === "weekly" && !days.length && start) {
                  const day = new Date(`${start.slice(0, 10)}T00:00Z`).getUTCDay();
                  setDays([weekdays[(day + 6) % 7]]);
                }
                setRepeat(e.target.value as keyof typeof repeats);
              }}>
                {Object.entries(repeats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
            {repeat === "weekly" && <fieldset className="flex flex-wrap gap-3">
              <legend className="sr-only">Repeat on</legend>
              {weekdays.map(day => <label className="flex items-center gap-1" key={day}>
                <input type="checkbox" checked={days.includes(day)} onChange={e => setDays(e.target.checked
                  ? [...days, day] : days.filter(item => item !== day))} />{dayNames[day]}
              </label>)}
            </fieldset>}
            {repeat === "interval" ? <label>Every (minutes)<input className="settings-input mt-1" required type="number" min="1" step="1" value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
              : <label>Time zone<select className="settings-input mt-1" value={zone} onChange={e => setZone(e.target.value)}>
                {[...new Set([localZone, "UTC", ...zones, zone])].map(id => <option key={id} value={id}>{id}</option>)}
              </select></label>}
            <div className="flex items-center gap-3 rounded-lg bg-[var(--panel-muted)] p-3 text-xs leading-5" aria-live="polite">
              <CalendarClock aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--accent)]" />
              {times ? <div>
                <p className="font-medium">{paused ? "Schedule when on" : "Upcoming runs"} · {times.format.resolvedOptions().timeZone}</p>
                <p className="text-[var(--muted)]">{!paused && times.immediate && (times.upcoming.length ? "One catch-up run, then " : "One catch-up run")}
                  {times.upcoming.map(ms => times.format.format(ms)).join(" · ") || ((paused || !times.immediate) && "No upcoming runs")}</p>
              </div> : <span>{repeat === "weekly" && !days.length ? "Select a day." : "Choose a valid schedule and time range."}</span>}
              {!routine && <div className="ml-auto"><ScheduleSwitch on={!paused} toggle={() => setPaused(!paused)} /></div>}
            </div>
          </fieldset>}
          {save.error && <ErrorNotice className="mt-3" onDismiss={save.reset}>{save.error.message}</ErrorNotice>}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            {routine && !deleting && <button type="button" className="mr-auto text-xs font-medium text-[var(--danger)]" disabled={save.isPending} onClick={() => { save.reset(); setDeleting(true); }}>Delete routine</button>}
            <button type="button" className="button-secondary" disabled={save.isPending} onClick={() => deleting ? setDeleting(false) : close()}>Cancel</button>
            <button type="submit" className="button-primary" disabled={save.isPending || (!deleting && !valid)}>
              {deleting ? "Confirm deletion" : routine ? "Save changes" : "Create routine"}
            </button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
