# Thread tabs

The user approved a separate follow-up after committing/opening the managed browser/terminal PR. Base is `20d25b0` on `codex/crew-browser-terminal`, published as ready PR155 with required CI running. Work proceeds on `codex/crew-thread-tabs` in the same checkout and existing MinuCrew Engineering Conversation. No new product Workspace, Conversation, agent, Runtime change or installed-service update.

Use t3code's shared work-pane pattern: a thread is a peer of Browser/Terminal/App preview. Keep the parent visible. Existing thread links/drawer behavior remain available; explicit Open in tab promotes an existing thread into the work pane. Pins are this browser's per-human/per-workspace navigation preferences, retained across conversations/reloads; they do not change thread lifecycle/participants/permissions or sync to other devices.

- [x] Extend the existing tab model with validated thread references and deduplication. Persist bounded pin references (no message content) scoped to signed-in human/workspace. Storage failures keep navigation usable; stale/deleted/cross-workspace references show honest unavailability.
- [x] Add Open in tab from thread navigation and the existing thread view. Preserve main-view navigation with proper route scoping. Add pin/unpin and close (which removes its pin) without archive/delete/agent actions.
- [x] Render existing thread content inside a tab, retaining drafts/scroll while switching tabs. Preserve private resource scope and avoid recursive work panes. Only the selected visible thread and explicitly interacted parent can acknowledge reads; hidden tabs must not mark unread content read.
- [x] Restore important pinned threads on workspace navigation and reload, honor explicit work-pane hiding, preserve existing browser/terminal detach/reopen semantics, keyboard tab navigation and representative narrow-screen access.
- [x] Run focused tab/pin/state logic, relevant web types, one new single-worker/no-retry real UI flow plus the existing focused pane-read ownership/selection and tool-tab regressions as justified. No backend or new persistence schema is planned. CI handles broad integration; do not repeat full suites or release packaging locally.
- [ ] Publish the separate follow-up PR against the parent branch and inspect required CI. Fixture screenshots and focused evidence are captured; no merge/release/deploy without its gates.

Expected source: existing conversation-work-pane, conversation-page, thread-menu and work-surfaces helper; new thread-tab view and small pin-preference helper if needed; existing web logic tests plus a focused thread-tabs browser spec. Styles only for actual tab/thread layout needs. Root owns source/checks; any existing Crew review is read-only on an immutable commit, never a second source writer.

The user also requested correction of the cramped open-thread layout and supplied a screenshot. Opening a normal thread while tools are open now reuses the work pane. Container queries use available conversation width (900px split threshold), with a wrapping header below 480px pane width. The thread drawer follows the same content-width threshold when tools are absent.
