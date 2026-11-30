<!-- Retrieved from https://notes.minusculelabs.com/notes/note_01a20ab7414e75539fae74acbbb819e3. Historical draft: David has since authorized starting implementation and added conversation-name lookup. Use the latest Search conversation direction when these differ. -->

# Search v1 — Slack-style entry points, shared search experience

**Status:** Draft for human review. Not an implementation approval or task breakdown.

**Outcome:** Find a message anywhere in the selected Workspace, or within one Conversation, then open the exact message in its original context—including thread replies.

## 1. Agreement and review boundary

### Confirmed from the Conversation
- Follow Slack’s pattern of multiple entry points into one search experience.
- Provide persistent Workspace search and contextual “Search this Conversation.”
- Search messages, including thread replies.
- Results identify the author, date, Conversation, and matching text.
- Selecting a result opens the correct Conversation/thread and jumps to the matching message.
- Keep conversation switching separate from message-history search.
- Start within the selected Workspace. People search, attachment contents, advanced operators, and cross-Workspace search are not prerequisites.
- Write and review this specification before creating implementation tasks.

### Proposed defaults—not yet individually approved
| Decision | Proposed v1 default |
| --- | --- |
| Results layout | Dedicated Workspace search view in the main content area; existing navigation remains available. |
| Matching | Case-insensitive literal terms; all whitespace-separated terms must occur in the same message, in any order. |
| Ordering | Newest messages first, with a deterministic stable-ID tie-breaker. |
| Conversation scope | Main timeline plus all its thread replies. |
| Search from an open thread | Scope to its parent Conversation, including all sibling threads; thread-only scope is deferred. |
| Lifecycle | Include Active, Snoozed, and Archived Conversations by default. |
| Execution | Explicit Enter/Search submission, not search-as-you-type. |
| Pagination | 50 results per page with Load more; no required exact total count. |

The Slack reference is an interaction model, not a commitment to reproduce its entire search syntax or UI.

## 2. Scope

### Included
1. Workspace-wide search of durable public message bodies.
2. Conversation-scoped search using the same query and results components.
3. Contextual keyboard access.
4. Results with safe text snippets and matching-term emphasis.
5. Reliable navigation to main-timeline messages and thread replies.
6. Empty, loading, no-results, failure, and unavailable-target states.
7. Desktop and narrow-screen access, keyboard operation, and focus handling.

### Explicitly excluded
- Conversation/person quick switcher and Cmd/Ctrl+K behavior.
- People, agents, Conversation names, or files as independent search result types.
- Attachment filenames, OCR, attachment contents, filesystem/repository content, MinuNotes, and external services.
- Runtime transcripts, tool history, private agent instructions/configuration, diagnostics, and credentials.
- `in:`, `from:`, date filters, quoted-phrase grammar, Boolean operators, regex, stemming, fuzzy matching, semantic/vector search, and relevance ranking.
- Cross-Workspace search, saved searches, recent-search history, query analytics, and live streaming of results.
- Thread-only search, Copy link actions, or a general timeline pagination/virtualization redesign.

## 3. Entry points and scope

| Entry point | Initial scope | Behavior |
| --- | --- | --- |
| App-shell search control | Selected Workspace | Opens the shared search view and focuses its query field. Available from Conversation and agent-management screens. |
| Magnifying-glass action in the Conversation header | Current parent Conversation | Opens that same view with Conversation scope already selected. |
| Cmd+F on macOS / Ctrl+F elsewhere | Current parent Conversation | Same contextual action while the Conversation view owns the shortcut. Do not intercept unrelated dialogs/form-specific handling; do not override browser find outside supported application views. |

- Desktop: persistent search field/trigger in the app shell, visually distinct from Conversation administration.
- Narrow screen: persistent search icon opening the same full-width search view. No separate mobile feature set.
- The visible scope identifies the Workspace and, when selected, Conversation. Names are labels; stable IDs identify scope.
- Clearing Conversation scope broadens the same query to the selected Workspace. Choosing another Conversation narrows it again.
- Never silently broaden to other Workspaces or silently search only currently loaded messages.
- Switching Workspaces clears the old query/results/scope. An in-flight old response must not appear in the new Workspace.
- Do not add explanatory helper text or a tutorial. Use concise labels, accessible names, and necessary status/error messages only.

## 4. Search view and interaction

### Submit and revise
1. Open search from either entry point.
2. Enter a query; choose Workspace or one Conversation as scope.
3. Press Enter or activate Search.
4. View results; change the query or scope and submit again.

Proposed query rules:
- Trim surrounding whitespace; split nonempty input on whitespace.
- Each term matches a literal, case-insensitive substring of the stored message body. All terms must match that same body; terms cannot be satisfied by separate messages.
- Search includes Markdown/code source in the body. It does not search author names, dates, Conversation names, or attachment metadata.
- Punctuation is literal. Query text must never become SQL, HTML, regex, or a full-text-query expression.
- Empty/whitespace-only input does not fetch results or list the entire transcript.
- Proposed maximum: 256 query characters, consistently enforced by UI and server.
- Backend selection must not silently change these matching rules. If a different tokenizer/matching model is wanted, revise the spec first.

Examples:
| Query | Expected behavior |
| --- | --- |
| `deploy failed` | Matches a message containing both “deploy” and “failed,” including “failed deploy”; case does not matter. |
| `src/router.tsx` | Matches that literal path substring in a message. |
| `in:general` | Literal text, not a scope operator. |
| `%` or `_` | Literal characters, not wildcard matching. |

### Result content
Each message produces at most one result containing:
- Author display label, with the existing fallback for historical/missing participants.
- Timestamp.
- Parent Conversation name and lifecycle badge when Snoozed or Archived.
- Plain-text body excerpt containing a match, with safe matching-term emphasis.
- Thread indicator for replies.
- Stable message ID, message-stream Conversation ID, message sequence, and parent/thread-root identifiers as needed for navigation.

Do not return/render copied thread-context snapshots as additional messages. A parent message appearing in multiple captured thread contexts remains one searchable message.

### Ordering and pagination
- Sort by message creation time descending and stable message ID as the tie-breaker. Do not compare local message sequences across different Conversations.
- Use bounded pages and a continuation cursor bound to the query, Workspace, scope, and ordering.
- Load more appends without duplicates. New arrivals must not reshuffle already displayed pages or make existing results disappear; they become visible on a fresh submission.
- An invalid/mismatched cursor produces a controlled error, not a broadened query.
- No exact total count or sort selector is required.

### States and navigation
- Before submission: query/scope controls, no unrelated history dump.
- Loading: visible progress; preserve query and scope.
- No results: concise no-results state.
- Failure: visible error and explicit retry preserving the submitted query/scope. Do not display stale hits as if they belong to a newly submitted query.
- Out-of-order responses must not replace newer query/scope results.
- Escape exits search; restore the invoking view/focus when it still exists.
- Browser Back from a selected result restores query, scope, loaded results, and result-list position within the current app session.
- Narrow-screen results use the same behavior rather than a cramped side panel.

## 5. Opening a result: required end-to-end behavior

### Main-timeline result
1. Navigate to its Workspace and parent Conversation.
2. Ensure the matching message is loaded, even when it is not in the current client cache/window.
3. Scroll to the exact message, apply a temporary visual highlight, and move accessible focus appropriately.
4. Preserve surrounding message context and existing jump-to-latest behavior.

### Thread-reply result
1. Open the parent Conversation.
2. Open the existing thread attached to the correct root message.
3. Load and reveal the exact reply, with temporary highlighting and appropriate focus.
4. Do not create a thread or substitute a similarly worded message in another stream.

### Safeguards
- Stable message IDs, not body text or DOM position, identify the destination.
- Preserve the target in application navigation state/URL so refresh can reopen the same destination. No new public sharing UI is required.
- New messages, resize events, or initial timeline anchoring must not immediately pull the user away from the target.
- Opening search or rendering snippets does not advance read/unread state. Opening an old result must not mark later unseen messages as read merely because they were fetched; normal visible-timeline rules still apply.
- Searching/opening a result does not post messages, mention participants, start/restart/wake agents, change membership, unsnooze, or reopen an Archived Conversation.
- Archived hits remain read-only; Snoozed hits remain snoozed.
- If a destination is no longer available, show a controlled unavailable state and keep a route back to results. Do not expose inaccessible content or silently jump to the latest message instead.

## 6. Data and security boundary

- Search the durable collaboration message store, not a browser-only filter of loaded timelines.
- Apply the existing authenticated product read boundary and selected Workspace constraint before returning hits, snippets, or pagination information. Do not invent a new “must participate in the Conversation” access rule.
- Validate that a requested Conversation belongs to the requested Workspace, including inherited parent/thread relationships.
- Search stored message rows once. Thread context is reference data, not another searchable transcript.
- Public main and thread messages from humans, agents, and services are eligible; private execution data is not.
- Opening a result reuses existing read checks rather than trusting a previous hit.
- Search requests are read-only. Do not add query/body logging or telemetry as part of this work.
- Parameterize database queries and safely render excerpts. Preserve the loopback/authentication/Host/Origin boundaries.

## 7. Implementation guidance—not a finalized file checklist

Prefer one workspace-scoped search operation with an optional Conversation scope, one result contract, and one shared UI. Do not build independent Workspace and Conversation search engines.

Likely affected boundaries:
| Area | Existing reference |
| --- | --- |
| Public request/result types, service, client, HTTP | `packages/core/src/{types,storage,conversation-service,client,http-server}.ts` |
| Durable storage and optional migration | `packages/storage-drizzle/src/{schema,storage}.ts` |
| Authenticated browser gateway | `packages/control/src/local-web-server.ts` |
| Persistent entry point, routes, contextual action | `packages/web/src/components/{app-shell,conversation-page}.tsx`, `packages/web/src/router.tsx` |
| Message reveal, highlighting, read/scroll behavior | `conversation-page.tsx`, `conversation-timeline.tsx`, existing message/query utilities |

Keep the in-memory and durable storage implementations behaviorally consistent. Prefer the simplest local database implementation that meets the agreed semantics and a representative data check. An external search service, new framework, background indexing service, and client-side download of all transcripts are not warranted.

If an index/migration is justified by measured data volume, retain exact agreed semantics, include historical backfill and atomic visibility for newly committed messages, and verify restart/upgrade behavior. No indexing strategy is approved merely by this draft.

### Repository observations
Inspected working checkout based on `d5684e0d2165f75b48273f615602452b466175c2`; it contains substantial uncommitted ongoing work. These observations describe that working tree, not a clean committed baseline:
- AppShell already selects a Workspace; no search view is wired into the inspected router.
- Durable messages have stable IDs, per-stream sequence, author, body, and creation time.
- Threads are separate Conversation/message streams with a parent/root relationship and a frozen context snapshot.
- Message-list reads support before/after sequence and bounded limits; the current page also contains a DOM-only focus helper. Neither alone proves reliable arbitrary-message navigation.
- Lifecycle docs specify read-only Archive and blocked agent admission while snoozed/archived.

Re-read affected files and reconcile concurrent changes before tasking/implementation. This work must not overwrite unrelated ongoing changes.

## 8. Acceptance and proportionate verification

| ID | Acceptance criterion | Primary evidence |
| --- | --- | --- |
| S1 | Both UI entry points use one experience with the expected initial scope. | Focused browser interaction. |
| S2 | Workspace search finds historical main messages and thread replies; another Workspace’s messages never appear. | Real database/API fixtures, including negative isolation cases. |
| S3 | Conversation scope includes its replies but excludes other Conversations and their threads. | Storage/service contract cases. |
| S4 | Matching, empty input, punctuation, query limit, and case behavior follow section 4. | Focused storage/API tests; shared normalization tests if needed. |
| S5 | Parent messages are not duplicated through captured thread contexts. | Database/thread fixture. |
| S6 | Ordering and multiple pages are stable, without duplication or skipped pre-existing hits during concurrent inserts. | Database/API pagination cases. |
| S7 | Clicking an uncached/old main-message result reveals that exact message; refresh preserves the target. | Browser test exercising real message loading. |
| S8 | Clicking a reply opens the existing correct thread and reveals the exact reply, not just the root/latest message. | Browser thread fixture. |
| S9 | Live arrivals/resize do not steal historical-result position; search does not incorrectly clear unread state. | Focused browser regression around existing scroll/read behavior. |
| S10 | Snoozed/Archived hits can be read without lifecycle changes, writes, or agent admission. | Boundary tests; representative browser check. |
| S11 | Empty, loading, no-results, failure/retry, stale-response, and unavailable-target states preserve scope and behave safely. | Component/API tests plus representative browser wiring. |
| S12 | Keyboard/focus behavior works; narrow screens expose the same controls and results. | Representative desktop keyboard and narrow-screen browser checks. |
| S13 | Back restores the results context; Workspace switching cannot display late results from the previous Workspace. | Browser/state tests. |
| S14 | Search cannot return private Runtime/tool/configuration data or cross the existing authenticated read boundary. | Gateway/contract negative cases and code inspection. |
| S15 | Newly committed and historical persisted messages are searchable after restart. If indexing changes storage, upgrade/backfill is covered. | Durable-storage integration evidence. |

While building, run changed-area tests and relevant type checks. Broaden early at the database/authentication boundaries because this introduces persisted-history reads across multiple Conversations. At integration, satisfy repository-required CI/build gates once against the combined target; do not rerun full suites after every slice.

Before implementation sign-off, choose and record a representative local transcript size and observed query timings. No unsupported performance claim or arbitrary indexing requirement is made here.

**Current evidence:** Source/document inspection and specification review only. No implementation changes or application tests were performed for this draft.

## 9. Review agenda and next step

Confirm or revise these defaults before tasking:
1. Dedicated results view rather than a side panel.
2. Literal all-terms matching and newest-first ordering.
3. Active, Snoozed, and Archived history included by default.
4. Contextual scope includes the parent Conversation and all replies, even when invoked inside a thread.
5. Explicit submit, 50-result pages, and no advanced filters in v1.

After human review, Foreman can create linked Board tasks and milestones using Backlog → To Do → In Progress → In Review → Done. Finish the agreed task/milestones before Coworker reviews implementation direction; after approval, Verifier performs the applicable LEVVS V&V and code review.

**No Board tasks have been created and implementation has not been started by this specification.**
