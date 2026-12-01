# Search v1: workflows and evidence (living)

Plan and decisions: [`plan.md`](plan.md). Scenario status:
[`scenario-checklist.md`](scenario-checklist.md). Images:
[`screenshot-checklist.md`](screenshot-checklist.md).

## Working-state identification

No commits are made. Each milestone is identified by:

```sh
BASE=7190dd3adbc576ae1932dbe031fcb4e2cf1b141d
git diff --name-only $BASE; git ls-files --others --exclude-standard   # changed + new files
{ git diff --binary $BASE; git ls-files --others --exclude-standard -z | sort -z \
  | xargs -0 -I{} sh -c 'printf "\n--- new: %s\n" "$1"; cat "$1"' _ {}; } | shasum -a 256
```

| Milestone | Base | Digest (SHA-256) | Files | Notes |
| --- | --- | --- | --- | --- |
| M0 | `7190dd3` | `a6ba42b2…5107` | docs only | plan, workflows, checklists, mockup |
| M1–M5 | `7190dd3` | `6b86cd9d…c21f` | 13 changed + 9 new source/test files, docs | backend, Find a conversation, results, destinations, screenshots |
| M6 | `7190dd3` | `89bdfa4a…92b5` | 13 changed + 10 new source/test files, docs | In/From/When filters |
| M6.1 | `7190dd3` | `2eedc25d…29c5` | same file set | fresh re-submission (D17), case-folding investigation (D5 then unresolved) |
| M7 (frozen for verification) | `7190dd3` | `8ed88235…a289` | 15 changed + 11 new source/test/migration files, docs | approved case folding: `search_text` column, backfill, shared fold, grapheme-aligned highlights |
| M7.1 (frozen for recheck) | `7190dd3` | see the Search conversation handoff (`sh docs/plans/search/digest.sh`) | same file set | excerpt fixes for verifier findings 1–2 (`searchExcerpt` only) |

## Workflows

### W1. Workspace message search (top bar)
1. **Entry**: the `Search <Workspace>` field in the top app bar, on any screen with a Workspace selected.
2. **Scope**: the whole Workspace. No chip is shown.
3. **Query**: type, then press Enter. A blank query does nothing.
4. **Results**: route `/app/workspaces/:ws/search?q=…`. The sidebar stays visible. Scope shows as `All of <Workspace>`. Results are newest first, 50 per page, with Load more.
5. **Destination**: click a result (W4).
6. **Back**: browser Back returns to the results with the same query, scope, loaded pages and scroll position. Refreshing the results route reruns the same query.
7. **Re-submit**: pressing Enter again with identical text and filters is a fresh submission: a new history entry with fresh results, including new arrivals. Back steps to the earlier submission's own results (D17).

### W2. Search this Conversation (header magnifier, Cmd/Ctrl+F)
1. **Entry**: the magnifier in a Conversation header, or Cmd+F on macOS / Ctrl+F elsewhere, while a Conversation route is shown and no modal dialog is open.
2. **Scope**: the top-bar field shows an `in #name` chip for the **parent** Conversation (also when invoked from a thread) and takes focus. The page does not change yet.
3. **Query**: Enter goes to `…/search?q=…&in=<conversationId>`. Results include the parent's replies in all of its threads.
4. **Edit scope**: remove the chip (× or Backspace on an empty field) or pick `All of <Workspace>` in the results scope selector to widen to the Workspace. Pick another Conversation to narrow.
5. **Escape**: in the field, Escape clears the draft and restores focus to the invoking control. On the results route, Escape from the field returns to the previous in-app view.

### W3. Find a conversation (sidebar)
1. **Entry**: the `Find a conversation` field at the top of the sidebar navigation (also in the narrow-screen drawer).
2. **Lookup**: case-insensitive name substring over the selected Workspace's top-level Conversations, including Snoozed and Archived, which carry a badge. ↑/↓ moves through the list, Enter opens, Escape clears.
3. **Destination**: the normal Conversation route, opened the same way as clicking its sidebar row. The drawer closes on narrow screens. Message search is not involved.
4. **No match**: shows `No conversations match`.

### W4. Exact destination
- **Main message**: opens the parent Conversation with `#message-<sequence>`. The full transcript is already loaded, so the target is in the DOM. It scrolls to centre, takes focus and is briefly highlighted. Jump to latest stays available, and new arrivals don't pull the view away (`nearEnd` stays false).
- **Thread reply**: opens the parent with `threadId=<thread>`, `threadMessage=<sequence>` and the root's hash. The existing thread panel opens on the correct root and reveals the exact reply with highlight and focus. No thread is created.
- **Read state**: opening a result adds no read acknowledgement. The existing visible-end rule still applies, so reading an old message never marks later messages read.
- **Unavailable target** (deleted, or moved out of reach): the existing `Unable to open Conversation` state, with Back returning to the results.

### W7. Filters: In, From, When (M6)
1. **Entry**: the filter row above results, with pills for `In`, `From` and `When`. Defaults are `All of <Workspace>`, `All participants` and `Any time`.
2. **Apply**: picking a value applies it immediately. The URL gains `in`, `from`, `when` or `start`/`end` while `q` stays the same, and results reload from the server.
3. **Chips**: an applied filter's pill is accent-styled and has its own × (`Remove In/From/When filter`). **Clear filters** appears once any filter is applied and removes all three, keeping the query.
4. **Custom range**: `When → Custom range…` opens a pending form with Start and End dates (whole local days). Apply is disabled until a valid range is entered. Cancel or Escape discards it. Once applied, the pill shows the range, and `Edit date range…` reopens the form.
5. **Summary**: `Results for "<q>" · Newest first · … in <scope> · from <name> · <when>` always describes what was applied.
6. **Destination and Back**: opening a match (W4) and pressing Back returns to the same filters and results. Refresh restores them from the URL.
7. **New query**: Enter in the top bar on the results view keeps From and When. In follows the top-bar chip.
8. **No results**: `No messages match "<q>" with these filters`, plus a Clear filters button.
9. **Narrow**: the pills wrap onto further lines at 390px. Native selects and date inputs are used, with no horizontal overflow.

### W5. States
| State | Behaviour |
| --- | --- |
| Before submit | Results route with no `q`: scope selector plus `Enter a search in the bar above.` |
| Loading | `Searching…` status. Query and scope stay visible. |
| No results | `No messages match "<query>"` with the current scope. |
| Error | Alert `Search failed.` with Retry, which repeats the same query and scope. Old hits are not shown. |
| Stale or out-of-order | Results are keyed by (Workspace, In, From, resolved since/until, query), so an old response can't overwrite a newer one. This is covered by a browser test that holds a From response. |
| Re-submission | An identical query and filters submitted again fetch fresh results; results already shown never change in place (D17). |
| Workspace switch | The top-bar draft and chip reset. A new Workspace's route never shows the old Workspace's results. |

### W6. Lifecycle and safety
- Searching and opening Snoozed or Archived results is read-only: no unsnooze, reopen, message, mention or agent wake.
- Excerpts are plain text; highlighting splits text nodes, so no HTML/Markdown from the body is rendered.
- No query logging or telemetry.

## Evidence log

| Date | Milestone | Check | Result | Link |
| --- | --- | --- | --- | --- |
| 2026-11-29 | M0 | Docs/mockup review only (no app tests) | ready for review | `mockups/` |
| 2026-11-29 | M1 | `pnpm exec tsc -b packages/storage-drizzle packages/control`; `node --test packages/storage-drizzle/dist/test/message-search.test.js` | 5/5 pass (memory + SQLite + HTTP) | C1–C9, C19 |
| 2026-11-29 | M2–M4 | `pnpm web:check`; `pnpm web:test search`; `pnpm web:test client-architecture` | pass; 7/7 + 7/7 | C7, C10, C13 |
| 2026-11-29 | M3–M5 | `pnpm web:test:browser search.spec.ts` (1 worker) | 2/2 pass (desktop flow, narrow) | C4, C10–C22 |
| 2026-11-29 | M3–M5 | Regression for the moved nav trigger, header padding and hash highlight: `sidebar-settings`, `activity-thread-navigation`, `pane-read-state` specs | 9/9 pass | C17, C18, C22 |
| 2026-11-29 | M5 | Local SQLite timing, 100k messages (~30 MB bodies), 20 Conversations, M-series Mac | Workspace: common term 178 ms, two terms 202 ms, rare/no-match full scan 143–198 ms; one Conversation 9 ms | S15 note |

| 2026-11-29 | M6 | `pnpm exec tsc -b packages/storage-drizzle`; `node --test packages/storage-drizzle/dist/test/message-search.test.js` (run 3×) | 7/7 pass each run (memory + SQLite filters, HTTP filters/400s) | C24–C29, C33 |
| 2026-11-29 | M6 | `pnpm web:check`; `pnpm web:test search` under `TZ=UTC`, `America/New_York`, `Pacific/Auckland`; `pnpm web:test client-architecture` | pass; 11/11 in each zone; 7/7 | C25, C30 |
| 2026-11-29 | M6 | `MINU_SEARCH_SCREENSHOTS=1 pnpm web:test:browser search.spec.ts` (1 worker) | 3/3 pass (v1 desktop, filters desktop, narrow + filters) | C11–C22, C30–C32 |

| 2026-11-29 | M6.1 | **Reproduction before the fix:** new `search.spec` "Search freshness" (1 worker) | **failed as predicted.** First submission: 4 hits, 1 request; after a new matching message was inserted and identical text was re-submitted with Enter, the new hit was not visible within 5 s (the cached result was reused) | C35 |
| 2026-11-29 | M6.1 | Same spec after the D17 fix | first fixed run failed on an extra request while opening a match (`useLocation()` reports the destination state while the page unmounts); fixed by keeping the results entry; then 1/1 pass, and 3/3 with `--repeat-each 3` | C35 |
| 2026-11-29 | M6.1 | `pnpm web:check`; `pnpm web:test search`; `pnpm web:test:browser search.spec.ts` (1 worker) | pass; 13/13; 4/4 | C35, C36 |
| 2026-11-29 | M6.1 | Case-folding probes (scratch DB, deleted): SQLite 3.45.1 `lower()`, FTS5 trigram, folded-column backfill/query on 100k synthetic messages | see [case-folding proposal](#case-folding-m7-approved-and-implemented) | C37 |

| 2026-11-29 | M7 | `pnpm exec tsc -b packages/storage-drizzle`; `node --test packages/storage-drizzle/dist/test/message-search.test.js` (run 3×) | 10/10 pass each run (memory + SQLite: scope, paging, filters, broader case on every insert path; HTTP; SQLite upgrade/backfill/reopen) | C7, C37–C40 |
| 2026-11-29 | M7 | First run of the new tests | 2 failures, both test defects: a row-count off by one (6 messages, not 7), and `EXPLAIN QUERY PLAN` leaving the test's long-lived libsql connection on a stale read snapshot. A fresh connection showed the row filled; the plan check now uses its own short-lived connection. Product code doesn't use `EXPLAIN` | C38 |
| 2026-11-29 | M7 | Persistence broadening (all message INSERTs and the migration chain changed): `thread-tasks`, `storage`, `authored-invocation-messages`, `threads`, `conversation-migration`, `v006-fixture`, `folders`, `folder-storage` (storage-drizzle `dist/test`) | 3, 11, 3, 3, 1, 1, 5, 15 pass; 0 fail | C38, C39 |
| 2026-11-29 | M7 | `pnpm web:check`; `pnpm web:test search` under `TZ=UTC`, `America/New_York`, `Pacific/Auckland` | pass; 14/14 in each zone | C36, C41 |
| 2026-11-29 | M7 | `pnpm web:test:browser search.spec.ts --workers=1` (no screenshot capture) | 4/4 pass | C11–C22, C30–C32, C35 |
| 2026-11-29 | M7 | Node 22.23 (ICU 78.2, Unicode 17): every code point checked for `toLowerCase()` changing UTF-16 length | only U+0130 `İ` | D5 fold |
| 2026-11-29 | M7.1 | Independent verifier (thread `conversation_01a22a114891717abfc30b5e09daf3eb`, logs `/tmp/channels-search-verifier/`) on `8ed88235…a289`: `independent-excerpts.mjs` | **2 defects.** (1) A 200-unit term was cut off in the excerpt on both adapters; (2) the excerpt began inside a ZWJ emoji (offset 163) | C41, C42 |
| 2026-11-29 | M7.1 | Same verifier script, unmodified, run after the fix | exit 0: both adapters `completeMatchedTermInExcerpt: true`; excerpt starts at offset 161, a grapheme boundary | C41, C42 |
| 2026-11-29 | M7.1 | `pnpm exec tsc -b packages/storage-drizzle`; `node --test packages/storage-drizzle/dist/test/message-search.test.js` (run 3×) | 11/11 each run (new excerpt unit test; long-term case through both adapters). The first run failed only on a test offset mistake: 172 `y` put the emoji exactly at the edge, so 170 was needed | C41, C42 |
| 2026-11-29 | M7.1 | `pnpm web:check`; `pnpm web:test search` | pass; 14/14. The browser spec wasn't rerun: fixture bodies are shorter than the window, and that early return is unchanged | C36 |
| 2026-11-29 | M7.1 | Cost probe, 50 excerpts of a 66k-unit non-ASCII body | grapheme lookup ≈ 1 ms per 100 edges; total ≈ 3.4 ms per excerpt, dominated by the existing `foldSearchText` of the whole body (≈ 2.8 ms), unchanged from M7 | — |

Not run: full workspace/web/browser suites, release checks, CI. Independent review (coworker, verifier) and required CI remain.

## Implementation notes

- Endpoint: `GET /workspaces/{workspaceId}/messages/search?q=&conversationId=&participantId=&since=&until=&cursor=` on the Conversations service,
  reached through the existing authenticated `/workspaces/*` gateway. Browser-only (requires the actor header); not in
  `docs/openapi.json`, which documents the agent API. The agent API search is untouched.
- Core: `packages/core/src/search.ts` (shared normalization, `foldSearchText`, excerpt, cursor fingerprint, projection), new
  `./search` package subpath for the web bundle. Storage: `searchMessages` on both adapters; SQLite uses the existing
  `messages(created_at, id)` index order and `instr(coalesce(search_text, lower(body)), term)` (M7, below).
- Web: `search-top-bar.tsx` (top app bar; mobile navigation trigger moved into it, so page headers no longer pad for a
  floating button), `search-page.tsx` (route `/app/workspaces/$workspaceId/search`), `find-conversation.tsx` (sidebar),
  Conversation header magnifier + Cmd/Ctrl+F, and `data-target-highlight` for any `#message-N` target (Activity and
  copied links also get it).


## Case folding (M7, approved and implemented)

**Approval.** In message 20 David approved the stored folded column and historical backfill (option A of the M6.1
investigation). Options B (FTS5 trigram) and C (ASCII prefilter + JS check) were not chosen; see the M6.1 evidence row.

**Fold: `foldSearchText(text)`** (`packages/core/src/search.ts`), used for query terms, the in-memory adapter, the stored
column, the excerpt anchor and the web highlight:
- per code point `toLowerCase()`: locale-independent, and without context-dependent rules such as final sigma;
- `ς` (final sigma) → `σ`, so `ΟΔΟΣ` finds `οδος`;
- `İ` (U+0130) → `i`, so `İstanbul`, `ISTANBUL` and `istanbul` all match each other. In Node 22 (Unicode 17), U+0130 is
  the only code point whose `toLowerCase()` changes UTF-16 length (checked over every code point). A future
  length-changing mapping keeps the original character, so the fold **always preserves UTF-16 length** and folded
  offsets address the original text exactly;
- ASCII-only text takes a fast path, and the result is identical.

**Remaining exceptions (documented, not defects):**
- No accent or diacritic stripping: `ecole` doesn't find `école`.
- No Unicode normalization: precomposed `é` (NFC) doesn't find decomposed `e`+U+0301 (NFD), and the reverse. A query for
  `e` does match a decomposed `é`, because the base letter is a literal substring.
- No length-changing folds: `ß` doesn't match `ss`/`SS`. `ẞ` (capital sharp s) does match `ß`.
- Turkish dotless `ı` stays distinct from `i`/`I`. There is no locale-specific (Turkic or Lithuanian) casing.
- Characters that `toLowerCase()` leaves unchanged but full case folding would map (e.g. `ſ` long s)
 aren't folded.
- The server folds with Node's Unicode tables and the browser highlight with the browser's. They agree for every
  established cased script. A character added in a newer Unicode version than one side supports could match on the
  server but not be highlighted, or the reverse. Rows written before a Node upgrade keep their stored fold.

**Persistence**
- Migration `packages/storage-drizzle/drizzle/0017_message_search_text.sql`: `ALTER TABLE messages ADD COLUMN search_text
  text` (nullable) and `CREATE INDEX messages_search_text_pending ON messages(id) WHERE search_text IS NULL`. The partial
  index holds only unfilled rows, so it is empty in steady state. `schema.ts` declares both, and `_journal.json` has
  entry 17.
- Every persisted message insert writes `search_text = foldSearchText(body)` in the same statement, so new messages are
  searchable atomically. All five sites are in `storage-drizzle/src/storage.ts`: `appendMessage` (main messages and
  thread replies without an idempotency key), `commitMessageOnce` (idempotent messages), `commitResponseOnce` (agent
  responses), `commitFocusedThread` (task seed) and `transitionFocusedThread` (task report in the parent). A repo-wide
  search for `INSERT INTO messages` / `insert(schema.messages)` outside tests finds no other writers. Message bodies are
  never updated. Thread context snapshots are JSON on `conversations` and are not searched (C6).
- Backfill `backfillMessageSearchText(client)` (`storage-drizzle/src/search.ts`) runs inside
  `DrizzleLibSqlConversationStorage.open()`, after `migrate()` and **before the storage is returned**. Search therefore
  never serves upgrade-era rows with partial folding, and a backfill failure fails the open instead of degrading
  silently. It selects `WHERE search_text IS NULL AND id > :after ORDER BY id LIMIT 500` through the partial index and
  writes each batch in its own write transaction, with `UPDATE … WHERE id = ? AND search_text IS NULL`. It is
  idempotent and resumable: an interrupted run leaves only NULL rows, which the next open continues. A repeat open with
  nothing pending is one index probe. A database opened with an older migrations folder, as upgrade tests do, has no
  column yet, so the backfill skips.
- **Explicit, bounded ASCII fallback.** The query is `instr(coalesce(m.search_text, lower(m.body)), :term)`. A row can
  only be NULL after `open()` if a pre-M7 binary wrote it against the migrated database. Such a row is still found,
  with ASCII-only folding, and is never dropped from results. It is filled on the next `open()`. The upgrade test
  covers this: `historique` still finds an un-filled `ÉCOLE Historique`, `école` does not until the backfill runs, and
  then it does.
- Cost (M6.1 probe, 100k synthetic messages): backfill ≈ 1.8 s once on upgrade; query ≈ 17 ms vs 32 ms for
  `instr(lower(body))`. Storage for message text roughly doubles, since `search_text` mirrors `body`. Message reads use
  explicit field mapping, so the column never reaches API payloads.

**Highlighting** (`packages/web/src/lib/search.ts` `highlightSegments`): it uses the same `foldSearchText` and literal
`indexOf`, so it marks exactly what the server matched, and because the fold preserves length, offsets are exact after
`İ` and emoji. Each mark widens to whole grapheme clusters (`Intl.Segmenter`, non-ASCII text only), so a decomposed
accent (`cafe` + U+0301) or an emoji ZWJ/skin-tone sequence (`👩‍💻`, `👍🏽`) is never split. What matched doesn't change.
The URL query is cut to 256 UTF-16 units, so a cut that would end on half a surrogate pair drops that half.

**Excerpts** (`searchExcerpt`, M7.1, fixes verifier findings 1–2): the server anchors on the earliest match under the
same fold, keeping the longest term on a tie. The window is 240 units, or the matched term plus 20 units of context on
each side when the term is longer; terms are at most 256 units, so the window is at most 296. One whole matched term is
therefore always visible. Both edges then move outward to the nearest grapheme cluster boundary (`Intl.Segmenter`,
non-ASCII text only) by at most 32 units each. A larger cluster, such as hundreds of stacked combining marks, is cut at
a code point edge instead, never inside a surrogate pair. `…` marks a cut edge. Bodies within the window, and the
120-unit thread preview, are unchanged.

**Agent API:** unchanged. No `agent-messages*` or `agent-mcp` paths are in the diff, and its own matching is untouched.
