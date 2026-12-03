# Browser/terminal PR integration

The user authorized committing the browser/terminal slice, opening a review-ready PR to start required CI, and then building thread tabs as a separate follow-up. The preserved source checkpoint is commit `9512ca3` on `codex/crew-browser-terminal`. Its earlier uncommitted-source fingerprints and evidence remain historical evidence, not a current-main pass.

Fetched main was `40bc472` (including PR 146's initial preview/terminal integration, PR 149's fixture port corrections, and PR 151's thread-presentation/message contract). The current merge preserves those changes, Runtime pin `713ad793c811d21df7e98a1eee1db35656065d8d`, current branding, thread presentation and all existing deletion gates. No Runtime checkout source or installed service changed.

Integration changes beyond conflict resolution:

- Resource scope stays independent from cwd and carries current deletion policy. Human compatibility endpoints retain explicit Stop while refusing new execution after deletion admission. Shared APIs capture terminal/browser creation generations before async admission.
- Persistent PTYs retain main's creation/deletion fences and replay purge. Saved descriptors cannot disappear from the deletion guard merely because tmux is unavailable; deletion fails closed until their state can be verified and stopped.
- Managed pages must be explicitly closed before conversation deletion. In-flight browser creation and stale admitted creates are fenced. Private owner/workspace/conversation profile sidecars allow profile removal after host recreation; deletion closes contexts and removes only validated, server-derived profile paths. Other conversation profiles survive.
- Retained preview tests use OS-assigned fixture ports. Terminal input goes through the new WebSocket, so the old HTTP-input interception/response fence is replaced by actual terminal output readiness.
- CI retains required Runtime integration variables and the existing job identities; its provisioned non-root macOS managed-adapter path remains intact. Dependencies were restored/reconciled after offline resolution lacked cached packages; the lockfile delta is confined to the added adapters/types.

Focused checks (macOS arm64): affected control compile and web types PASS; 41 affected web logic cases PASS; three selected CI source guards PASS; managed/local/remote UI specs 3/3 PASS (one worker, no retries; 14.2 s); fresh Vite production build PASS (6.24 s; existing large-chunk warnings).

The explicit backend/deletion/native integration run initially passed 31/32 cases. The one failure was the tmux socket assertion demanding exact0600 while tmux intentionally toggles owner execute when attached (`server_update_socket`, https://github.com/tmux/tmux/blob/master/server.c). The corrected check still requires owner read/write, matching owner UID and zero group/other permissions. The targeted persistence rerun passed3/3 (real continuing command/restore/Stop/unrelated survival, missing tmux ordinary PTY, saved-descriptor deletion guard), and the affected terminal deletion fence rerun passed1/1. Browser lifecycle deletion/profile isolation passed in the original run; a new provisioned real product-daemon Close-before-delete/profile-removal integration additionally passed1/1. Unchanged broad passing checks were not repeated. This is focused integration evidence; required PR CI and release/platform gates remain separate.

All changes remain source-only. Private live-note capability URLs/content/captures stay outside this checkout and PR. No merge to main, release/tag/deploy, installed-service update or new Crew Workspace/Conversation/agent is authorized or performed by this checkpoint. Thread tabs will be developed on a separate follow-up branch after this PR starts CI.


PR155 first CI run passed all three browser shards, their aggregate, and release packaging; both verify jobs exposed the same existing exact-object inspection-capabilities assertion. The daemon now intentionally advertises two additional bound control URLs. The assertion was extended to require those exact browser/terminal URLs while retaining the inspection URL and all authority/no-side-effect checks. Only the affected production-daemon inspection round-trip is rerun locally; new CI verifies the resulting parent commit.
