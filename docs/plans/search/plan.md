# Search v1 plan

**Current follow-up (December 3, 2026):** The thread-tabs/UI work on PR158 supersedes the placement decisions below. A single workspace Search icon and Cmd/Ctrl+K open the shared modal; Cmd/Ctrl+F scopes it to the parent Conversation. The separate sidebar finder and conversation-header magnifier are removed. Match can be Everything, Messages or Conversation titles, with the same authorized metadata, literal-term matching and safe highlighting for titles. Advanced search retains In/From/When and adds Conversation A–Z sorting and grouping, backed by globally ordered server pagination. See [the current plan](../thread-tabs/plan.md) and [focused verification](../thread-tabs/verification.md). The original v1 milestones and decisions below are historical.

Slack-style Search for MinuChannels. The work is on branch `feat/search` in the
`worktrees/channels/search` worktree, based on `origin/main`
`7190dd3adbc576ae1932dbe031fcb4e2cf1b141d`, which already includes the thread
unread and recency work from #127. Commits are not being made yet, so each
milestone is identified by the base SHA, its changed files and a SHA-256 digest
of `git diff` plus new files (see `workflows-and-evidence.md`). No merge,
release or deploy is part of this work.

Inputs:
- David's latest Search brief. It adds **Find a conversation** by name, which
  the spec had deferred.
- [`reference-spec.md`](reference-spec.md), a historical copy of the MinuNotes
  draft. Its other defaults are working assumptions.
- The Slack placement screenshot in Thread #5.

## Features

1. **Workspace message search**: a persistent search field in the top app bar.
   It is the only query editor.
2. **Search this Conversation**: a magnifier in the Conversation header, also
   opened with Cmd/Ctrl+F. It scopes the top-bar field to the current parent
   Conversation.
3. **Find a conversation**: name lookup in the navigation sidebar that takes
   you to a Conversation. It is separate from message search.

Message search has one results view, with a visible scope you can change. The
navigation sidebar stays visible next to it.

4. **Primary filters** (approved by David after the v1 screenshot review): a
   compact filter row above results with **In** (whole Workspace or one parent
   Conversation, including its thread replies), **From** (one human or agent
   participant, default All participants) and **When** (Past week, Past month or
   a custom date range; default Any time). Selected filters appear as
   individually removable chips with **Clear filters**. Filtering happens in the
   authorized backend query over all history, not over loaded hits.
   *Deferred:* threads-only/main-only and Active/Snoozed/Archived filters. The
   default stays all thread replies and all lifecycle states.

## Decisions (working; consequential ones are flagged for review)

| ID | Decision |
| --- | --- |
| D1 | Results open in a dedicated route, `/app/workspaces/$workspaceId/search?q=…&in=<conversationId>`, in the main content area. The URL holds the state, so Back and refresh restore it. |
| D2 | A full-width top app bar sits above the sidebar and content. It holds the search field (`Search <Workspace>`), with a removable `in #conversation` chip when scoped. Nothing else adds a large query box. |
| D3 | The header magnifier and Cmd/Ctrl+F set the scope chip to the current **parent** Conversation (also when used from a thread) and focus the field. Nothing navigates until you submit. Cmd/Ctrl+F is only intercepted on a Conversation route when no modal dialog is open; browser find works as usual everywhere else. |
| D4 | The results view has a scope selector: all of the Workspace, or one Conversation, including Snoozed and Archived ones. Changing it reruns the same query. Removing the chip widens the scope to the Workspace. |
| D5 | **Matching (approved by David, message 20; implemented in M7).** Trim the query (at most 256 characters, no NUL) and split it on whitespace (at most 16 distinct terms). Every term must be a literal substring of the same message body after both are folded with the shared `foldSearchText()` (`packages/core/src/search.ts`): per code point `toLowerCase()`, independent of locale and context, plus `ς` → `σ` and `İ` → `i`. Every mapping keeps the UTF-16 length, so offsets in folded text address the original exactly. SQLite matches `instr(messages.search_text, term)`. The in-memory adapter folds the body when it matches. Exceptions: no accent stripping, no NFC/NFD normalization, no length-changing folds (`ß` ≠ `ss`), and Turkish dotless `ı` stays distinct. The details, migration and backfill are in [`workflows-and-evidence.md`](workflows-and-evidence.md#case-folding-m7-approved-and-implemented). The agent API keeps its own matching unchanged. |
| D6 | Results are sorted by `created_at DESC, id DESC`, 50 per page, with **Load more**. The cursor is opaque and tied to the Workspace, scope and normalized terms; a mismatch returns 400. A keyset cursor means new messages never reshuffle pages already shown. |
| D7 | **⚑ Access**: the caller must be the authenticated, active human browser identity and an active member of the Workspace, as Inbox and Activity already require. Search covers the same Conversations the sidebar lists, plus their thread replies. It adds no new per-Conversation participation rule. A scope ID must be a top-level Conversation in that Workspace, or the request returns 404. Thread context snapshots are never searched. |
| D8 | **⚑ Find a conversation** filters the sidebar's already-loaded list of top-level Conversations by name (case-insensitive substring), including Snoozed and Archived ones. It needs no new endpoint. It has no Cmd/Ctrl+K shortcut in v1, pending David's decision. |
| D9 | Opening a result reuses the existing link format. A main message uses `#message-N`. A reply uses `?threadId=…&threadMessage=N`, with the root's `#message-N`. Search adds a temporary highlight to the targeted message (Activity links get it too) and does not add any read acknowledgement. |
| D10 | The server returns a plain-text excerpt of up to 240 characters around the first match. The web client highlights terms by splitting text nodes, never using HTML injection. |
| D12 | **Filter URL state**: `in=<conversationId>`, `from=<identityId>`, `when=week\|month`, or `start=`/`end=` as inclusive `YYYY-MM-DD` local calendar dates. `when` and `start`/`end` are mutually exclusive; impossible or reversed dates are dropped when the URL is parsed. The URL holds every applied filter, so Back, refresh and opening a match then Back all restore them. |
| D13 | **When semantics (approved by David, message 20)**: dates use the **browser's time zone**, the same zone the results' timestamps are shown in. **Past week** means today plus the previous 6 calendar days (7 days), and **Past month** means today plus the previous 29 days (30 days). Both start at local midnight of the first day and have no end. A custom range covers whole local days, so the end date is included. The client sends instants: `since` (inclusive) is local midnight of the start, and `until` (exclusive) is local midnight of the day after the end. The server compares them with the stored `createdAt` instants. Refreshing a shortcut recomputes it, but the resolved bound only changes at local midnight, so cache keys and cursors stay stable within a day. A range URL opened in another time zone covers that zone's days. |
| D14 | **From**: a stable identity ID, matched exactly against the message author. Options come from every Workspace member, human or agent; disabled members are marked "(former)". An ID outside the list, such as a removed author or one from a pasted URL, keeps a label from its results or identity record, falling back to "Unknown participant". The server does not require the author to be a current member, so historical authors stay findable. An unknown ID returns no hits, not an error. |
| D15 | **Explicit submission (approved by David, message 20)**: the top bar is still the only query editor, and Enter submits. Choosing a value in In, From or When applies it straight away, because that choice is itself an explicit action, as with the earlier scope selector. A custom date range is a **pending** form labelled "not applied until you choose Apply", with Apply and Cancel. The applied state is always the chips plus the `Results for "<q>" · …` summary line. Changing or clearing filters keeps the submitted query. Submitting a new query from the results view keeps the applied From and When filters, and In follows the top-bar chip. A search started from elsewhere starts unfiltered. |
| D15a | **Resolved (message 20)**: David kept In/From/When applying as soon as they are chosen, with Apply only for a custom date range. This was the discrepancy noted against message 12's "explicit submission consistently". |
| D16 | **Binding and staleness**: the server cursor fingerprint covers Workspace, terms, In, From, `since` and `until`, so any mismatch returns 400. The web cache key holds the same resolved values, so a slower response for older values can never render under newer ones. A browser test holds a response to check this. `since >= until` returns 400. Bounds are normalized to canonical `toISOString()` so that SQLite text comparison and the in-memory comparison agree exactly. |
| D17 | **Fresh submission and Back**: every explicit submission (Enter in the top bar, or an In/From/When/Clear/custom-range Apply) navigates with a new `searchRun` ID in history state. The results cache key is (Workspace, In, From, since, until, query, run). An identical re-submission therefore pushes a new history entry and fetches fresh results, including after you leave Search and come back. Each entry's pages are never refetched on mount, focus or reconnect (`staleTime: Infinity`), so new arrivals never reshuffle results already shown. Back to an entry, including from an opened match, shows that entry's own earlier pages without a request while they are cached (`gcTime` 30 min; after that, Back refetches the saved page count). An entry with no run, such as a typed URL, uses its own history key. The page keeps the last results-entry state while navigating away, so opening a match doesn't trigger a refetch. |
| D11 | On narrow screens the same top bar stays, holding the navigation button and a compact search field. The results view and destinations behave the same as on desktop. |

## Affected files (expected)

| Area | Files |
| --- | --- |
| Contract and normalization | `packages/core/src/search.ts` (new), `types.ts`, `index.ts` |
| Storage | `packages/core/src/storage.ts` (in-memory), `packages/storage-drizzle/src/search.ts` (new), `storage.ts` |
| Case folding (M7) | `core/src/search.ts` (`foldSearchText`), `core/src/index.ts`, `storage-drizzle/src/schema.ts`, new `storage-drizzle/drizzle/0017_message_search_text.sql`, `drizzle/meta/_journal.json`, `storage-drizzle/src/storage.ts` (all 5 message inserts + backfill on open), `storage-drizzle/src/search.ts` (backfill and query), `web/src/lib/search.ts` (highlight) |
| Service, HTTP, client | `packages/core/src/conversation-service.ts`, `http-server.ts`, `client.ts`, `docs/openapi.json` |
| Gateway | `packages/control/src/local-web-server.ts`: no change expected, since `/workspaces/*` is already proxied with the actor header |
| Filters (M6) | `core/src/search.ts` (`normalizeSearchFilters`, `messageMatchesFilters`, fingerprint), both storage adapters, service/HTTP/client, new `web/src/components/search-filters.tsx`, `web/src/lib/search.ts`, `search-page.tsx`, `search-top-bar.tsx` |
| Web | `components/app-shell.tsx`, new `search-top-bar.tsx`, new `search-page.tsx`, `navigation-sidebar.tsx` (+ new `find-conversation.tsx`), `conversation-page.tsx`, `conversation-timeline.tsx`, `router.tsx`, new `lib/search.ts`, `lib/query-keys.ts`, `styles` |
| Tests | core/storage `dist/test/message-search.test.js` (new), web `test/search.test.ts` (new), browser `test-browser/search.spec.ts` (new) plus fixture data |

## Milestones

- **M0** (docs): this plan, `workflows-and-evidence.md`, `scenario-checklist.md`,
  `screenshot-checklist.md` and an annotated placement mockup under `mockups/`.
- **M1** (backend): the contract, both storage adapters, service, HTTP and client.
  Focused storage/API tests cover matching, scope, thread replies, isolation
  between Workspaces, unauthorized callers, pagination stability, snapshots not
  being duplicated, and lifecycle being left unchanged.
- **M2** (Find a conversation): the sidebar lookup, keyboard combobox and navigation.
- **M3** (results): the top bar, search route, scope selector, Load more,
  empty/no-results/error/retry states, and Back/refresh restore.
- **M4** (destinations): the header magnifier, Cmd/Ctrl+F, exact main message and
  thread reply reveal with highlight, and checks that unread and scroll
  behaviour are preserved.
- **M6** (filters): the In/From/When contract on both adapters, service, HTTP
  and client; the filter row with chips and Clear filters; URL restore; focused
  storage/API tests for author/date boundaries, combinations, history pages,
  cursor binding and isolation; a browser check covering controls, chips,
  Clear, Back/refresh, exact reply, stale response and narrow screens; updated
  docs and screenshots.
- **M7** (case folding, approved in message 20): the shared `foldSearchText`, migration
  `0017` adding `messages.search_text` with a partial pending index, the fold written
  by every message insert, an idempotent batched backfill that finishes inside `open()`,
  highlighting with the same fold widened to whole graphemes, and tests for upgrade,
  reopen, restart, every insert path, broader-case examples and excerpt alignment.
- **M5**: keyboard and focus polish, real-app screenshots (desktop and one narrow
  capture), focused browser checks with one worker, and a handoff listing
  remaining risks.

## Checks (focused, per AGENTS.md)

- Backend: `pnpm exec tsc -b packages/storage-drizzle`, then
  `node --test packages/storage-drizzle/dist/test/message-search.test.js`
  (it exercises both adapters and the HTTP route).
- Web logic: `pnpm web:test search` and `pnpm web:check`.
- Browser wiring: `pnpm web:test:browser search.spec.ts` with one worker, plus
  `--grep` filters for single flows. Existing `activity-thread-navigation`,
  `thread-selection` and `pane-read-state` specs only run if the reveal/read
  code they cover changes.
- Persistence (M7): the migration and every message INSERT changed, so the
  storage-drizzle files covering those inserts and older-migration upgrades also
  run: `thread-tasks`, `storage`, `authored-invocation-messages`, `threads`,
  `conversation-migration`, `v006-fixture`, `folders` and `folder-storage`.
- Full suites, release checks and CI are not run here; required CI runs once
  the combined change is ready.
