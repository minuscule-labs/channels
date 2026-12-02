# UP-03 implementation handoff

Status: implemented; coworker review and independent verification pending. Source/build/test writes paused. No native board property updated.

Task: https://notes.minusculelabs.com/notes/note_01a2321806d270bc83fb8118a620a42a

Target: `/Users/davidkennedy/.codex/worktrees/ui-backend-polish/channels`, branch `codex/ui-backend-polish`, HEAD/base `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus prior task patches and UP-03 changes. Sole writer: sol-med.

## Files and exact review target

- `packages/web/src/lib/conversation-discovery.ts`: added unreadSyncStatus (missing snapshot vs successful empty snapshot vs failed refresh).
- `packages/web/src/components/navigation-sidebar.tsx`: shared navigation loading/unavailable/stale status and Retry; pending retry disabled.
- `packages/web/src/components/app-shell.tsx`: derives status and passes existing inbox refetch/isFetching to desktop/mobile navigation.
- `packages/web/test/conversation-discovery.test.ts`: added state matrix including cached confirmed zero.
- `packages/web/test-browser/conversation-discovery.spec.ts`: added initial/refresh failure and recovery flow; scoped old unavailable assertion to navigation; old thread fallback recovery now reloads to avoid racing automatic recovery.
- `docs/activity-inbox.md`: added synchronization/recovery semantics.

These files overlap earlier UP-01/UP-02 changes. CUMULATIVE `git diff -- <these six paths> | shasum -a 256` relative to HEAD: `4ac0ee26b2ec8c9af10322201edf23f6261fd19221b9498448fc705e43042864`. This is not an UP-03-only diff hash. Review the new status/helper/props/recovery-test changes above; preserve prior workspace-switch and breakdown patches. Other task files were not edited.

Final file SHA-256:
- docs/activity-inbox.md: `90ef8d997851b513b92ee60eb4e6e29125837d5c4414658a665fad43c492b179`
- conversation-discovery.ts: `cbf1964634cf8f721b871ac9b6e30e0b44ebb38095f788e40b7781c84258ca50`
- navigation-sidebar.tsx: `b167184d52d83c8e3031f7e76b43192796eb578ffde887723591e372282c012d`
- app-shell.tsx: `2050b87b4d0f161ec45001ac5a1294741136dd8eb73af5450fd16886f31af3cf`
- conversation-discovery.test.ts: `59d62944ae6033b8064222345343f8cfcb92a5db2ed7287657af8c2fadf4faf9`
- conversation-discovery.spec.ts: `5bf4d03dcd8d91b344c88b4efd1138fe0342e1f274ed0cfb693be55a60f82d18`

## Behavior

Navigation displays loading/unavailable when no successful snapshot exists; a successful [] means confirmed zero and has no error status. A failed refresh keeps cached badge totals but marks them potentially outdated. Retry uses the existing inbox query, without altering cursors or synthesizing zero counts. Existing live/focus/reconnect/poll recovery remains intact. Both navigation layouts share the same renderer. No change to backend, subscription or acknowledgement logic; existing conversation-level thread-list fallback remains.

## Observed checks and failure history

- `pnpm web:test conversation-discovery`: 5/5 PASS.
- `pnpm web:check`: PASS.
- `pnpm --filter @minu/channels-web test:browser conversation-discovery.spec.ts`: new recovery case PASS and independent parent/thread breakdown case PASS; existing long-thread case timed out waiting for navigation Retry after unblocking requests.
- Inspected retained trace: inbox automatically recovered between unroute and click, removing the Retry button. No production error was observed. Replaced that existing case's manual Retry step with deterministic reload recovery; manual navigation Retry remains explicitly covered by the new flow.
- `pnpm --filter @minu/channels-web test:browser conversation-discovery.spec.ts --grep 'thread unread counts and parent recency'`: affected corrected case 1/1 PASS, one worker.
- `git diff --check`: PASS.

Thus all three affected browser cases have passing evidence, but not one combined final run: unchanged first two passed in the initial file run; the corrected third passed after its test-only change. No repeated full file run was needed. New recovery flow verifies initial failure, successful Retry, stale retained count after a real live-inbox-triggered refresh failure, failed Retry retention, successful Retry to updated counts, and zero browser POST read requests. Server background unread count remains 2. Unit state matrix distinguishes confirmed zero from missing/error snapshots.

## Review correction

Coworker requested workspace-scoped cleanup because the new recovery test left two unread messages for the shared default human. Added `try/finally` cleanup for both fixture humans using the existing test's inbox/read pattern, restricted to this workspace. The browser no-read assertions and server count assertion remain before cleanup; no production source changed.

`pnpm --filter @minu/channels-web test:browser conversation-discovery.spec.ts --grep 'navigation unread synchronization'`: 1/1 PASS after correction, one worker. `git diff --check`: PASS. Cumulative/file hashes above updated; earlier hash `b5657b15…` is superseded. Writes paused for finding-driven re-review, then verifier acceptance.

## Limits

Focused author evidence only, not independent acceptance/full CI. Mobile props type-checked/shared renderer inspected; no mobile cross-product browser run. No broad suite, release/packaging, backend/Runtime edits, merge/publish/deploy or running-service changes. No read cursor mutation added. Await coworker review, then verifier disposition.
