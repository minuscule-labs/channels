# MC-09 rich hosted application: review evidence

Reviewed on 3 December 2026 against accepted hosted backend/application merge `42ba36c` and tracking `cbb6052`. UI PR CI and integration acceptance are complete. This is a foreground hosted preview, with no external deployment or main landing.

The existing AppShell/router, Conversation/Composer, navigation, search, images and participant actions now run against the closed hosted API. Team setup/login/invites are reused and link into Conversations. Bootstrap establishes a frozen account/service snapshot before importing the main app. Per-instance client transports allowlist supported paths, derive/validate authors, pin account/service headers, use same-origin cookies, reject redirects and withhold delayed results after account loss. No global fetch replacement or native/local proxy was introduced.

Private browser keys include origin/service/account; the local key format remains unchanged. Sign-out broadcasts scope loss, aborts pending requests, clears private UI and navigates fully. Authorized image reads use scoped fetch plus ephemeral blob URLs. Open Conversations use scoped SSE; remembered-history warming/background catch-up fanout is disabled. Inbox and selected workspace conversation/folder navigation poll30s. Existing local SharedWorker behavior is retained.

The explicit facade supplies scoped directory/navigation, cursor/inbox/activity, lifecycle/folder/name/roster mutations and presentation-only agent status. New Core pre-write callbacks recheck the pinned account/admin at actual mutation admission; normal local callers remain compatible. Aggregate output guards are repeated after all collection I/O. Member Start/Stop reuses existing receipts and Host admission. Unsupported filesystem/provider/terminal/library/global-session/deletion/configuration controls are hidden or rejected before fetch. Workspace availability and membership remain in Team; server-native configuration remains operator controlled.

## Verification

Writer focused groups passed: facade3, existing hosted route/closed-ingress2, backend restart/lifecycle1, shared Core folder/roster/lifecycle4, transport/browser-storage10 and related recipient/thread/image/lifecycle storage21. Production web build/typecheck passed. One rich hosted browser flow and one representative local v7 regression passed, each with one worker; no matrix/full local-suite claim. Final production build and same hosted flow were rerun after hosted polling/image-loading refinements.

Coordinator independent checks on final app source: Control/dependency compilation, facade3, preserved persistent lifecycle1, closed ingress1 and hosted transport/storage4 passed. Reviewed fixed scope, route allowlists/admission, aggregation, cache/storage, bounded observers, image fetch/CSP and capability gates. Updated screenshot was visually inspected. Workflow-only final delta adds this same hosted browser flow on existing CI shard2, one worker, and reuses JSON artifact upload; YAML/step/config/whitespace checks passed without repeating app tests.

Review fixes included aggregate earlier-scope loss while later reads await, member Start handler ownership, delayed transformed receipt reads after scope loss, authorized image loading and bounded background refresh. No actionable findings remain. Application/workflow snapshot `3f68350f4a41cadf10bf0d2da4c96a4362b6db901b2fb201dc2ce5a7b5c6b1d8` across 47 paths: sorted path + NUL + content + NUL SHA-256, documentation excluded. No migration, lockfile, Runtime source or pin change.

## Remaining acceptance

Required exact-target UI CI passed before integration merge. Separate genuine Codex/macOS and installed Linux backend/process-restart proofs are recorded in `native-proof.md`; they are not a claim about this final UI source. Genuine browser/harness composition proof passed on this production code. External pilot hostname/TLS/proxy/service-manager acceptance and MC-10 consistent backup/restore/recovery remain before go-live. Personal/remote connectors and a local/hosted switcher remain deferred. Milestone #152 stays draft; MC-09 remains In Progress until its actual gates are met.


## Initial CI finding and focused correction

Initial source `51d7b71`, CI47184435478: Linux, macOS, package and browser shard3 passed. Shard1 failed one existing local unread-retry case (97 others passed); shard2 stalled in system-prerequisite installation before tests and the remaining run was cancelled. Required final-head CI remains pending.

The unchanged unread test and controlled live-hint diagnostic ran on both accepted base `ef349ea` and UI `51d7b71`. In both, a background refresh starting between readiness assertion and Enter disabled Retry; Enter dispatched no click, whereas an actionability-aware click waited and recovered. The CI run lacked key-event instrumentation, so its exact event order is not directly observed; its failure is consistent with this demonstrated test assumption. Only three Retry activations and explanatory comments changed. All unread/stale/no-read assertions remain; no product, sleep or timeout changes. Writer and coordinator independently passed the corrected exact case. Machine-local controlled evidence: `/private/tmp/crew-unread-diagnostic-i98xb6zi/evidence.json`.

Separate genuine UI proof on `51d7b71` also passed with the same final production code: two actual accounts, one real Codex turn, result absent at sender-browser closure, other account's live result and reload history, explicit Stop and owner-scoped cleanup. Safe result: `/private/var/folders/zj/n25yyvfj3bj_1zmclw1lqh340000gn/T/crew-real-browser-proof-5FbMgx/result.json`. No provider turn was repeated for this test-only correction. Exact proof will be reconciled in acceptance tracking; external host/TLS and MC-10 remain before go-live.


## UI integration acceptance

PR #163 source `92055eda5528753c9301b40f3d48958e3b770581`, base `cbb60528d09543111c35e2b61e252fa54632d8e4`, passed all seven required checks in [CI47187919365](https://github.com/minuscule-labs/channels/actions/runs/47187919365), attempt1. Linux/macOS verification, browser shards1/2/3, aggregate and package all passed, including the new hosted production browser flow on shard2 and the corrected existing unread-retry case. Merge `00e1b8ef90913f41d8750fe6e14b3187fb01a82b` accepted it into `codex/crew-hosted-pilot` on 3 December2026. No required failure was waived.

Canonical checkout fast-forwarded cleanly. `native-proof.md` now includes the genuine rich-browser case and exact cleanup. Owner has not selected a host; external hostname/TLS/proxy/service-manager acceptance remains open. MC-09 remains In Progress for that pilot acceptance, with source/UI/native preview work accepted. MC-10 remains Backlog; the nightly7-daily/4-weekly encrypted off-server policy was proposed/explained, not yet agreed or scheduled. Main milestone #152 stays draft. This following tracking update changes documentation only; no application checks were rerun for prose.
