# UP-15 implementation handoff

Status: implemented; coworker review and independent verifier disposition pending. Source/build/test writes paused for review. No native board status changed.

Task: https://notes.minusculelabs.com/notes/note_01a232184821734889cf504e9e2976bd

Target: `/Users/davidkennedy/.codex/worktrees/ui-backend-polish/channels`, branch `codex/ui-backend-polish`, HEAD/base `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus working-tree patch. Sole source writer: sol-med. UP-00 and UP-01 patches preserved unchanged (digests below).

## Files and exact patch

Modified:
- `packages/core/src/storage.ts`
- `packages/core/src/conversation-service.ts`
- `packages/core/test/threads.test.ts`
- `packages/storage-drizzle/src/storage.ts`

New:
- `packages/storage-drizzle/test/thread-summaries.test.ts`

`git diff -- <four modified paths> | shasum -a 256`: `1b0bcd5e7d7f45c09b037429248ea9c41be9911ddab2086fa32c2c00f2541636`.
New test file SHA-256: `2331bf3f424009b22306ada3f24ca57f4de66c74c6dcf970d9184e98ab609ea0`.
UP-01 two-file diff unchanged: `194659e773e038c6cd8ea9d1192b429ed80211bfbc1a0b9d4f222c553f996d21`.
UP-00 four-file diff unchanged: `c4b5a63ff75338a33a757973890d01de9f1fb6d3aa21515dedcb8dda2bf85578`.

## Behavior

Required storage contract `listThreadSummaries(parentConversationId)` returns direct child metadata with persisted reply row counts. Memory reads array length without copying reply bodies/attachments. SQLite filters children in storage and uses correlated count(*) by conversation ID through the existing message index, without loading reply message/attachment records. No workspace-wide metadata enumeration or per-child roster reads are needed. Service retains parent validation, nested-thread rejection and parent roster projection. Immutable context snapshots, task facts, creator attribution and ordering remain present. Canceled rows and focused-task seed messages still count; context snapshots do not. No sequence-based count shortcut, migration, API shape change, Runtime edit or new dependency.

## Observed checks

- `pnpm exec tsc -b packages/core packages/storage-drizzle`: passed on final patch.
- `node --test packages/storage-drizzle/dist/test/thread-summaries.test.js packages/core/dist/test/threads.test.js`: 8/8 passed.
  - Core spy guards exact parent-scoped method use and rejects workspace/transcript reads.
  - Existing HTTP thread/roster/lifecycle, invalidation, bounded context and delegated-authority tests pass.
  - Memory/SQLite parity covers zero/multiple replies, canceled rows, task seed count and full metadata, multiple parents, inherited roster updates, missing/nested parents, defensive returned snapshots and SQLite reopen.
  - Separate SQLite test allocates reply sequence 500 and proves one persisted row still counts as one.
- `pnpm exec tsc -b packages/control`: passed; compiles downstream storage-contract consumer/tests.
- `git diff --check`: passed.

During development an assertion referenced a nonexistent task requestId field; compilation caught it and it was replaced with complete task metadata equality. The first SQLite implementation used interpolated schema columns inside a select subquery, which Drizzle dequalified and incorrectly correlated; parity tests failed with zero counts. Explicit SQL-qualified correlation fixed it; affected tests were rerun and passed. No unresolved failure remains.

## Limits

Author-focused evidence only; independent review and acceptance remain pending. Full CI, broad suites, browser tests (no UI change), performance benchmarks, release/packaging and live-service changes not run. Query structure removes reply body/attachment hydration; no measured end-to-end speedup is claimed. No migration was introduced. All source/build/test writes paused after handoff.
