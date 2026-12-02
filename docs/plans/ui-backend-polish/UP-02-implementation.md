# UP-02 implementation handoff

Status: implemented; coworker review and independent verifier acceptance pending. All source/build/test writes paused. No native board status changed.

Task: https://notes.minusculelabs.com/notes/note_01a23217ff687074ae0644072415135a

Target: `/Users/davidkennedy/.codex/worktrees/ui-backend-polish/channels`, branch `codex/ui-backend-polish`, HEAD/base `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus working-tree changes. Sole writer: sol-med.

## Scope

UP-02 adds parent versus thread unread explanation only. The task's shared section-2 verification references also mention initial/refresh inbox failure and Retry; those are UP-03 acceptance, intentionally not implemented here. No implicit mark-all-read or read-cursor change.

## Changed files

- `packages/web/src/lib/conversation-discovery.ts`
- `packages/web/src/components/navigation-sidebar.tsx`
- `packages/web/test/conversation-discovery.test.ts`
- `packages/web/test-browser/conversation-discovery.spec.ts`
- `docs/activity-inbox.md`

UP-02-only `git diff -- <these five paths> | shasum -a 256`: `db40b2d42ec506a6b2e160eff29fe6bf69da723837d2aba17a8f67d76ed886aa`.

UP-01 diff remains `194659e773e038c6cd8ea9d1192b429ed80211bfbc1a0b9d4f222c553f996d21`; UP-15 four modified-file diff remains `1b0bcd5e7d7f45c09b037429248ea9c41be9911ddab2086fa32c2c00f2541636`. UP-00, UP-01 and UP-15 source/test files were not edited for UP-02.

## Behavior

The existing authoritative inbox projection retains count/mentionCount and adds parentCount/threadCount per parent navigation entry. Multiple children aggregate once, and thread-only counts persist when the parent is read or absent. Conversation badge numeric text, mention highlighting and server totals are unchanged. Its accessible label and native tooltip now include the parent/thread breakdown, e.g. `3 unread messages; 1 parent message, 2 thread replies`. Existing total/mention wording remains the prefix. Both navigation layouts share the same link renderer. Folder/Workspace/document totals and read ownership are unchanged.

Docs now correctly describe the parent navigation badge as combining parent and thread counts, including why reading a parent can leave that badge nonzero. AppShell already passes the projection through and required no edit.

## Observed checks

- `pnpm web:test conversation-discovery`: 4/4 passed. Covers aggregation, independent zero/absent parent summaries, order independence, source count preservation and label singular/plural/mentions.
- `pnpm web:check`: passed.
- `pnpm --filter @minu/channels-web test:browser conversation-discovery.spec.ts --grep 'navigation unread badge explains'`: 1/1 passed, one worker. Real inbox/API wiring verifies combined number, accessible label/tooltip, parent-read leaves thread replies unread, thread-read clears only its replies, and a new parent message stays unread while the thread owns the read pane; closing the thread restores guarded parent reading.
- `git diff --check`: passed.

No failures in these application checks. One exact edit match failed before applying and was corrected after reading the actual signature; no partial edits resulted.

## Limits

Focused author evidence, not independent validation or full CI. No broad web/browser suites, release checks, packaging or running-service changes. No backend/Runtime code changes. One desktop browser case covers the shared renderer; no mobile cross-product rerun. UP-03 inbox unavailable/stale/recovery remains separate. No merge, publish, deploy or release.
