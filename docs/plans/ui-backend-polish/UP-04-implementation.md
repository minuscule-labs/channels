# UP-04 backend implementation handoff

Status: implemented; coworker review and independent verifier acceptance pending. All source/build/test writes paused. UI remains UP-05. No native board property changed.

Task: https://notes.minusculelabs.com/notes/note_01a232180c6d7098affd56f48cb2b754

Target: `/Users/davidkennedy/.codex/worktrees/ui-backend-polish/channels`, branch `codex/ui-backend-polish`, HEAD/base `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus earlier patches. Sole writer: sol-med. No existing web/UP-00/UP-13/UP-14 source files edited.

## Exact scope and patch

Changed (all previously clean at this assignment's preflight):
- `packages/control/src/contracts.ts`
- `packages/control/src/agent-actions.ts`
- `packages/control/src/server.ts`
- `packages/control/src/agent-host.ts`
- `packages/control/src/session.ts`
- `packages/control/test/agent-actions.test.ts`
- `packages/control/test/agent-lifecycle-diagnostics.test.ts`
- `packages/relay/src/diagnostics.ts`
- `packages/relay-storage-drizzle/src/diagnostics.ts`
- `packages/relay-storage-drizzle/test/diagnostics.test.ts`
- `docs/participant-recovery.md`

UP-04-only `git diff -- <these eleven paths> | shasum -a 256`: `0926edc43cb2b7b16cac6ec51b0574a913548740a6aacaec63d0369ddd43e802`.

The diagnostic contracts/journal changes are necessary backend integration: new bulk replacement children must retain exact-mode aggregate relations through the existing validated/private diagnostic journal, rather than masquerading as bulk Start or losing parent access. No migration or new dependency.

## Implemented contract

Actions on existing authenticated `POST /local/conversations/:id/agent-actions`:
- `replace-all`: new sessions with public context.
- `replace-all-fresh`: Fresh sessions.
- Neither accepts identityId or extra mode fields. Existing requestId validation, Conversation-wide pending admission, authenticated origin/role checks, send ordering and exact receipt replay/reconciliation apply.
- Optional capability flags `agentBulkReplace` and `agentBulkFresh` report whether the lifecycle port implements `replaceAllConversationAgents(conversationId, actorId, mode)`.
- Existing generic typed client action submission already supports these actions through the extended union; no convenience endpoint/client loop added.

Host reuses the existing bounded bulk executor (three workers, stable snapshot result order), extending it with replacement mode. Active agents/configured services in only this Conversation/thread are discovered; humans/disabled participants are excluded.

Eligibility:
- Configured unbound: matching mode start with expectedBinding=null.
- Bound, paused or disabled binding: existing safe replacement with exact captured id/generation/state. Paused never resumes in either mode.
- Missing/unsupported config: skipped/unconfigured. Unsupported bound adapter: skipped/unavailable.
- Busy: skipped/busy. Duplicate/replacing/stopping bindings or unverifiable Runtime status: skipped/uncertain.
- Offline supported adapters retain individual explicit-replacement eligibility.
- Individual operation rechecks current authority, membership/configuration, idle state and binding generation under its existing fences. Captured unbound/bound races skip uncertain instead of starting/replacing a changed target.

Activated new sessions retain result outcome `started`; partial skips/failures are per-target results. Post-fence launch/reconciliation failures report skipped/uncertain, not a safe failed-target retry. The receipt preserves exact bulk action/mode; its outer succeeded state means executor returned, not that every target succeeded. Never replay uncertain targets on a new ID. Exact duplicate retained requests reuse the receipt; lost acceptance reconciles by original ID/GET. Existing in-memory retention/restart limitations remain documented.

Fresh preserves individual activation exclusions (no handoff/pre-activation messages/inherited thread context). Context uses existing bounded public-context/handoff policy, not private transcript continuity. Activation/head capture remains staggered per-target under existing atomic activation/cursor commits; no group-wide timestamp or Runtime transaction is claimed. Later messages retain normal individual delivery handling.

## Observed checks

- Initial compile caught a missing audit-reason union member and a misnamed server mode type; corrected before application tests.
- `pnpm exec tsc -b packages/control`: PASS, including affected relay/storage dependencies.
- `node --test packages/control/dist/test/agent-actions.test.js`: 11/11 PASS. New mode validation, HTTP authenticated acceptance, ignored/lost acceptance-body reconciliation, duplicate ID/mode conflict, Conversation-wide pending admission and mixed per-target receipts. Existing receipt/origin/role/retention/runtime recovery cases passed.
- `node --test --test-name-pattern='bulk' packages/control/dist/test/agent-lifecycle-diagnostics.test.js`: initial 8/8 PASS, including existing Start/Stop/three-worker/partial/saturation/snapshot regressions.
- After adding post-fence and generation tests and strengthening late-message exclusions, `node --test --test-name-pattern='bulk session replacement' packages/control/dist/test/agent-lifecycle-diagnostics.test.js`: final 5/5 PASS. Both modes with bound/paused/unbound/busy/unconfigured targets; thread-only scope; inherited thread context included/excluded appropriately; activation boundary; future message delivery with Fresh exclusion of earlier context; no paused resume; uncertain post-fence launch failure; unbound snapshot and changed-generation guards.
- `node --test --test-name-pattern='bulk' packages/relay-storage-drizzle/dist/test/diagnostics.test.js`: 3/3 PASS. New exact-mode parent/child relations and busy reason plus existing monotonic/private journal bulk validation. Wrong-mode/unrelated participant scopes cannot retrieve the aggregate.
- `pnpm web:check`: PASS after shared action/capability/diagnostic types changed. No UI source edit required.
- `git diff --check`: PASS.

Evidence is focused author verification, not independent acceptance/full CI. Existing unchanged test results were reused after deltas that only affected new replacement branches/journal relations; no broad suites run.

## UP-05 handoff and limits

UI should expose these two exact actions only with advertised capabilities, keep mode in pending/result labels, confirm destructive boundary semantics once, inspect per-target results, and use matching individual start/replace Fresh/context mode for explicit safe failed-target retries. Skipped/uncertain is never a safe failed-target retry. Receipt absence is not permission to replay. Full UI wiring/confirmation/browser acceptance belongs to UP-05; task's shared section references are not a claim those UI changes shipped here.

No real Runtime adapter/session experiment, browser integration, full CI, release/packaging, merge/publish/deploy, service restart/update or sibling Runtime edits. Uses established fake Runtime ports and existing individual semantics. Full CI and UP-05 browser integration remain outstanding. Ready for coworker review; verifier follows approval.
