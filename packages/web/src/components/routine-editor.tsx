import type { LocalRoutine, RoutineSchedule } from "@minu/channels-control/contracts";
import { calendarEnd, calendarStart, repeatPattern, routineSchedule, sameSchedule, wallTime, weekdays, workweek } from "@minu/channels-control/routine-calendar";
import { createResourceId } from "@minu/channels-core/ids";
import type { ConversationMetadata, Participant } from "@minu/channels-core/types";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, X } from "lucide-react";
import { useState } from "react";
import { agentProfileLabel } from "../lib/agent-profile";
import { conversations, localControl } from "../lib/api";
import { cacheConversationMetadata } from "../lib/conversation-folders";
import { queryKeys } from "../lib/query-keys";
import { isRoutineTarget } from "../lib/routine-targets";
import { RoutineConversationPicker, RoutinePicker } from "./routine-conversation-picker";
import { routineTime } from "./routine-runs";
import { ErrorNotice } from "./ui/error-notice";
import { useWorkspaceParticipants, type WorkspaceParticipant } from "./workspace-participants";

export const routineLabels = { prompt: "Instructions", playbook: "Playbook instructions", workflow: "Workflow reference" };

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

const defaultIntervalMinutes = 10;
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
  return <RoutineEditor {...props} workspaceId={workspaceId} identityId={identityId} workspaceAgents={routineAgents(data.participants)}
    targets={conversations.filter(c => isRoutineTarget(c, identityId))}
    onSaved={() => client.invalidateQueries({ queryKey: queryKeys.routines(workspaceId, identityId) })} />;
}

function RoutineAgentPicker({ workspaceId, identityId, target, agents, value, onChange, disabled }: {
  workspaceId: string; identityId: string; target?: ConversationMetadata; agents: Participant[];
  value: string; onChange(id: string): void; disabled: boolean;
}) {
  const conversationId = target?.id ?? "";
  const participating = new Set(target?.participants.map(p => p.id));
  const profiles = useQuery({
    queryKey: queryKeys.localConversationAgentProfiles(conversationId, identityId),
    queryFn: ({ signal }) => localControl.conversationAgentProfiles(conversationId, signal),
    enabled: !!conversationId, retry: false, staleTime: 60_000,
  });
  const workspace = useQuery({
    queryKey: queryKeys.workspaceConfiguration(workspaceId),
    queryFn: () => localControl.getWorkspaceConfiguration(workspaceId),
    enabled: agents.some(agent => !participating.has(agent.id)), retry: false,
  });
  const options = agents.map(({ id, displayName, handle }) => {
    const config = workspace.data?.agents.find(agent => agent.identityId === id);
    const query = participating.has(id) ? profiles : workspace;
    const profile = participating.has(id) ? profiles.data?.agents.find(agent => agent.identityId === id)
      : config?.configured ? { saved: config } : undefined;
    return { id, label: displayName ?? handle ?? id,
      detail: query.isPending ? "Loading model and effort…" : agentProfileLabel(query.isError ? undefined : profile) };
  });
  return <RoutinePicker label="Agent" options={options} value={value} onChange={onChange} disabled={disabled} />;
}

export function RoutineEditor({ workspaceId, identityId, targets, workspaceAgents, routine, initialConversationId, onSaved, close, onCloseAutoFocus }: {
  workspaceId: string; identityId: string; targets: ConversationMetadata[]; workspaceAgents: Participant[]; routine?: LocalRoutine;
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
  const target = targets.find(c => c.id === conversationId);
  const participants = agentsFor(conversationId);
  // The roster API replaces the whole list. Never reactivate or drop disabled participants here.
  const agents = destinationFixed || !target || target.participants.some(p => p.status !== "active")
    ? participants : workspaceAgents;
  const [agentIdentityId, setAgent] = useState(routine?.agentIdentityId ?? (participants.length === 1 ? participants[0].id : ""));
  const addedAgent = target && !participants.some(p => p.id === agentIdentityId)
    ? agents.find(a => a.id === agentIdentityId) : undefined;
  const pattern = routine && repeatPattern(routine.rrule);
  const calendar = routine && pattern?.kind !== "interval" ? routine : undefined;
  const [start, setStart] = useState(() => calendar ? wallTime(calendar.firstDueAtMs, calendar.tzid)
    : localInput(routine?.firstDueAtMs ?? Date.now() + defaultIntervalMinutes * 60_000));
  const [end, setEnd] = useState(() => routine?.endsAtMs == null ? "" : wallTime(routine.endsAtMs, calendar?.tzid ?? localZone));
  const [repeat, setRepeat] = useState<keyof typeof repeats>(routine?.rrule === workweek ? "weekdays" : pattern?.kind ?? "interval");
  const [zone, setZone] = useState(calendar?.tzid ?? localZone);
  const [days, setDays] = useState(() => pattern?.kind === "weekly" ? pattern.days : []);
  const [minutes, setMinutes] = useState(String(pattern?.kind === "interval" ? pattern.minutes : defaultIntervalMinutes));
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
        } else if (target && addedAgent) {
          const updated = await conversations.updateConversationParticipants(target.id, {
            actorIdentityId: identityId, expectedRosterRevision: target.rosterRevision,
            participantIds: [...target.participants.map(p => p.id), addedAgent.id],
          });
          cacheConversationMetadata(client, updated);
          void client.invalidateQueries({ queryKey: queryKeys.localConversationAgents(target.id) });
          void client.invalidateQueries({ queryKey: queryKeys.localConversationAgentProfiles(target.id, identityId) });
        }
        try {
          await localControl.createRoutine(workspaceId, { ...definition, requestId, conversationId: targetId, agentIdentityId, paused });
        } catch (error) {
          if (addedAgent) throw new Error("The agent joined the conversation, but Crew couldn’t confirm the routine was saved. Check your routines before retrying.");
          throw error;
        }
      }
    },
    onSuccess: async () => {
      void client.invalidateQueries({ queryKey: queryKeys.workspaceActivity(workspaceId, identityId) });
      await onSaved();
      close();
    },
    onError: () => { void onSaved(); },
  });
  const title = deleting ? "Delete routine" : routine ? "Edit routine" : "Create routine";
  const description = deleting ? `Delete “${routine?.name}” and its run history? Messages stay in the conversation.`
    : kind !== "prompt" ? "This saved draft cannot run yet." : undefined;
  return <Dialog.Root open onOpenChange={open => { if (!open && !save.isPending) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/55" />
      <Dialog.Content {...(!description ? { "aria-describedby": undefined } : {})} onCloseAutoFocus={onCloseAutoFocus} onEscapeKeyDown={event => {
        // Radix handles Escape during capture, before the open combobox can dismiss its list.
        if (event.target instanceof Element && event.target.matches('[role="combobox"][aria-expanded="true"]')) event.preventDefault();
      }} className="minu-scroll fixed left-1/2 top-1/2 z-[71] max-h-[calc(100dvh-2rem)] w-[min(37rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 text-sm shadow-2xl">
        <div className="flex items-center justify-between">
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Close disabled={save.isPending} aria-label="Close editor" className="header-icon-button -my-1 -mr-2"><X aria-hidden="true" /></Dialog.Close>
        </div>
        {description && <Dialog.Description className="mt-1 break-words text-[var(--muted)]">{description}</Dialog.Description>}
        <form className="mt-3" onSubmit={event => { event.preventDefault(); if (!save.isPending && (deleting || valid)) save.mutate(); }}>
          {!deleting && <fieldset className="grid min-w-0 gap-3 [@media(max-height:760px)]:gap-2" disabled={save.isPending}>
            <label>Name<input autoFocus required maxLength={100} className="settings-input mt-1" placeholder="Daily project review" value={name} onChange={e => setName(e.target.value)} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              {destinationFixed ? <label className="min-w-0">Conversation<select disabled className="settings-input mt-1" value={conversationId}>
                <option value={conversationId}>{targets.find(c => c.id === conversationId)?.name ?? "Unavailable"}</option>
              </select></label> : <RoutineConversationPicker workspaceId={workspaceId} targets={targets} value={conversationId} onChange={id => {
                setConversationId(id);
                const available = agentsFor(id);
                setAgent(available.length === 1 ? available[0].id : "");
              }} />}
              <RoutineAgentPicker workspaceId={workspaceId} identityId={identityId} target={target}
                agents={agents} value={agentIdentityId} onChange={setAgent} disabled={destinationFixed} />
            </div>
            {!conversationId && <p className="text-xs text-[var(--muted)]">Crew creates a conversation named after this routine and starts the agent on the first run.</p>}
            {addedAgent && <p className="text-xs leading-5 text-[var(--muted)]">Saving adds <strong>{addedAgent.displayName ?? addedAgent.handle ?? addedAgent.id}</strong> to this conversation with access to its history.</p>}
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
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Repeat<select className="settings-input mt-1" value={repeat} onChange={e => {
                  if (e.target.value === "weekly" && !days.length && start) {
                    const day = new Date(`${start.slice(0, 10)}T00:00Z`).getUTCDay();
                    setDays([weekdays[(day + 6) % 7]]);
                  }
                  setRepeat(e.target.value as keyof typeof repeats);
                }}>
                  {Object.entries(repeats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              {repeat === "interval" ? <label>Every (minutes)<input className="settings-input mt-1" required type="number" min="1" step="1" value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
                : <label>Time zone<select className="settings-input mt-1" value={zone} onChange={e => setZone(e.target.value)}>
                  {[...new Set([localZone, "UTC", ...zones, zone])].map(id => <option key={id} value={id}>{id}</option>)}
                </select></label>}
            </div>
            {repeat === "weekly" && <fieldset className="flex flex-wrap gap-3">
              <legend className="sr-only">Repeat on</legend>
              {weekdays.map(day => <label className="flex items-center gap-1" key={day}>
                <input type="checkbox" checked={days.includes(day)} onChange={e => setDays(e.target.checked
                  ? [...days, day] : days.filter(item => item !== day))} />{dayNames[day]}
              </label>)}
            </fieldset>}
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
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {routine && !deleting && <button type="button" className="mr-auto text-xs font-medium text-[var(--danger)]" disabled={save.isPending} onClick={() => { save.reset(); setDeleting(true); }}>Delete routine</button>}
            <button type="button" className="button-secondary" disabled={save.isPending} onClick={() => deleting ? setDeleting(false) : close()}>Cancel</button>
            <button type="submit" className="button-primary" disabled={save.isPending || (!deleting && !valid)}>
              {deleting ? "Confirm deletion" : routine ? "Save changes" : addedAgent ? "Add agent and create" : "Create routine"}
            </button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
