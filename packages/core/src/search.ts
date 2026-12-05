import type { ConversationLifecycleState } from "./types.ts";

/** Product message search. Independent of the agent API's per-stream search, whose semantics are unchanged. */
export const MESSAGE_SEARCH_LIMITS = Object.freeze({ queryChars: 256, terms: 16, pageSize: 50, excerptChars: 240, cursorChars: 2048 });

export interface MessageSearchResult {
  id: string;
  /** Message stream: the Conversation itself, or the thread for replies. */
  conversationId: string;
  workspaceId: string;
  /** Present for thread replies; the parent Conversation that owns the thread. */
  parentConversationId?: string;
  rootSequence?: number;
  sequence: number;
  participantId: string;
  authorName: string;
  createdAt: string;
  /** Parent Conversation name, also for replies. */
  conversationName: string;
  threadPreview?: string;
  /** Effective parent lifecycle at read time; reading never changes it. */
  lifecycle: ConversationLifecycleState;
  /** Plain text. Clients must render as text, never as HTML/Markdown. */
  excerpt: string;
}
export interface MessageSearchPage { items: MessageSearchResult[]; nextCursor?: string; }

/** Storage-level hit before projection. */
export interface MessageSearchHit {
  /** Private exact native context read-set revision; never projected by human search. */
  deliveryRevision?: number;
  id: string;
  conversationId: string;
  workspaceId: string;
  parentConversationId?: string;
  rootSequence?: number;
  sequence: number;
  participantId: string;
  authorName: string;
  createdAt: string;
  body: string;
  conversationName: string;
  threadPreview?: string;
  lifecycleState?: ConversationLifecycleState;
  snoozedUntil?: string;
}
export type MessageSearchSort = "newest" | "conversation";
export interface MessageSearchBoundary { createdAt: string; id: string; conversationName?: string; parentId?: string; }

/** Applied filters. Every value is part of the cursor binding. */
export interface MessageSearchFilters {
  sort?: MessageSearchSort;
  /** Top-level Conversation; includes all of its thread replies. */
  conversationId?: string;
  /** Author identity ID (human or agent). Not required to be a current member, so historical authors stay findable. */
  participantId?: string;
  /** Inclusive lower bound, normalized ISO instant. */
  since?: string;
  /** Exclusive upper bound, normalized ISO instant. */
  until?: string;
}
export interface MessageSearchQuery extends MessageSearchFilters {
  /** Trusted internal agent read scope. Author filtering remains participantId. */
  nativeAgentIdentityId?: string;
  workspaceId: string;
  /** Normalized with normalizeSearchTerms. */
  terms: string[];
  before?: MessageSearchBoundary;
  limit: number;
}

/**
 * Search case fold shared by terms, the in-memory adapter, stored `messages.search_text`, and highlighting.
 * Per code point `toLowerCase()` (locale- and context-independent), plus final sigma `ς` → `σ` and dotted `İ` → `i`.
 * Every mapping preserves UTF-16 length, so offsets in the folded text address the original text exactly.
 * No accent stripping, Unicode normalization (NFC/NFD), or length-changing folds such as `ß` → `ss`.
 */
export function foldSearchText(value: string): string {
  if (!/[^\x00-\x7f]/.test(value)) return value.toLowerCase();
  let folded = "";
  for (const char of value) {
    const lower = char === "\u0130" ? "i" : char.toLowerCase();
    // Defensive: a future Unicode version's length-changing lowercase keeps the original, preserving offsets.
    folded += lower === "\u03c2" ? "\u03c3" : lower.length === char.length ? lower : char;
  }
  return folded;
}

/** Trimmed, at most 256 characters, whitespace-separated literal terms (deduplicated, at most 16). */
export function normalizeSearchTerms(query: unknown): string[] {
  if (typeof query !== "string" || query.includes("\0")) throw new Error("Search query must be text");
  const trimmed = query.trim();
  if (!trimmed) throw new Error("Search query is required");
  if (trimmed.length > MESSAGE_SEARCH_LIMITS.queryChars) throw new Error("Search query is too long");
  const terms = [...new Set(trimmed.split(/\s+/).map(foldSearchText))];
  if (terms.length > MESSAGE_SEARCH_LIMITS.terms) throw new Error("Search query has too many terms");
  return terms;
}

export function messageMatchesTerms(body: string, terms: readonly string[]): boolean {
  const folded = foldSearchText(body);
  return terms.every(term => folded.includes(term));
}

/** Author and half-open date window, compared as canonical ISO strings exactly as SQLite does. */
export function messageMatchesFilters(message: { participantId: string; createdAt: string }, { participantId, since, until }: MessageSearchFilters): boolean {
  return (participantId === undefined || message.participantId === participantId)
    && (since === undefined || message.createdAt >= since)
    && (until === undefined || message.createdAt < until);
}

/** Context kept on each side of a matched term too long for the normal excerpt window. */
const EXCERPT_MIN_CONTEXT = 20;
/** Furthest an excerpt edge moves outward to a grapheme boundary; a longer cluster (e.g. stacked combining marks) is cut at a code point. */
const EXCERPT_GRAPHEME_SLACK = 32;
let graphemes: Intl.Segmenter | undefined;

/** Moves an excerpt edge outward to the nearest grapheme cluster boundary, so emoji sequences and accents stay whole. */
function graphemeEdge(text: string, offset: number, side: "start" | "end"): number {
  if (offset <= 0 || offset >= text.length) return offset;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const cluster = graphemes.segment(text).containing(offset)!;
  if (cluster.index === offset) return offset;
  const outward = side === "start" ? cluster.index : cluster.index + cluster.segment.length;
  if (Math.abs(outward - offset) <= EXCERPT_GRAPHEME_SLACK) return outward;
  // Fallback for oversized clusters: never split a surrogate pair.
  if (side === "start") return /[\uDC00-\uDFFF]/.test(text[offset]!) ? offset + 1 : offset;
  return /[\uD800-\uDBFF]/.test(text[offset - 1]!) ? offset - 1 : offset;
}

/**
 * A plain-text window around the earliest match, collapsing whitespace. The window always holds one complete matched
 * term: it is `size` units, or the term plus 20 units of context on each side when longer (terms are at most 256 units,
 * so at most 296). Both edges then move outward to whole grapheme clusters (at most 32 units each), plus `…` markers.
 */
export function searchExcerpt(body: string, terms: readonly string[], size: number = MESSAGE_SEARCH_LIMITS.excerptChars): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (text.length <= size) return text;
  const folded = foldSearchText(text);
  // Earliest match; on a tie, the longest term starting there.
  let anchor = -1, matchLength = 0;
  for (const term of terms) {
    const index = folded.indexOf(term);
    if (index >= 0 && (anchor < 0 || index < anchor || (index === anchor && term.length > matchLength))) { anchor = index; matchLength = term.length; }
  }
  const window = Math.max(size, matchLength + 2 * EXCERPT_MIN_CONTEXT);
  const lead = Math.min(Math.floor(size / 3), Math.floor((window - matchLength) / 2));
  let start = Math.max(0, Math.min(Math.max(anchor, 0) - lead, text.length - window));
  let end = Math.min(text.length, start + window);
  if (/[^\x00-\x7f]/.test(text)) { start = graphemeEdge(text, start, "start"); end = graphemeEdge(text, end, "end"); }
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/** Normalizes a date boundary to the canonical `toISOString()` form stored in `createdAt`, so string comparison is exact. */
export function normalizeSearchInstant(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(value)) throw new Error(`Search ${name} must be an ISO date-time`);
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error(`Search ${name} must be an ISO date-time`);
  return new Date(time).toISOString();
}

/** Validates optional From/When filter inputs. `since` is inclusive and `until` exclusive. */
export function normalizeSearchFilters(input: { participantId?: unknown; since?: unknown; until?: unknown; sort?: unknown }): Omit<MessageSearchFilters, "conversationId"> {
  const { participantId } = input;
  if (input.sort !== undefined && input.sort !== "newest" && input.sort !== "conversation") throw new Error("Invalid search sort");
  if (participantId !== undefined && (typeof participantId !== "string" || !participantId || participantId.length > 256)) {
    throw new Error("Search author must be an identity ID");
  }
  const since = normalizeSearchInstant(input.since, "start");
  const until = normalizeSearchInstant(input.until, "end");
  if (since !== undefined && until !== undefined && since >= until) throw new Error("Search date range is empty");
  return { ...(participantId === undefined ? {} : { participantId }), ...(since ? { since } : {}), ...(until ? { until } : {}), ...(input.sort === "conversation" ? { sort: "conversation" as const } : {}) };
}

/** Binds a cursor to its Workspace, terms and every applied filter. Mismatch detection only; not a secret. */
export function searchFingerprint(workspaceId: string, filters: MessageSearchFilters, terms: readonly string[]): string {
  let hash = 0x811c9dc5;
  const { conversationId, participantId, since, until, sort } = filters;
  for (const char of JSON.stringify([workspaceId, conversationId ?? null, participantId ?? null, since ?? null, until ?? null, terms, ...(sort === "conversation" ? [sort] : [])])) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** SQLite lower() folds ASCII only; keep the memory ordering identical. */
export const conversationSearchOrderName = (name: string): string => name.replace(/[A-Z]/g, char => char.toLowerCase());
function binaryCompare(a: string, b: string): number {
  const left = [...a], right = [...b];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = left[i]!.codePointAt(0)! - right[i]!.codePointAt(0)!;
    if (difference) return difference;
  }
  return left.length - right.length;
}
export const compareConversationSearchNames = (a: string, b: string): number => binaryCompare(conversationSearchOrderName(a), conversationSearchOrderName(b));
export function compareSearchHits(a: MessageSearchHit, b: MessageSearchHit, sort?: MessageSearchSort): number {
  const group = sort === "conversation" ? compareConversationSearchNames(a.conversationName, b.conversationName)
    || binaryCompare(a.parentConversationId ?? a.conversationId, b.parentConversationId ?? b.conversationId) : 0;
  return group || binaryCompare(b.createdAt, a.createdAt) || binaryCompare(b.id, a.id);
}
export function afterSearchBoundary(hit: MessageSearchHit, before: MessageSearchBoundary, sort?: MessageSearchSort): boolean {
  if (sort === "conversation") {
    const group = binaryCompare(conversationSearchOrderName(hit.conversationName), before.conversationName!)
      || binaryCompare(hit.parentConversationId ?? hit.conversationId, before.parentId!);
    if (group) return group > 0;
  }
  return hit.createdAt < before.createdAt || (hit.createdAt === before.createdAt && hit.id < before.id);
}
export function searchCursor(fingerprint: string, item: Pick<MessageSearchResult, "createdAt" | "id"> & Partial<Pick<MessageSearchResult, "conversationName" | "conversationId" | "parentConversationId">>, sort?: MessageSearchSort): string {
  if (sort === "conversation" && (item.conversationName === undefined || !item.conversationId)) throw new Error("Conversation search position is required");
  return JSON.stringify(sort === "conversation"
    ? [2, fingerprint, item.createdAt, item.id, conversationSearchOrderName(item.conversationName!), item.parentConversationId ?? item.conversationId]
    : [1, fingerprint, item.createdAt, item.id]);
}
export function searchCursorBoundary(cursor: string | undefined, fingerprint: string, sort?: MessageSearchSort): MessageSearchBoundary | undefined {
  if (cursor === undefined) return;
  if (cursor.length > MESSAGE_SEARCH_LIMITS.cursorChars) throw new Error("Invalid search cursor");
  let value: unknown;
  try { value = JSON.parse(cursor); } catch { throw new Error("Invalid search cursor"); }
  const grouped = sort === "conversation";
  if (!Array.isArray(value) || value.length !== (grouped ? 6 : 4) || value[0] !== (grouped ? 2 : 1) || value[1] !== fingerprint
    || typeof value[2] !== "string" || !Number.isFinite(Date.parse(value[2]))
    || typeof value[3] !== "string" || !value[3] || value[3].length > 256
    || (grouped && (typeof value[4] !== "string" || value[4].length > 200 || typeof value[5] !== "string" || !value[5] || value[5].length > 256))) throw new Error("Invalid search cursor");
  return { createdAt: value[2], id: value[3], ...(grouped ? { conversationName: value[4] as string, parentId: value[5] as string } : {}) };
}

export function effectiveSearchLifecycle(state: ConversationLifecycleState | undefined, snoozedUntil: string | undefined, now = Date.now()): ConversationLifecycleState {
  if (state === "snoozed" && snoozedUntil !== undefined && Date.parse(snoozedUntil) <= now) return "active";
  return state ?? "active";
}

export function projectSearchHit(hit: MessageSearchHit, terms: readonly string[], now = Date.now()): MessageSearchResult {
  return {
    id: hit.id, conversationId: hit.conversationId, workspaceId: hit.workspaceId,
    ...(hit.parentConversationId ? { parentConversationId: hit.parentConversationId } : {}),
    ...(hit.rootSequence !== undefined ? { rootSequence: hit.rootSequence } : {}),
    sequence: hit.sequence, participantId: hit.participantId, authorName: hit.authorName, createdAt: hit.createdAt,
    conversationName: hit.conversationName,
    ...(hit.threadPreview !== undefined ? { threadPreview: searchExcerpt(hit.threadPreview, [], 120) } : {}),
    lifecycle: effectiveSearchLifecycle(hit.lifecycleState, hit.snoozedUntil, now),
    excerpt: searchExcerpt(hit.body, terms),
  };
}
