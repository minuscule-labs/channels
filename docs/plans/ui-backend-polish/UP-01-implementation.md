# UP-01 implementation handoff

Status: implemented; coworker review and independent verifier disposition pending. No native board status changed.

Task: https://notes.minusculelabs.com/notes/note_01a23217fa8772298e46e0851ff93e0f

Target: `/Users/davidkennedy/.codex/worktrees/ui-backend-polish/channels`, branch `codex/ui-backend-polish`, HEAD/base `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus uncommitted patch. Sole source writer: sol-med. Existing four UP-00 files were not edited.

Changed files:
- `packages/web/src/components/app-shell.tsx`
- `packages/web/test-browser/sidebar-settings.spec.ts`

UP-01-only `git diff -- <these two paths> | shasum -a 256`: `194659e773e038c6cd8ea9d1192b429ed80211bfbc1a0b9d4f222c553f996d21`.

Implementation: generation fence ignores superseded successful/failed conversation lookups, including a later selection of the already-current workspace. Other href changes/unmount invalidate outstanding requests. Latest load failures leave the current route/content intact and show a dismissible shell alert with Retry retaining target and Back/index fallback mode. Remembered workspace is no longer written before a failed lookup. Settings Back and initial index use this same error handling; Activity preserves its direct navigation path.

Observed checks, all from the exact worktree:
1. `pnpm install --frozen-lockfile`: passed; no lockfile changes. Missing generated-bin warnings before initial build.
2. Initial `pnpm web:check`: failed because fresh worktree had no generated internal package declarations.
3. `pnpm build`: passed; generated declarations needed by web type checking and browser fixture. No Runtime source edited/built.
4. `pnpm web:check`: passed after build.
5. `pnpm --filter @minu/channels-web test:browser sidebar-settings.spec.ts --grep 'workspace selection|index workspace lookup|Back to workspace uses'`: 5 passed, 1 worker. Deferred stale 200 and 503 responses, failed switch with Retry/current-chat retention/remembered selection, index failure recovery, and existing settings Back/fallback/empty-workspace flow.
6. `git diff --check`: passed.

Limits: focused author checks, not independent validation or full CI. Other-navigation invalidation and Activity direct navigation were inspected but not separately browser-tested. No broad test suites, release/packaging, commit, merge, publish, deploy or running-service update performed.

Tracking gap: `minunotes_read_note` failed with `MINUNOTES_API_URL is not set`; no note edits attempted and no remote status update claimed. Foreman can transfer this evidence using a fresh note contentHash. No further source/build/test writes are planned until review feedback.
