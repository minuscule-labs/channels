# Thread tabs and responsive conversation layout

Parent: ready PR155, `codex/crew-browser-terminal` at `20d25b0`. Follow-up source covers web UI/model/preferences and, in the unified-search refinement below, optional message-search ordering in the API and both storage adapters. No backend schema, Runtime, installed-service, product workspace or agent changes.

Threads share the existing work pane with terminals, managed browsers and previews. Open in tab is available from thread navigation and the thread view; opening an ordinary thread while tools are visible also uses that pane. Closing a thread tab removes its pin, without deleting, archiving or stopping anything. Open in main view preserves the existing thread route.

Up to eight pins are stored as validated references, scoped to the signed-in human and workspace in this browser. They restore across conversations and reloads, with explicit pane hiding respected. They are not synced across devices. Live metadata must match the reference's workspace and parent before the thread content renders. Missing/deleted/inaccessible references show unavailability; storage write failure keeps pins usable for the current page session. Thread content remains mounted while switching tabs, preserving drafts and scroll; hidden tabs cannot acknowledge reads.

The screenshot's cramped three-column case now has one auxiliary pane. Split sizing uses the actual conversation container, rather than viewport width: at least 900px of available content for a split, otherwise an overlay. Headers wrap when their own pane gets crowded. This accounts for the navigation sidebar and nested thread content. The regression verifies a parent width above 400px at a 1280px viewport, reachable controls, no horizontal document overflow, and overlay behavior at 1100px. A separate 390px interaction verifies pin controls and return to the parent.

Focused local results, one browser worker and no retries:

- `pnpm web:test thread-tab-pins work-surfaces thread-selection`: 33 passed.
- `pnpm web:check`: passed.
- `pnpm --filter @minu/channels-web build`: passed. Existing large-chunk warning remains.
- Selected `thread-tabs.spec.ts`, `pane-read-state.spec.ts`, `thread-selection.spec.ts`, `work-surfaces.spec.ts`: five passed in 14.1s. Covers terminal-first ordinary thread opening, responsive sizing, two thread tabs, real PTY marker and explicit Stop, pin restoration, drafts/scroll, read ownership, main-view promotion, scoped stale references, failed pin persistence, and existing preview detach/reopen behavior.

The browser command used isolated fixture ports 59010–59014 and the title filter `thread tabs preserve|thread pins respect|split-view read ownership|thread selection: restores|real terminal serves`, with `--workers=1 --retries=0`. Controlled screenshots were inspected under `/tmp/crew-thread-tabs-layout-ui/`; no user screenshot, private note or credentials were copied into repository evidence.

Harness corrections during development: scroll preservation initially targeted the inner log instead of its scroll viewport; corrected to `.minu-scroll` with an asserted 200px offset. A blanket localStorage-getter block crashed unrelated existing app storage access before reaching pins; the focused persistence-failure case now rejects only writes to the new pin key. This does not claim the entire application supports a globally blocked storage getter. All five affected browser checks were rerun after the responsive layout change and passed.

These are focused local results. Required PR CI provides broad integration coverage; merging, release packaging acceptance and deployment remain separate gates.

## Workspace search and pane space refinement

The user identified the right thread/terminal pane as cramped and requested modal search from an icon beside the workspace dropdown. Desktop conversation views now omit the 48px global search row. The workspace magnifier and Cmd/Ctrl+K open a modal with debounced, bounded quick results; contextual search and Cmd/Ctrl+F retain the parent-conversation scope. Advanced search carries the draft and scope to the existing full results/filter route. That route keeps its query editor, filters, history and pagination. Result-link rendering is shared, so exact parent-message/thread-reply destinations and safe excerpt highlighting remain consistent. Search is still available from mobile navigation and the settings sidebar; closing a mobile-launched modal returns focus to a visible launcher.

The shared pane and ordinary thread drawer now use up to 60% of available conversation width, capped at 48rem while preserving at least 25rem for the parent in a split. Narrow message gutters and avatars reduce wasted horizontal space below 640px of pane width. Reading text stays 14px. Header actions stay grouped and right aligned when the title moves onto its own row.

The initial follow-up CI at `767c517` passed both platform verification jobs and packaging, but its browser shard found the close button no longer anchored to the right edge after header wrapping. Grouping the controls fixes that regression. The layout assertion still checks the right edge, icon centering and participant/close alignment, and now permits the intentionally wrapped title row. The affected conversation-thread flow passed locally on desktop and mobile after the correction. Parent PR155 at `20d25b0` has all required CI checks green.

Focused refinement checks: all five search flows plus the thread-tab flow passed (six tests, 15.7s); the corrected existing conversation-thread flow, modal handoff and thread-tab flow passed (three tests, 11.2s). Final mobile focus and pane width/font/avatar assertions passed (two cases); the settings-launcher case initially used an incorrectly compacted ID on a legacy `/app` URL and was corrected to the existing public `/workspaces` format, then passed alone (one case, 5.0s). The final production build/typecheck passed (7.51s Vite build). Existing large-chunk build warning remains. Browser fixture ports and one-worker/no-retry policy are unchanged. Controlled final screenshots were inspected under `/tmp/crew-search-modal-verified-ui/` and `/tmp/crew-search-modal-settings-rerun/`; user attachments were not used as repository artifacts. Required CI for the updated follow-up is still pending.

## Resizable split and merged thread controls

The user accepted the next refinement: a resizable split and a simpler thread header. A shared split component now sizes either the work pane or the ordinary thread drawer. It supports pointer capture, keyboard arrows (Shift for larger steps), Home/End, Enter/double-click reset and Escape cancellation of a drag. The separator exposes an accessible range and instructions. It preserves the 400px parent and 360px side-pane minima, with the existing 900px content threshold for an overlay. A saved ratio follows available content width and is clamped on smaller windows. Preferences are local to this browser, signed-in human and workspace; unavailable storage does not prevent resizing. Selection and iframe pointer handling are suppressed only during an active drag.

Pin/unpin and Open in main view are compact, labelled buttons in the thread header. The separate thread toolbar is removed, recovering one row. Existing tab selection, close/unpin semantics, main-view navigation and draft/read ownership remain intact.

The previous CI revision `d138d4e` exposed two stale test selectors: an exact class-order assumption for the continuation timestamp, and a deletion text locator that also matched the new thread label. Assertions now verify the timestamp classes independently of order and scope the deletion message to the actual timeline. The same delivery controls and deletion behavior are still checked.

Focused local verification:

- `pnpm web:test conversation-split conversation-timeline`: 22 passed, including the CI timestamp assertion.
- `pnpm web:check` and production web build: passed (9.01s Vite build; existing large-chunk warning).
- Selected thread-tab, ordinary-thread, read-ownership and deletion flows: five passed in 13.7s, one worker/no retries. Exercises pointer resizing followed by real terminal input, keyboard bounds/reset, drag cancellation, compact header actions, narrow overlay behavior, pin/storage fallback, read ownership and deletion.
- Two affected flows rerun after adding explicit saved-width-on-reload and ordinary-drawer keyboard assertions: two passed in 11.7s. No full local suite repeated.

Inspected final controlled screenshots under `/tmp/crew-resizable-pane-final-ui/`, including desktop and mobile thread views. Updated PR CI remains required; these results do not claim a full integration or release pass. No installed-service, Runtime, merge or release changes.

## Compact header popup and matching search control

The user then requested popup actions on smaller panes, removal of the redundant workspace subtitle, smaller titles and a search icon matching adjacent controls. Secondary actions now move into a labelled popup at 640px of pane width; wider panes show the same controls inline. Threads, Participants and Close remain directly accessible. Only one live copy of the controls is rendered. Hidden panes close their popup. The popup supports button keyboard activation, Escape/focus restoration, pinning and search-modal handoff. Headers use 13px titles without the workspace subtitle; message reading text remains 14px. The workspace search icon shares the borderless 36px header-control styling and focus treatment of adjacent navigation controls.

Six of seven selected compact-header checks passed initially; the workspace-context test exposed an incorrect test variable introduced while replacing subtitle assertions. Corrected it to the existing workspace record. The three affected/context flows then passed (22.5s), including reconnect/roster context, named Conversation navigation, and thread-tab resizing with compact-popup search handoff. The other selected checks covered mobile navigation, ordinary thread layout, split read ownership, workspace search styling and compact pin/storage fallback. Final typecheck and production build passed (7.15s Vite build; existing chunk-size warning).

Inspected controlled screenshots under `/tmp/crew-compact-header-ui/` and `/tmp/crew-compact-header-final-ui/`. Updated required CI is pending. No broad local suite, release packaging or installed-service change was performed for this refinement.

## Uniform headers and lifecycle indicators

The Active pill is removed from both conversation and thread headers; Snoozed and Archived remain visible. Navigation, conversation, work-tab, participant, settings-navigation, search-editor and search-modal title bars now share a 48px header rule. Runtime/back-navigation errors render below their header so longer warnings remain visible without stretching the chrome. Document-content headings retain their natural layout.

The focused lifecycle, uniform-height/thread-tab, search and participant-status recovery flows passed (four tests, 12.0s; one worker/no retries), and web typecheck passed. Header geometry is checked with the roster visible and with a thread beside the parent; the search modal and advanced editor each assert 48px. The modal flow was rerun after adding its shared title-bar class. Controlled header screenshot inspected under `/tmp/crew-uniform-header-ui/`.

Previous CI at `9535403` showed that restricting the deletion text locator to the timeline was still insufficient because the thread title lives in the same log. The assertion now targets `.message-markdown` and explicitly waits for the identically titled thread link before checking the body, removing the timing-dependent ambiguity. That focused deletion flow passed (one test, 4.4s). No deletion semantics changed. Required CI on the new revision remains pending; no broad local suite/build/release check was repeated for this small DOM/CSS refinement.

## Workspace creation in Account settings

The folder-plus creation trigger is removed from workspace navigation. Search occupies that rightmost slot, leaving more room for the workspace dropdown. Its foreground now uses the main text token: the old generic header-icon rule forced a muted color while adjacent controls inherited the main foreground through the shared button reset. The search test compares its computed color with an adjacent control in both dark and light themes, and checks its right-edge position.

Account settings exposes Add Workspace as a labelled text action in its page header. It reuses the existing creation dialog and authorization/intent/receipt behavior, including preset review and recovery. The automatic first-workspace onboarding dialog remains available. No creation API or persistence format changes.

Focused checks passed: seven selected single-worker/no-retry UI cases in 24.5s, covering the settings entry point and actual fixture creation/rename, mobile access before the first workspace, search color/position, desktop/mobile navigation, cancel/reopen and partial-creation recovery. Web typecheck and production build passed (11.60s Vite build, existing chunk-size warning). Controlled screenshots are under `/tmp/crew-account-workspace-entry-ui/`.

The preceding CI revision `4bf526e` reported an unread Retry timing failure. The test could observe the old enabled state before a deliberately failing retry began. A controlled failed-response barrier now verifies the disabled busy phase and completion before the succeeding keyboard retry. Its focused check passed (one test, 4.4s), retaining both unread-count assertions and the no-read-request assertion. Production inbox behavior is unchanged. Updated required CI remains pending.

## Unified search and lighter message chrome

The preceding target `cb53f56` passed all seven required CI jobs (run `47108097962`), including both platform verification jobs, browser shards and packaging. The following refinement requires fresh same-target CI.

One modal now finds authorized conversation titles and message text. Everything, Messages and Conversation titles replace the separate sidebar finder; title results include non-active lifecycle labels, safe highlighting and keyboard navigation. Advanced handoff and the URL retain the selected match type and scope. Title-only mode disables/clears message-only filters and sends no message-search requests. The results-page launcher focuses the query without silently changing its type or scope. A pending custom range closes when the match type changes. Title-loading errors remain visible and retryable. The advanced view subscribes to the shell's existing lifecycle map so labels also update after reload without extra lifecycle requests.

Conversation grouping uses server ordering across all message pages: ASCII-folded parent name, binary parent ID, then newest time/ID. Replies stay with their parent. The optional sort participates in query keys and cursor fingerprints; default newest-first cursors retain their previous version and fingerprint. Both memory and SQLite adapters are covered with interleaved results spanning three pages, duplicate folded names, Unicode ordering, replies, workspace isolation and mismatched cursors. No schema migration or authority change.

The sidebar heading is Conversations. The empty composer starts at one line, grows with its draft and retains the existing height cap. Delivery status sits in message metadata rather than reserving a body-side column. Delivery popups, steering, drafts, keyboard actions and read ownership retain focused coverage.

Focused local verification:

- `pnpm exec tsc -b packages/storage-drizzle packages/control`: passed.
- `node --test packages/storage-drizzle/dist/test/message-search.test.js`: 13 passed, including default pagination/filter/authority contracts, new global conversation ordering in both adapters, HTTP/client wiring and migration/reopen coverage.
- `pnpm web:test search conversation-timeline`: 35 passed.
- `pnpm web:check` and `pnpm web:build`: passed (8.89s Vite build; existing chunk-size warning).
- All six search browser cases passed in 17.2s, including the new unified/title-only/group/history flow and existing exact destinations, scoped shortcuts, freshness, stale responses and mobile wrapping.
- Seven selected composer, creation, sidebar, delivery/steering and thread-tab cases passed in 27.8s. Empty composer height and growth, mobile draft restoration, metadata/status geometry, thread draft/read ownership and fixture workspace creation were verified.
- After refining title-error presentation and pending-range cleanup, the two affected filter/unified-search cases passed in 7.8s. No broad passing suite was repeated.
- After sharing live lifecycle metadata, the unified-search flow (including Archived after reload and zero title-only message requests) passed alone in 5.7s. Final web typecheck and production build passed (5.97s Vite build, same chunk-size warning).

All browser runs used one worker and no retries against isolated fixture data. Controlled screenshots were inspected under `/tmp/crew-unified-search-ui/`, `/tmp/crew-unified-search-final-ui/` and `/tmp/crew-unified-compact-ui/`. No user attachment or private credentials were copied into repository evidence. Updated PR CI remains required; these focused results are not a full integration/release pass. No installed service or Runtime was changed.

### CI layout-fixture corrections

CI on `8e22605` passed both platform verification jobs, packaging and browser shards 1/3 and 3/3. Shard 2/3 passed 105 cases and failed two assertions tied to the old layout. Folder navigation still expected the removed repeated workspace heading; it now checks the selected workspace ID and a conversation link from that workspace before returning. The read-state fixture assumed six expanded notices would hide the message at 500px height; the shorter composer now leaves it visible. Its viewport is 460px so the same explicit collapsed-visible/expanded-hidden assertions exercise the original scenario, with durable unread/read-sequence and reload persistence assertions retained. No production behavior changed.

Only those two browser cases were rerun: both passed in 7.1s with one worker/no retries (`conversation-folders.spec.ts` and `pane-read-state.spec.ts`, title filter `representative related work|reading the timeline end`). Updated same-target CI remains required. No application build, broad local suite or packaging run was repeated for these test-only corrections.

## Plain conversation titles

The user requested removing the decorative leading `#` from the conversation title. The shared conversation header now renders the actual name directly; thread names keep their existing display behavior. Existing browser heading selectors were updated to the plain title. Web typecheck passed, and the existing contextual-search/exact-destination and thread-tab flows passed (two cases, 12.1s, one worker/no retries), covering navigation, parent headers, thread promotion and narrow-pane access. No new test or broad local suite/build was needed for this text-only UI change. Updated required CI remains the integration gate.

## Compact message-level reply links

Before publication, the user requested returning each starting-message link to its reply icon and count, without the long thread title. The visible title span is removed; the thread name remains in the tooltip, delegated-thread accessible label, Threads menu and thread header. Counts, unread badges, per-thread links and navigation are retained. Existing coverage now asserts the link's text contains only the reply count, updates from `1 reply` to `2 replies`, opens the thread and remains available before permanent deletion.

Focused checks passed: `pnpm web:test conversation-timeline` (18 tests), web typecheck, and the existing conversation-thread and deletion browser cases (two passed in 7.0s, one worker/no retries). No broad local suite or extra build was repeated. Controlled screenshots are under `/tmp/crew-compact-reply-ui/`. The already-created 0.0.53 tag remains an unpublished draft; 0.0.54 is prepared to include the refinement, with required PR/main/tag and exact-artifact acceptance gates still applicable.

CI at `337068b` passed both platform jobs, packaging and two browser shards. The remaining shard found three legacy acceptance cases whose `rootAction` helper still asserted visible root-title text on the link. Those assertions now require the exact live reply counts (including each thread independently), preserving their draft isolation, durable retry-key, peer-reply, reload and manual-summary checks. All three affected cases passed locally in 7.9s with one worker/no retries. This correction changes tests/docs only; fresh same-target CI remains required.

All seven PR checks passed on corrected head `f42737a`. Concurrent PR164 then merged a separate 0.0.54 preparation with Runtime `25bfec20eec1a27b512925b2ace5de674936a4a5`, causing release-note/changelog conflicts. The owner explicitly authorized direct coordination and one combined release. That chat confirmed holding tag/publication/installation and remains the sole release owner. PR162 preserves the new Runtime pin and Claude follow-up/upgrade guidance while combining both sets of release notes. Its UI implementation is unchanged; metadata/link/conflict review is the focused local check for this merge. Required fresh combined CI covers the inherited Runtime integration. The publisher must use the final combined main commit and its exact CI result, then run exact-artifact acceptance; the old main candidate does not authorize the final tag.
