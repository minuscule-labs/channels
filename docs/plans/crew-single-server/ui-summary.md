# MC-09 rich hosted application: review evidence

Reviewed on 3 December 2026 against accepted hosted backend/application merge `42ba36c` and tracking `cbb6052`. Required UI PR CI and integration acceptance remain pending. This is a foreground hosted preview, with no external deployment or main landing.

The existing AppShell/router, Conversation/Composer, navigation, search, images and participant actions now run against the closed hosted API. Team setup/login/invites are reused and link into Conversations. Bootstrap establishes a frozen account/service snapshot before importing the main app. Per-instance client transports allowlist supported paths, derive/validate authors, pin account/service headers, use same-origin cookies, reject redirects and withhold delayed results after account loss. No global fetch replacement or native/local proxy was introduced.

Private browser keys include origin/service/account; the local key format remains unchanged. Sign-out broadcasts scope loss, aborts pending requests, clears private UI and navigates fully. Authorized image reads use scoped fetch plus ephemeral blob URLs. Open Conversations use scoped SSE; remembered-history warming/background catch-up fanout is disabled. Inbox and selected workspace conversation/folder navigation poll30s. Existing local SharedWorker behavior is retained.

The explicit facade supplies scoped directory/navigation, cursor/inbox/activity, lifecycle/folder/name/roster mutations and presentation-only agent status. New Core pre-write callbacks recheck the pinned account/admin at actual mutation admission; normal local callers remain compatible. Aggregate output guards are repeated after all collection I/O. Member Start/Stop reuses existing receipts and Host admission. Unsupported filesystem/provider/terminal/library/global-session/deletion/configuration controls are hidden or rejected before fetch. Workspace availability and membership remain in Team; server-native configuration remains operator controlled.

## Verification

Writer focused groups passed: facade3, existing hosted route/closed-ingress2, backend restart/lifecycle1, shared Core folder/roster/lifecycle4, transport/browser-storage10 and related recipient/thread/image/lifecycle storage21. Production web build/typecheck passed. One rich hosted browser flow and one representative local v7 regression passed, each with one worker; no matrix/full local-suite claim. Final production build and same hosted flow were rerun after hosted polling/image-loading refinements.

Coordinator independent checks on final app source: Control/dependency compilation, facade3, preserved persistent lifecycle1, closed ingress1 and hosted transport/storage4 passed. Reviewed fixed scope, route allowlists/admission, aggregation, cache/storage, bounded observers, image fetch/CSP and capability gates. Updated screenshot was visually inspected. Workflow-only final delta adds this same hosted browser flow on existing CI shard2, one worker, and reuses JSON artifact upload; YAML/step/config/whitespace checks passed without repeating app tests.

Review fixes included aggregate earlier-scope loss while later reads await, member Start handler ownership, delayed transformed receipt reads after scope loss, authorized image loading and bounded background refresh. No actionable findings remain. Application/workflow snapshot `34699de02521ba46870c4dc1974e0956debf9dfd303fb32934d532a743e358bb` across 46 paths: sorted path + NUL + content + NUL SHA-256, documentation excluded. No migration, lockfile, Runtime source or pin change.

## Remaining acceptance

Required exact-target UI CI precedes integration merge. Separate genuine Codex/macOS and installed Linux backend/process-restart proofs are recorded in `native-proof.md`; they are not a claim about this final UI source. A genuine browser/harness composition proof can follow this reviewed source. External pilot hostname/TLS/proxy/service-manager acceptance and MC-10 consistent backup/restore/recovery remain before go-live. Personal/remote connectors and a local/hosted switcher remain deferred. Milestone #152 stays draft; MC-09 remains In Progress until its actual gates are met.
