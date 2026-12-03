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
