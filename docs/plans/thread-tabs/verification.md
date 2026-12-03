# Thread tabs and responsive conversation layout

Parent: ready PR155, `codex/crew-browser-terminal` at `20d25b0`. Follow-up source is limited to web UI/model/preferences, focused tests and these documents. No backend schema, Runtime, installed-service, workspace or agent changes.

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
