# Steering v1 verification

The review branch combines sol-med's backend/Runtime work and Opus UI's web implementation. Authoring checkouts and the legacy dirty checkouts remain intact. The Runtime dependency is 8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340, reviewed in https://github.com/minuscule-labs/runtime/pull/37.

## Focused evidence

- Affected package type builds and `pnpm web:check` pass.
- `pnpm web:test steering conversation-timeline`: 30 pass on the combined source.
- `pnpm web:test:browser steering.spec.ts`: edit/cancel, dispatch-winning edit draft preservation and thread-scope case pass. The steering case passes on its focused rerun after correcting the test's Node-side `.localhost` resolution. It covers reviewed-token changes and lost-response lookup without redispatch. One worker per fixture.
- Opus UI's authoring checkpoint passed two focused chat-usability browser cases for the new shortcut and existing Enter-send focus/draft behavior.
- Core admission HTTP, pending authorship/UTF-8 limits, control client shape and live-receipt race checks pass. The receipt race was reproduced before fixing the live-request lifetime across persistence and dispatch.
- Agent content admission and the existing bounded message API checks pass; one existing assertion was updated to allow pending-to-sealed metadata while continuing to assert unchanged content, revisions, cursors and bindings.
- SQLite admission, snapshot capture/reopen and independent-process edit/admission races are covered. An authenticated actor is checked under the SQLite mutation lock.
- Existing targeted core message/idempotency/SSE/authentication cases: 6 pass. Existing SQLite message/response idempotency and mixed-ID cases: 3 pass. Existing control status/capability projections: 2 pass.
- Explicit `MINU_RUNTIME_ROOT` cross-repository Relay → managed Codex worker → native expected-turn fixture passes. Six focused Codex Runtime cases passed; optional-contract package builds passed.
- CI identified five affected legacy fixture/assertion failures: recovery and thread capture now seal admitted revisions; the HTTP fixture requires an active human author; the migration adds an empty steering table. Those exact cases pass after updating the fixtures and preserving content/revision/cursor checks.
- Runtime PR #37 CI passed on Ubuntu and macOS. Channels final-head integration CI remains required.
- CI browser failures were reproduced with focused cases. Fixed bounded background refresh replacing loaded history, retained a >100-message edit-conflict regression, and made existing Activity/pane tests explicitly position at the visible end when delivery badges add height. All three affected browser cases pass with one worker; web type checks pass.
- Documentation links and `git diff --check` checked.

Required CI supplies broad integration, browser and packaging coverage for the final commit. This is not a workspace-wide local test pass or genuine-provider acceptance. No installed product upgrade, merge, tag or release is part of this change.

## V1 limits

Queue stays default. Exact-turn steering is advertised only for verified Codex workers. Pi/Claude and older workers remain unavailable. Images, authored-skill invocation mutations, account preferences, slash commands, queue reorder and a separate outbox are deferred. Unknown steering outcomes never replay automatically.

## Main integration

Merged current main's model visibility and external agent attribution into the review branch. Kept attribution alongside context sealing and both composer features. Steering migrations now follow main's `0018_external_agent_attribution` as `0019_message_admission` and `0020_steering_intents`. Focused core/storage thread, admission, migration and authenticated API checks pass (12 tests); two single-worker browser cases verify model/effort visibility and exact-turn steering/lost-response recovery. Affected builds and web types pass. Required CI must pass again for this combined target before merging.
