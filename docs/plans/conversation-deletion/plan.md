# Permanent conversation deletion

- [x] Remove temporary creation/Keep UI, retention metadata and expiry scheduling. Restore ordinary conversation creation.
- [x] Add a human owner/admin Delete action with a named confirmation. Validate authorization and the current name before stopping any idle agent. Block working, queued, starting, disconnected and uncertain parent/child work.
- [x] Persist deletion intent before cleanup. Freeze claimed conversations and retry only accepted deletion operations after failure/restart. Keep minimal Workspace-scoped receipts for safe lost-response retries and prevent deleted-ID reuse.
- [x] Destroy current and historical exclusively owned managed sessions through Runtime's owner-scoped API. Detach shared, external and unproven legacy sessions. Preserve native harness history as explicitly selected by the user. Block managed-session reuse while destruction is pending.
- [x] Delete parent/child messages, attachments, cursors, private configuration, authored content and local session history. Preserve working-directory files, native harness history, backups and independently retained diagnostics.
- [x] Verify focused core/storage deletion contracts, runtime ownership and retry behavior, control work safety, real product restart cleanup, and a representative browser confirmation/cancel/delete flow. Use existing lifecycle/thread regressions only where the shared contracts changed.
- [x] Document scope, recovery and focused verification; broad CI and release gates remain separate.

Affected files: core types/storage/service/client/HTTP server; public storage schema/storage/migration; private storage schema/storage; control server/client/daemon/local and deletion coordinator; web navigation/confirmation and query cache cleanup; focused tests and feature documentation.

## Focused verification

- `pnpm exec tsc -b packages/control --pretty false` — affected backend packages and their dependencies compile.
- `pnpm web:check` — web and browser-test types pass.
- Core/storage/control `conversation-deletion.test.ts` and control `conversation-session-deletion.test.ts` — 14 focused tests pass. Includes real attachment files, restart recovery, managed ownership and legacy startup profile recovery.
- Existing focused snooze/archive, managed-history cleanup and normal product-reopen checks in `control.test.ts` — 5 tests pass.
- Existing core/public-storage `threads.test.ts` — 8 tests pass.
- `conversation-deletion.spec.ts` — one Chromium test passes with one worker, covering Cancel, named confirmation, deletion, navigation, reload and representative mobile layout.
- `git diff --check` — passes.

Total: 27 distinct backend tests and one browser test. These are focused local checks; broad integration/browser regression and release gates remain for required CI. No release packaging checks ran.

The branch is `codex/conversation-deletion`. The existing worktree directory keeps its original name. Screenshots of the new confirmation are saved under `screenshots/`.

## Integration follow-up — 2026-12-01

- [x] Preserve the implementation and evidence on `codex/conversation-deletion-review`, leaving its original worktree unchanged.
- [x] Integrate current main and PR #138. Purge private pending-message batches for deleted conversations while retaining other scopes; extend the existing private-cleanup regression.
- [x] Check navigation against the canonical compact path before and after deletion, avoiding a vacuous full-ID URL assertion.
- [x] Recompile affected backend dependencies, run all 14 deletion safety/recovery cases, then rerun the three affected private-session/cleanup cases after the batching integration. Web typechecking and the representative Chromium confirmation/cancel/delete flow pass (one worker, isolated fixture).
- [ ] Pass required CI and merge only after prerequisite PR #138 is merged. Release and installation remain separate.

### CI migration-fixture correction

The existing folder-upgrade regression compared a raw legacy snapshot without the new deletion column/table. Its expected upgrade shape now includes an empty `deleted_conversations` table and explicitly checks that every upgraded `deletion_pending` value is zero while preserving the original rows. The focused folder/deletion migration and durable-reopen checks pass. Production SQL is unchanged.

## Review: legacy session ownership

The review reproduced two related defects: ownerless external binding/history references were omitted from exclusive-ownership checks, and ownerless attachments could bypass the managed cleanup fence. Cleanup now checks matching Runtime IDs across managed and legacy history/bindings and preserves sessions with legacy references. Both storage adapters apply the cleanup fence to ownerless attachments.

Regression checks failed before the fix and pass afterward. Focused validation: `pnpm exec tsc -b packages/control --pretty false`; `node --test packages/control/dist/test/conversation-session-deletion.test.js packages/relay-storage-drizzle/dist/test/session-inspection.test.js` (10 passed); `git diff --check`. Ordinary owned destruction, cross-Conversation preservation, lost-reply recovery and both storage adapters remain covered. No frontend behavior changed in this fix; existing browser evidence remains applicable. Required CI is rerun on the combined PR revision.
