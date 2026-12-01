# Compact browser URL integration

Requested: reconcile the existing compact-URL work with current main and get it merged through normal review/CI gates. This changes browser presentation only; preserve stored IDs, API/MCP paths, authentication and old links.

- [x] Start an isolated integration branch from current `origin/main`; preserve the original feature branch and unrelated worktrees.
- [x] Apply `a6426d2` and retain current activity, search, inbox, account-library and thread behavior when resolving AppShell/router conflicts.
- [x] Extend the shared navigation classifier and coverage for routes added since the original commit, including activity/search/integrations.
- [x] Audit new visible-URL assertions/link builders and update expected browser paths while keeping API requests and opaque IDs unchanged. Include newly added message-copy links, workspace preset creation, account templates and Activity thread navigation.
- [x] Run focused core URL tests, production proxy navigation/API boundary checks, affected web logic/type checks, and representative real browser URL/activity/search wiring with one worker.
- [x] Review the diff for compatibility/security and document local evidence versus required CI.
- [ ] Commit and push the integration branch; create a focused PR, mark ready to trigger required CI, resolve actionable failures and merge only once required gates pass. Do not publish a release or replace the installed service.

## File scope

Original files: `packages/core/{package.json,src/browser-urls.ts,test/browser-urls.test.ts}`; `packages/control/src/{local-web-server,local,review}.ts` and `packages/control/test/control.test.ts`; `packages/web/src/{router.tsx,components/app-shell.tsx,components/workspace-settings-page.tsx,components/workspace-settings-sidebar.tsx,lib/participants.ts}`; `packages/web/vite.config.ts`; affected browser specs (`browser-urls`, `authored-content`, `collaboration`, `conversation-folders`, `conversation-presets`, `participant-sidebar`, `sidebar-settings`, `thread-selection`) and `packages/web/test/participant-choices.test.ts`.

Integration audit: new activity/search/workspace-preset/account-template specs and current route/link helpers where they assert browser presentation. Exact delta is reviewed before commit. Do not replace internal router route patterns or backend/fixture URL paths with compact IDs.

## Verification rationale

This crosses a shared browser/server route contract and overlaps `/workspaces` API paths. Verify explicit HTML document routing versus JSON/SSE/write proxy traffic, legacy/current/bare-ID identity preservation, bootstrap, query/hash/history, and routes introduced since the old branch. Keep most conversion cases in core tests; use representative browser flows rather than a full viewport/action matrix. Required CI supplies broad combined verification once the PR is ready.

## Local evidence

- `pnpm exec tsc -b packages/control` — passed.
- `node --test packages/core/dist/test/browser-urls.test.js` — 3 passed.
- `node --test --test-name-pattern='local production web server serves' packages/control/dist/test/control.test.js` — 1 selected test passed, including HTML/JSON/write routing for current page shapes.
- `pnpm web:test participant-choices` — 4 passed.
- `pnpm web:check` — passed.
- Package Playwright runner, one worker/no retries, isolated ports 59410–59414: `browser-urls.spec.ts` — 3 passed (v7, v4, legacy channel IDs); selected Activity tabs, contextual Search and main/thread copy-link cases — 3 passed.
- `git diff --check` — passed. No dependencies, lockfiles, database IDs or API routes changed. Local checks are focused evidence, not the full-suite or release-package gate.

## PR verification

- PR #139 is ready for review. Initial CI passed macOS/Linux verification, package verification and browser shards 1/3. Shard 2 exposed four remaining old-URL selectors in two folder tests. Updated those selectors to use the shared encoder; both affected tests pass locally with one worker/no retries. Required CI must pass on the updated head before merge.

- The corrected folder shard passed CI. A subsequent shard-1 run timed out in the existing activity-summary test: seven sequential five-second polls exceeded the default 30-second test budget (the earlier pass took 29.6 seconds). Give only that test a 60-second budget while retaining all assertions; isolated verification passed with one worker/no retries (30.3 seconds including fixture startup).

- Final-head macOS/Linux, package and browser shards 1/2 passed. Shard 3 twice hit an observer live-status assertion at its default five-second limit; the affected test and its preceding steering case pass locally. The stream has a ten-second handshake budget, so give only this readiness assertion 15 seconds and assert the status attribute before visibility so failures report the actual connection state. Preserve the cross-tab edit assertions.

- Observer readiness correction: both affected/preceding steering browser cases passed locally with one worker/no retries (7.6 seconds including startup). No application code changed during CI reconciliation.
