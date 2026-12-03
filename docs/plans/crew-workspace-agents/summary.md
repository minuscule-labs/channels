# Workspace-agent simplification: review evidence

Reviewed on 3 December 2026 against integration `6598a831ecac2e5803cb99a76c76792dbd5fb42a`. Scoped PR #160 is accepted into hosted integration; this is not a deployment.

Configured active workspace agents are enabled by default. Owners/admins enable or disable future admissions with expected-revision writes; existing revoked overrides remain disabled. Routine settings no longer demand sharing approval or invalidate proven session assignment. Actual launch snapshots remain immutable. Account, workspace, participant, native owner/session/generation and pinned admin-session checks remain.

Child progress retains cheap ownership/lease/cancellation checks; full authority remains at native execution and continuation boundaries. Ordinary already-admitted replies keep existing publication rules and may finish after Disable. Explicit Stop remains effective. The UI has Enable/Disable controls without a consent checkbox. A pending Enable clears when configuration becomes unavailable and cannot revive itself after repair.

## Focused verification

Writer: affected Control/dependency compilation, web typecheck/build, 28 distinct selected cases: policy/Host9, real-session API6, persistence1, native6, web logic5, representative browser1. Browser uses one worker. No full local-suite claim.

Coordinator independent checks on the final application snapshot: affected Control compilation; policy4 (default access, routine settings, legacy disabled state, accepted reply); native3 (Stop, cheap polling and admitted-child completion after policy revocation); real-session API3 (queued session/role loss and substituted session); persisted upgrade/reopen1; web logic5. All passed. Reviewed enabled/disabled browser screenshots and policy/Host/HTTP/UI source. No actionable findings remain after the unavailable-enable reconciliation fix.

The polling test observes three child progress reads without additional full policy reads. This is functional evidence, not a latency benchmark. No schema, migration, lockfile, Runtime source/pin or ordinary Relay reply-publication delta. Whitespace review passed.

Application snapshot: `7f799de811febc7d17c6494e504aace2dfa6adf90b2f3e6d4da78c8896aae2e9` across 16 changed package paths, sorted path + NUL + content + NUL SHA-256. Documentation is excluded.

## Remaining delivery

Trusted operator registration of a new agent ID or changed root/adapter assignment remains explicit. MC-09 must wire same-server configuration lifecycle to that registry without routine server restarts, assemble persistent hosted startup and reuse the rich Conversation UI. It is not complete from the Team screen or fake Runtime alone. MC-10 backup/restore/recovery precedes go-live. Personal/remote connectors, local/hosted switching and Slack remain deferred.

No installed-service restart, release, external deployment or purchased resources were performed.

## Initial CI finding

Run `47140844993`, initial head `3ac2577`: macOS native-task case expected an indefinitely held child to be interrupted solely by task-policy revocation during progress observation. That expectation predates the approved cheaper polling semantics. The test must complete the already-admitted child and verify its retained result does not report/continue under the revoked policy. This is an assertion failure requiring a corrected scenario, not grounds for a blind retry or a production polling rollback. Final-head required CI subsequently passed all seven jobs.

The native-policy scenario now observes the admitted child continuing, completes it explicitly, and verifies actual result retained without reporting/main continuation. Writer and coordinator independently passed this single corrected case. Both OS verification jobs had the same obsolete expectation. Initial package CI separately hit the unchanged pinned Runtime log-reader fixture (`Unexpected end of JSON input`); exact-pin isolated reproduction and final CI evidence are recorded separately.

Pinned Runtime `713ad793c811d21df7e98a1eee1db35656065d8d` was downloaded to a disposable checkout. Locked installation, affected Codex compilation and the one failed admission/deduplication case passed unchanged locally. The fixture reader parses a concurrently written JSONL log; the failure is consistent with an empty/partial read, but the exact cause was not established by the passing isolated run. No Runtime source or pin was changed. The new Channels source head still requires a complete fresh CI run. One coordinator attempt of the corrected native case could not bind loopback under the sandbox; it was rerun with listener permission, separately from application assertion evidence.


## Integration acceptance

PR #160 source `b111b570dfc18b0e3293a1600a5d9569fa5f2b7f` passed all seven required jobs in [CI run47142010590](https://github.com/minuscule-labs/channels/actions/runs/47142010590), attempt1, against integration base `6598a831ecac2e5803cb99a76c76792dbd5fb42a`. Merge `e5c43ee53c79e6d8b55f4cf94eab6e20f5dd19d0` accepted it into `codex/crew-hosted-pilot` on 3 December 2026. Linux/macOS verification, browser shards1/2/3, aggregate and package all passed. The unchanged pinned Runtime package test passed in this final run. No required failure was waived.

MC-08 followup is Done in Notes; MC-09 is In Progress in its isolated task checkout. Canonical integration was fast-forwarded. Milestone #152 remains draft. This following tracking update changes documentation only; source-test evidence belongs to the accepted source head and is not a new application test run.
