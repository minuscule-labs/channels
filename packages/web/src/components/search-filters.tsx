import { ChevronDown, X } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { hasSearchFilters, isCalendarDate, localCalendarDate, searchWhenLabel, type MessageSearchFilterState } from "../lib/search";

export interface SearchParticipantOption { id: string; label: string; kind: "human" | "agent" | "unknown"; }
export interface SearchScopeOption { id: string; label: string; }

/** One filter control. When applied it is accent-styled with its own remove button, so it doubles as the selected chip. */
function FilterPill({ name, applied, onRemove, children }: { name: string; applied: boolean; onRemove(): void; children: ReactNode }) {
  return <span data-search-filter={name.toLowerCase()} data-applied={applied ? "" : undefined}
    className={`inline-flex h-8 max-w-full min-w-0 items-center rounded-full border text-xs ${applied
      ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]" : "border-[var(--border)] bg-[var(--panel)]"}`}>
    <label className={`relative flex h-full min-w-0 items-center gap-1 rounded-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)] has-[:disabled]:opacity-50 ${applied
      ? "pl-2.5 text-[var(--muted)]" : "px-1.5 sm:pl-2.5 sm:pr-2 hover:bg-[var(--hover)] [&_select]:absolute [&_select]:inset-0 [&_select]:w-full [&_select]:opacity-0"}`}>
      <span className="shrink-0">{name}</span>
      {!applied ? <ChevronDown className="size-3 text-[var(--muted)]" aria-hidden="true" /> : null}
      {children}
    </label>
    {applied ? <button type="button" aria-label={`Remove ${name} filter`} onClick={onRemove}
      className="mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
      <X aria-hidden="true" className="h-3.5 w-3.5" /></button> : null}
  </span>;
}

const selectClass = "h-full min-w-0 max-w-48 [field-sizing:content] cursor-pointer truncate bg-transparent pr-1 font-medium text-[var(--text)] outline-none disabled:cursor-default";

/**
 * Compact filter row above results. Choosing a value from In/From/When is an explicit action and applies immediately
 * (like the scope selector before it); a custom date range is pending until Apply. The submitted query is never changed here.
 */
export function SearchFilterRow({ state, workspaceName, scopes, participants, onApply }: {
  state: MessageSearchFilterState;
  workspaceName: string;
  scopes: readonly SearchScopeOption[];
  participants: readonly SearchParticipantOption[];
  onApply(next: MessageSearchFilterState): void;
}) {
  const custom = Boolean(state.start || state.end);
  const [editingRange, setEditingRange] = useState(false);
  const [draft, setDraft] = useState({ start: state.start ?? "", end: state.end ?? "" });
  // Applied range changes (Back/refresh/remove) replace any pending edit.
  useEffect(() => { setDraft({ start: state.start ?? "", end: state.end ?? "" }); setEditingRange(false); }, [state.start, state.end, state.when, state.type]);
  const rangeId = useId();
  const apply = (patch: Partial<MessageSearchFilterState>) => {
    const next = { ...state, ...patch };
    if (patch.group === "conversation") next.sort = "conversation";
    if (Object.hasOwn(patch, "sort") && !patch.sort) next.group = undefined;
    if (next.type === "titles") { next.from = next.when = next.start = next.end = next.group = undefined; }
    onApply(Object.fromEntries(Object.entries(next).filter(([, value]) => value)) as MessageSearchFilterState);
  };
  const humans = participants.filter(option => option.kind === "human"), agents = participants.filter(option => option.kind === "agent");
  const unknown = participants.filter(option => option.kind === "unknown");
  const whenValue = state.when ?? (custom ? "custom" : "");
  const today = localCalendarDate(new Date());
  const rangeError = draft.start && draft.end && draft.start > draft.end ? "The start date must be on or before the end date."
    : !draft.start && !draft.end ? "Choose a start date, an end date, or both." : undefined;
  const rangeChanged = draft.start !== (state.start ?? "") || draft.end !== (state.end ?? "");

  return <div role="group" aria-label="Search filters" className="flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
      <FilterPill name="Match" applied={Boolean(state.type)} onRemove={() => apply({ type: undefined })}>
        <select aria-label="Search content" className={selectClass} value={state.type ?? "all"} onChange={event => apply({ type: event.target.value === "all" ? undefined : event.target.value as "messages" | "titles" })}>
          <option value="all">Everything</option><option value="messages">Messages</option><option value="titles">Conversation titles</option>
        </select>
      </FilterPill>
      <FilterPill name="In" applied={Boolean(state.in)} onRemove={() => apply({ in: undefined })}>
        <select aria-label="In" className={selectClass} value={state.in ?? ""} onChange={event => apply({ in: event.target.value || undefined })}>
          <option value="">All of {workspaceName}</option>
          {scopes.map(scope => <option key={scope.id} value={scope.id}>{scope.label}</option>)}
        </select>
      </FilterPill>
      <FilterPill name="From" applied={Boolean(state.from)} onRemove={() => apply({ from: undefined })}>
        <select aria-label="From" disabled={state.type === "titles"} className={selectClass} value={state.from ?? ""} onChange={event => apply({ from: event.target.value || undefined })}>
          <option value="">All participants</option>
          {unknown.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          {humans.length ? <optgroup label="People">{humans.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</optgroup> : null}
          {agents.length ? <optgroup label="Agents">{agents.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</optgroup> : null}
        </select>
      </FilterPill>
      <FilterPill name="When" applied={Boolean(state.when || custom)} onRemove={() => apply({ when: undefined, start: undefined, end: undefined })}>
        <select aria-label="When" disabled={state.type === "titles"} className={selectClass} value={editingRange && !custom ? "custom" : whenValue}
          onChange={event => {
            const value = event.target.value;
            if (value === "custom" || value === "edit") { setEditingRange(true); return; }
            setEditingRange(false);
            apply({ when: value === "week" || value === "month" ? value : undefined, start: undefined, end: undefined });
          }}>
          <option value="">Any time</option>
          <option value="week">Past week</option>
          <option value="month">Past month</option>
          {custom ? <><option value="custom">{searchWhenLabel(state)}</option><option value="edit">Edit date range…</option></>
            : <option value="custom">Custom range…</option>}
        </select>
      </FilterPill>
      <FilterPill name="Sort" applied={Boolean(state.sort)} onRemove={() => apply({ sort: undefined })}>
        <select aria-label="Sort results" className={selectClass} value={state.sort ?? "newest"} onChange={event => apply({ sort: event.target.value === "conversation" ? "conversation" : undefined })}>
          <option value="newest">Newest</option><option value="conversation">Conversation A–Z</option>
        </select>
      </FilterPill>
      <FilterPill name="Group" applied={Boolean(state.group)} onRemove={() => apply({ group: undefined })}>
        <select aria-label="Group results" disabled={state.type === "titles"} className={selectClass} value={state.group ?? "none"} onChange={event => apply({ group: event.target.value === "conversation" ? "conversation" : undefined })}>
          <option value="none">None</option><option value="conversation">Conversation</option>
        </select>
      </FilterPill>
      {hasSearchFilters(state) ? <button type="button" className="h-8 rounded-md px-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        onClick={() => onApply({})}>Clear filters</button> : null}
    </div>
    {editingRange ? <form aria-labelledby={`${rangeId}-title`} className="flex max-w-xl flex-wrap items-end gap-2 rounded-md border border-dashed border-[var(--border)] bg-[var(--panel)] p-3 text-xs"
      onSubmit={event => { event.preventDefault(); if (!rangeError) apply({ when: undefined, start: draft.start || undefined, end: draft.end || undefined }); }}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setEditingRange(false); setDraft({ start: state.start ?? "", end: state.end ?? "" }); } }}>
      <p id={`${rangeId}-title`} className="basis-full font-medium">Date range <span className="font-normal text-[var(--muted)]">· whole days in your time zone · not applied until you choose Apply</span></p>
      <label className="flex min-w-36 flex-1 flex-col gap-1 text-[var(--muted)]">Start date
        <input type="date" className="settings-input min-h-8 py-1 text-[var(--text)]" value={draft.start} max={draft.end || today}
          onChange={event => setDraft(value => ({ ...value, start: isCalendarDate(event.target.value) ? event.target.value : "" }))} /></label>
      <label className="flex min-w-36 flex-1 flex-col gap-1 text-[var(--muted)]">End date
        <input type="date" className="settings-input min-h-8 py-1 text-[var(--text)]" value={draft.end} min={draft.start || undefined}
          onChange={event => setDraft(value => ({ ...value, end: isCalendarDate(event.target.value) ? event.target.value : "" }))} /></label>
      <div className="flex gap-2">
        <button type="submit" className="button-secondary" disabled={Boolean(rangeError) || (custom && !rangeChanged)}>Apply</button>
        <button type="button" className="button-secondary" onClick={() => { setEditingRange(false); setDraft({ start: state.start ?? "", end: state.end ?? "" }); }}>Cancel</button>
      </div>
      {rangeError && (draft.start || draft.end) ? <p role="alert" className="basis-full text-[var(--danger)]">{rangeError}</p> : null}
    </form> : null}
  </div>;
}
