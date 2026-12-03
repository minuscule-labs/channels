import { describe, expect, it } from "vitest";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { findConversations, highlightSegments, isCalendarDate, isFindShortcut, messageSearchKey, messageSearchRoute, messageSearchServerFilters, newSearchRun, searchRunOf,
  searchDateBounds, searchFilterState, searchWhenLabel, searchTitleMatches } from "../src/lib/search";

const conversation = (id: string, name: string, thread = false) => ({ id, name, workspaceId: "w", participants: [], rosterRevision: 1, createdAt: "2026-11-01T00:00:00.000Z",
  ...(thread ? { thread: { parentConversationId: "p", rootMessageId: "m", context: [] } } : {}) }) as ConversationMetadata;

describe("message search route state", () => {
  it("keeps only a nonblank bounded query and a scope id", () => {
    expect(messageSearchRoute({ q: "deploy failed", in: "conversation_1" })).toEqual({ q: "deploy failed", in: "conversation_1" });
    expect(messageSearchRoute({ q: "   ", in: "" })).toEqual({});
    expect(messageSearchRoute({ q: 5, in: ["x"] })).toEqual({});
    expect(messageSearchRoute({ q: "x".repeat(300) }).q).toHaveLength(256);
    expect(messageSearchRoute({ q: `${"x".repeat(255)}🧵` }).q).toBe("x".repeat(255));
  });

  it("keeps From/When filters, with shortcuts exclusive of a custom range and only real ordered dates", () => {
    expect(messageSearchRoute({ q: "x", in: "c", from: "identity_a", when: "week", start: "2026-11-01" })).toEqual({ q: "x", in: "c", from: "identity_a", when: "week" });
    expect(messageSearchRoute({ when: "year", start: "2026-11-01", end: "2026-11-15" })).toEqual({ start: "2026-11-01", end: "2026-11-15" });
    expect(messageSearchRoute({ start: "2026-02-30", end: "2026-11-31" })).toEqual({});
    expect(messageSearchRoute({ start: "2026-11-15", end: "2026-11-01" })).toEqual({}); // reversed range is dropped
    expect(messageSearchRoute({ from: "", end: "2026-11-15" })).toEqual({ end: "2026-11-15" });
    expect(searchFilterState({ q: "x", in: "c", from: "a", end: "2026-11-15" })).toEqual({ in: "c", from: "a", end: "2026-11-15" });
    expect(isCalendarDate("2024-02-29")).toBe(true);
    expect(isCalendarDate("2026-02-29")).toBe(false);
  });

  it("keys results and server filters by every submitted value", () => {
    const base = messageSearchKey("w", {}, " a ", "run");
    expect(base).toEqual(["message-search", "w", null, null, null, null, "a", "run"]);
    for (const filters of [{ conversationId: "c" }, { participantId: "p" }, { since: "2026-11-01T00:00:00.000Z" }, { until: "2026-11-02T00:00:00.000Z" }]) {
      expect(messageSearchKey("w", filters, "a", "run")).not.toEqual(base);
    }
    expect(messageSearchKey("w", {}, "a", "run")).not.toEqual(messageSearchKey("other", {}, "a", "run"));
    // An identical re-submission is a new run, so it never reuses an earlier submission's pages.
    expect(messageSearchKey("w", {}, "a", "run-2")).not.toEqual(base);
    expect(messageSearchServerFilters({ in: "c", from: "p" }, new Date(2026, 10, 29, 15))).toEqual({ conversationId: "c", participantId: "p" });
  });

  it("identifies each submission run, falling back to the history entry", () => {
    const first = searchRunOf(newSearchRun()), second = searchRunOf(newSearchRun());
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(first).not.toEqual(second);
    expect(searchRunOf({ searchRun: first, __TSR_key: "entry" })).toBe(first);
    expect(searchRunOf({ __TSR_key: "entry" })).toBe("entry");
    expect(searchRunOf({ searchRun: 3 })).toBeNull();
    expect(searchRunOf(undefined)).toBeNull();
  });

  it("normalizes title, grouping and ordering filters without changing legacy URLs", () => {
    expect(messageSearchRoute({ q: "release", type: "all", sort: "newest", group: "none" })).toEqual({ q: "release" });
    expect(messageSearchRoute({ q: "release", group: "conversation" })).toEqual({ q: "release", sort: "conversation", group: "conversation" });
    expect(messageSearchRoute({ q: "release", type: "titles", in: "c", from: "p", when: "week", group: "conversation", sort: "conversation" }))
      .toEqual({ q: "release", in: "c", type: "titles", sort: "conversation" });
    const state = messageSearchRoute({ q: "release", type: "messages", group: "conversation", in: "c" });
    expect(searchFilterState(state)).toEqual({ type: "messages", in: "c", group: "conversation", sort: "conversation" });
    const filters = messageSearchServerFilters(state);
    expect(filters).toEqual({ conversationId: "c", sort: "conversation" });
    expect(messageSearchKey("w", filters, "release", "run")).not.toEqual(messageSearchKey("w", { conversationId: "c" }, "release", "run"));
    expect(messageSearchRoute({ type: "bad", group: "bad", sort: "bad" })).toEqual({});
  });
});

describe("When date semantics (browser time zone; since inclusive, until exclusive)", () => {
  const now = new Date(2026, 10, 29, 16, 32); // Nov 29, 4:32 PM local
  it("Past week and Past month are 7 and 30 calendar days including today, from local midnight, open-ended", () => {
    expect(searchDateBounds({ when: "week" }, now)).toEqual({ since: new Date(2026, 10, 23).toISOString() });
    expect(searchDateBounds({ when: "month" }, now)).toEqual({ since: new Date(2026, 9, 31).toISOString() });
    // Stable within a day so the cache key and cursor binding don't churn.
    expect(searchDateBounds({ when: "week" }, new Date(2026, 10, 29, 0, 0, 1))).toEqual(searchDateBounds({ when: "week" }, new Date(2026, 10, 29, 23, 59)));
  });
  it("a custom range covers whole local days, with the end date included", () => {
    expect(searchDateBounds({ start: "2026-11-01", end: "2026-11-15" }, now)).toEqual({
      since: new Date(2026, 10, 1).toISOString(), until: new Date(2026, 10, 16).toISOString() });
    expect(searchDateBounds({ end: "2026-12-31" }, now)).toEqual({ until: new Date(2027, 0, 1).toISOString() });
    expect(searchDateBounds({ start: "2026-11-01" }, now)).toEqual({ since: new Date(2026, 10, 1).toISOString() });
    expect(searchDateBounds({}, now)).toEqual({});
  });
  it("labels shortcuts and ranges", () => {
    expect(searchWhenLabel({ when: "week" })).toBe("Past week");
    expect(searchWhenLabel({ when: "month" })).toBe("Past month");
    expect(searchWhenLabel({})).toBeUndefined();
    expect(searchWhenLabel({ start: "2026-11-01" })).toMatch(/^Since /);
    expect(searchWhenLabel({ end: "2026-11-15" })).toMatch(/^Until /);
    expect(searchWhenLabel({ start: "2026-11-01", end: "2026-11-01" })).toMatch(/^On /);
    expect(searchWhenLabel({ start: "2026-11-01", end: "2026-11-15" })).toContain("–");
  });
});

describe("safe snippet highlighting", () => {
  it("marks every ASCII case-insensitive occurrence and merges overlaps", () => {
    expect(highlightSegments("Deploy failed; FAILED deploy", "failed deploy")).toEqual([
      { text: "Deploy", match: true }, { text: " ", match: false }, { text: "failed", match: true }, { text: "; ", match: false },
      { text: "FAILED", match: true }, { text: " ", match: false }, { text: "deploy", match: true },
    ]);
    expect(highlightSegments("abcd", "abc bcd")).toEqual([{ text: "abcd", match: true }]);
  });

  it("returns plain text runs for markup and literal punctuation", () => {
    const segments = highlightSegments("<script>alert(1)</script> 100%_done", "% <script>");
    expect(segments.map(segment => segment.text).join("")).toBe("<script>alert(1)</script> 100%_done");
    expect(segments.filter(segment => segment.match).map(segment => segment.text)).toEqual(["<script>", "%"]);
    expect(highlightSegments("", "x")).toEqual([{ text: "", match: false }]);
  });

  // D5 (approved): the shared foldSearchText fold; highlighting must mark exactly what the server matched.
  const marked = (text: string, query: string) => highlightSegments(text, query).filter(segment => segment.match).map(segment => segment.text);
  it("highlights broader-case matches with the server's fold and keeps offsets aligned", () => {
    expect(highlightSegments("École école", "ÉCOLE")).toEqual([{ text: "École", match: true }, { text: " ", match: false }, { text: "école", match: true }]);
    expect(marked("ПРИВЕТ привет", "привет")).toEqual(["ПРИВЕТ", "привет"]);
    expect(marked("ΟΔΟΣ οδος", "οδοσ")).toEqual(["ΟΔΟΣ", "οδος"]);
    // İ folds to a single i, so later offsets stay exact.
    expect(highlightSegments("İstanbul NEEDLE 🧵 thread", "istanbul needle 🧵")).toEqual([{ text: "İstanbul", match: true }, { text: " ", match: false },
      { text: "NEEDLE", match: true }, { text: " ", match: false }, { text: "🧵", match: true }, { text: " thread", match: false }]);
    // Length-changing folds are not applied: ß does not match ss.
    expect(marked("Straße STRASSE", "straße")).toEqual(["Straße"]);
  });

  it("widens marks to whole grapheme clusters without changing what matched", () => {
    // Decomposed é: a query for e matches, and the mark includes the combining accent.
    expect(highlightSegments("cafe\u0301 menu", "cafe")).toEqual([{ text: "cafe\u0301", match: true }, { text: " menu", match: false }]);
    // Precomposed é does not match decomposed text (no normalization).
    expect(marked("cafe\u0301", "café")).toEqual([]);
    // Emoji ZWJ and skin-tone sequences are never split.
    expect(marked("ship 👩‍💻 and 👍🏽 done", "👩 👍")).toEqual(["👩‍💻", "👍🏽"]);
  });
});

describe("conversation-title search", () => {
  const list = [conversation("1", "release-notes"), conversation("2", "Pre-release"), conversation("3", "general"), conversation("4", "release thread", true)];
  it("matches names case-insensitively, prefix first, excluding threads", () => {
    expect(findConversations(list, "RELEASE").map(match => match.conversation.id)).toEqual(["1", "2"]);
    expect(findConversations(list, "  ")).toEqual([]);
    expect(findConversations(list, "zzz")).toEqual([]);
  });
  it("reports Snoozed/Archived lifecycle and bounds the list", () => {
    expect(findConversations(list, "release", new Map([["2", "settled"]]))[1]).toMatchObject({ lifecycle: "settled" });
    expect(findConversations(Array.from({ length: 20 }, (_, i) => conversation(String(i), `c${i}`)), "c")).toHaveLength(8);
  });
  it("shares literal multi-term and Unicode matching with messages", () => {
    const titles = [conversation("a", "ÉCOLE release 100%_done"), conversation("b", "release école thread", true), conversation("c", "other release")];
    expect(findConversations(titles, "release école").map(match => match.conversation.id)).toEqual(["a"]);
    expect(findConversations(titles, "%_").map(match => match.conversation.id)).toEqual(["a"]);
    expect(findConversations(titles, "release missing")).toEqual([]);
  });
  it("respects title/message scope and omits titles for message-only filters", () => {
    expect(searchTitleMatches(list, "release", {}).map(match => match.conversation.id)).toEqual(["1", "2"]);
    expect(searchTitleMatches(list, "release", { type: "titles", in: "2" }).map(match => match.conversation.id)).toEqual(["2"]);
    for (const state of [{ type: "messages" as const }, { from: "p" }, { when: "week" as const }, { start: "2026-11-01" }, { end: "2026-11-30" }, { in: "unavailable" }]) {
      expect(searchTitleMatches(list, "release", state)).toEqual([]);
    }
    expect(searchTitleMatches(Array.from({ length: 20 }, (_, i) => conversation(String(i), `c${i}`)), "c", {})).toHaveLength(20);
  });
});

describe("find shortcut", () => {
  const key = (init: Partial<KeyboardEvent>) => ({ key: "f", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init });
  it("uses Cmd+F on macOS and Ctrl+F elsewhere only", () => {
    expect(isFindShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isFindShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isFindShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isFindShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isFindShortcut(key({ key: "g", ctrlKey: true }), false)).toBe(false);
  });
});
