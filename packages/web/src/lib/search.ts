import { foldSearchText, messageMatchesTerms, normalizeSearchTerms, MESSAGE_SEARCH_LIMITS } from "@minu/channels-core/search";
import type { ConversationLifecycleState, ConversationMetadata } from "@minu/channels-core/types";
import type { HistoryState } from "@tanstack/react-router";
import { createContext, useContext } from "react";

export { MESSAGE_SEARCH_LIMITS };

export type SearchWhen = "week" | "month";
/** URL-backed results state: Back and refresh restore the same submitted query and filters. */
export interface MessageSearchRouteState {
  q?: string;
  type?: "messages" | "titles";
  sort?: "conversation";
  group?: "conversation";
  /** In: a top-level Conversation; absent means the whole Workspace. */
  in?: string;
  /** From: an author identity ID (human or agent). */
  from?: string;
  /** When: a relative shortcut. Mutually exclusive with start/end. */
  when?: SearchWhen;
  /** When: inclusive local calendar dates, YYYY-MM-DD. */
  start?: string;
  end?: string;
}
export const SEARCH_FILTER_PARAMS = ["in", "from", "when", "start", "end", "type", "sort", "group"] as const;
export type MessageSearchFilterState = Pick<MessageSearchRouteState, (typeof SEARCH_FILTER_PARAMS)[number]>;

/** A real YYYY-MM-DD calendar date (rejects 2026-02-30). */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const identifier = (value: unknown) => typeof value === "string" && value && value.length <= 256 ? value : undefined;

export function messageSearchRoute(search: Record<string, unknown>): MessageSearchRouteState {
  const q = typeof search.q === "string" && search.q.trim() ? search.q.slice(0, MESSAGE_SEARCH_LIMITS.queryChars)
    // Never end on half a surrogate pair after truncation.
    .replace(/[\uD800-\uDBFF]$/, "") : undefined;
  const scope = identifier(search.in), from = identifier(search.from);
  const when = search.when === "week" || search.when === "month" ? search.when : undefined;
  let start = !when && isCalendarDate(search.start) ? search.start : undefined;
  let end = !when && isCalendarDate(search.end) ? search.end : undefined;
  if (start && end && start > end) start = end = undefined;
  const type = search.type === "messages" || search.type === "titles" ? search.type : undefined;
  const group = type !== "titles" && search.group === "conversation" ? "conversation" : undefined;
  const sort = group || search.sort === "conversation" ? "conversation" : undefined;
  return { ...(q ? { q } : {}), ...(scope ? { in: scope } : {}), ...(type ? { type } : {}), ...(sort ? { sort } : {}), ...(group ? { group } : {}),
    ...(type === "titles" ? {} : { ...(from ? { from } : {}), ...(when ? { when } : {}), ...(start ? { start } : {}), ...(end ? { end } : {}) }) };
}

export const searchFilterState = (state: MessageSearchRouteState): MessageSearchFilterState =>
  Object.fromEntries(SEARCH_FILTER_PARAMS.flatMap(name => state[name] ? [[name, state[name]]] : [])) as MessageSearchFilterState;
export const hasSearchFilters = (state: MessageSearchRouteState) => SEARCH_FILTER_PARAMS.some(name => Boolean(state[name]));

/** Local midnight of a calendar date plus `days`, as an ISO instant. Handles DST and month ends via the Date constructor. */
export function localMidnight(date: string, days = 0): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day + days).toISOString();
}
export function localCalendarDate(time: Date): string {
  return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, "0")}-${String(time.getDate()).padStart(2, "0")}`;
}

/** Calendar days covered by each shortcut, counting today. */
export const SEARCH_WHEN_DAYS: Record<SearchWhen, number> = { week: 7, month: 30 };

/**
 * When → server bounds in the browser's time zone. `since` is inclusive and `until` exclusive, matching the server.
 * Past week/month start at local midnight of the first included day and are open-ended, so the resolved bound
 * (and the cache/cursor binding) changes only at local midnight. A custom end date includes that whole local day.
 */
export function searchDateBounds(state: MessageSearchFilterState, now = new Date()): { since?: string; until?: string } {
  if (state.when) return { since: localMidnight(localCalendarDate(now), 1 - SEARCH_WHEN_DAYS[state.when]) };
  return { ...(state.start ? { since: localMidnight(state.start) } : {}), ...(state.end ? { until: localMidnight(state.end, 1) } : {}) };
}

/** Submitted server filters: every value here is part of the cache key and the server's cursor binding. */
export interface MessageSearchServerFilters { conversationId?: string; participantId?: string; since?: string; until?: string; sort?: "conversation"; }
export function messageSearchServerFilters(state: MessageSearchFilterState, now = new Date()): MessageSearchServerFilters {
  return { ...(state.in ? { conversationId: state.in } : {}), ...(state.from ? { participantId: state.from } : {}), ...searchDateBounds(state, now), ...(state.sort === "conversation" ? { sort: "conversation" as const } : {}) };
}

/**
 * History-entry state for an explicit advanced-search submission or filter change. Every submission gets a new run,
 * so an identical query and filters fetch fresh results, while Back to an earlier entry keeps that entry's pages.
 */
export const newSearchRun = (): HistoryState => ({ searchRun: crypto.randomUUID() }) as HistoryState; // Router state is untyped app data.
/** The entry's submission run; entries opened without one (typed URL, refresh of an old entry) use their history key. */
export function searchRunOf(state: unknown): string | null {
  const { searchRun, __TSR_key: entry } = (state ?? {}) as { searchRun?: unknown; __TSR_key?: unknown };
  return typeof searchRun === "string" && searchRun ? searchRun : typeof entry === "string" && entry ? entry : null;
}

export const messageSearchKey = (workspaceId: string, filters: MessageSearchServerFilters, query: string, run: string | null) =>
  ["message-search", workspaceId, filters.conversationId ?? null, filters.participantId ?? null, filters.since ?? null, filters.until ?? null, query.trim(), run, ...(filters.sort ? [filters.sort] : [])] as const;

const dateLabel = (date: string, withYear: boolean) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined,
  { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
export function searchWhenLabel(state: MessageSearchFilterState): string | undefined {
  if (state.when === "week") return "Past week";
  if (state.when === "month") return "Past month";
  if (state.start && state.end) return state.start === state.end ? `On ${dateLabel(state.start, true)}`
    : `${dateLabel(state.start, state.start.slice(0, 4) !== state.end.slice(0, 4))} – ${dateLabel(state.end, true)}`;
  if (state.start) return `Since ${dateLabel(state.start, true)}`;
  if (state.end) return `Until ${dateLabel(state.end, true)}`;
  return undefined;
}

/** Grapheme cluster starts plus the end, for non-ASCII text; undefined when every UTF-16 unit is its own cluster. */
function graphemeBoundaries(text: string): number[] | undefined {
  if (!/[^\x00-\x7f]/.test(text) || typeof Intl.Segmenter !== "function") return undefined;
  return [...[...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(segment => segment.index), text.length];
}

/**
 * Marks what the server matched: the same foldSearchText fold and literal substring search. The fold preserves UTF-16
 * length, so folded offsets address the original text. Each mark widens to whole grapheme clusters, so a combining
 * accent or an emoji ZWJ/modifier sequence is never split; the match itself is unchanged.
 */
export function highlightSegments(text: string, query: string): Array<{ text: string; match: boolean }> {
  const terms = [...new Set(query.trim().split(/\s+/).filter(Boolean).map(foldSearchText))];
  const folded = foldSearchText(text);
  const boundaries = graphemeBoundaries(text);
  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    for (let index = folded.indexOf(term); index >= 0; index = folded.indexOf(term, index + term.length)) {
      const end = index + term.length;
      if (!boundaries) { ranges.push([index, end]); continue; }
      const after = boundaries.findIndex(boundary => boundary > index);
      ranges.push([boundaries[after - 1]!, boundaries.find(boundary => boundary >= end)!]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  const segments: Array<{ text: string; match: boolean }> = [];
  let position = 0;
  for (const [start, end] of merged) {
    if (start > position) segments.push({ text: text.slice(position, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    position = end;
  }
  if (position < text.length || !segments.length) segments.push({ text: text.slice(position), match: false });
  return segments;
}

export interface ConversationNameMatch {
  conversation: ConversationMetadata;
  lifecycle: ConversationLifecycleState;
}

/** Title matching over already-authorized navigation rows, shared by quick and advanced search. */
export function findConversations(conversations: readonly ConversationMetadata[], query: string,
  lifecycle?: ReadonlyMap<string, ConversationLifecycleState>, limit = 8): ConversationNameMatch[] {
  const needle = foldSearchText(query.trim());
  if (!needle) return [];
  let terms: string[];
  try { terms = normalizeSearchTerms(query); } catch { return []; }
  return conversations
    .filter(conversation => !conversation.thread && messageMatchesTerms(conversation.name, terms))
    .map(conversation => ({ conversation, lifecycle: lifecycle?.get(conversation.id) ?? "active", prefix: foldSearchText(conversation.name).startsWith(needle) }))
    .sort((a, b) => Number(b.prefix) - Number(a.prefix) || a.conversation.name.localeCompare(b.conversation.name) || a.conversation.id.localeCompare(b.conversation.id))
    .slice(0, limit)
    .map(({ conversation, lifecycle: state }) => ({ conversation, lifecycle: state }));
}

export const lifecycleBadge = (state: ConversationLifecycleState) => state === "snoozed" ? "Snoozed" : state === "settled" ? "Archived" : undefined;

/** Cmd+F on macOS, Ctrl+F elsewhere. */
export function isFindShortcut(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean): boolean {
  return event.key.toLowerCase() === "f" && !event.altKey && !event.shiftKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
}
export const isMacPlatform = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** Opens search scoped to a top-level Conversation, or focuses the editor on the advanced results route. */
export interface SearchLauncher { open(options?: { conversationId?: string; returnFocus?: HTMLElement | null }): void; }
export const SearchLauncherContext = createContext<SearchLauncher | null>(null);
export const useSearchLauncher = () => useContext(SearchLauncherContext);
/** Reuse the shell's live lifecycle metadata; title results must update after reload or lifecycle changes. */
export const SearchLifecycleContext = createContext<ReadonlyMap<string, ConversationLifecycleState>>(new Map());

export function searchTitleMatches(conversations: readonly ConversationMetadata[], query: string, state: MessageSearchFilterState,
  lifecycle?: ReadonlyMap<string, ConversationLifecycleState>, limit = conversations.length): ConversationNameMatch[] {
  if (state.type === "messages" || state.from || state.when || state.start || state.end) return [];
  const scoped = state.in ? conversations.filter(item => item.id === state.in) : conversations;
  return findConversations(scoped, query, lifecycle, limit);
}
