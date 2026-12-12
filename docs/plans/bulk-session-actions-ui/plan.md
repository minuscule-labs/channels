# Bulk participant session actions (UP-05)

Scope approved in the UI/backend polish plan and resumed by the user on 2026-12-11. Branch: `codex/bulk-session-actions-ui`, based on `f7f6fbc`. Reuse UP-04's existing `replace-all` and `replace-all-fresh` actions and receipt protocol.

- [x] Project current-conversation agent/service eligibility from observed lifecycle capabilities. Distinguish eligible, busy, unsupported, disabled and unknown targets; revalidation remains on the server.
- [x] Add capability-gated Fresh sessions / New sessions with context menu items and one keyboard-accessible group confirmation. List targets and exclusions; explain staggered activation, discarded pending work, retained history/effects, and public context versus private memory.
- [x] Carry the exact bulk action through submission, pending inspection, partial results and safe per-target retry. Reconcile lost acceptance by original receipt only. Never retry successful, skipped or unconfirmed targets, or resume a paused session for a replacement retry.
- [x] Preserve Start/Stop, read-only/pending guards, inspection while pending, parent/thread scope and representative desktop/drawer wiring.
- [x] Verify pure eligibility/retry helpers and receipt recovery with affected Vitest files; run `pnpm web:check`. Compile control and dependencies for current browser fixtures, then run only focused participant-sidebar cases with one worker. Required CI remains the broad gate.

Files: `packages/web/src/lib/bulk-agent-actions.ts` (new helper), `agent-actions.ts`, `agent-diagnostics.ts`, `components/participant-actions-menu.tsx`, `member-roster.tsx`, `conversation-page.tsx`; affected/new web logic tests and `test-browser/participant-sidebar.spec.ts` and the affected Retry locator in `conversation-feedback.spec.ts`; `docs/participant-recovery.md`, this plan, and the existing UI/backend polish coordination manifest. Change receipt ownership/hooks only if focused recovery evidence requires it. No Runtime, backend lifecycle contract, migration, release or running-service change is planned.

Opus is not exposed by this Codex session's agent tools. Implementation uses the existing participant menu/dialog patterns directly; no Opus participation is claimed.

## Local verification and review

- `pnpm exec tsc -b packages/control` passed to refresh the dependency graph/browser fixture after rebasing. No backend or Runtime source changed.
- `pnpm web:test bulk-agent-actions agent-actions agent-diagnostics`: all 48 checks passed on the final request-manager/helper source, including the original receipt/diagnostic checks, exact-mode recovery, missing-receipt and uncertain-target bulk guards, and request-identity/cross-tab projection.
- `pnpm web:check` passed on the final source. A helper initially erased the browser-only dismissal field from its inferred return type; its generic return type now preserves the input receipt subtype.
- Eight distinct focused Chromium cases passed with one worker and no retries: the three new bulk-session flows; existing accepted bulk Start and Stop inspection; read-only details; desktop/mobile result collapse/dismiss. After request-scoped results changed, the six affected delivery/result flows passed again; after the scroll-list refinement, both desktop Fresh and mobile thread context flows passed again (13.2s). Those same two flows were rerun after adding the final unknown-outcome guard.
- Browser fixtures used disposable ports 59910–59914. The initial new fixtures failed because Node cannot resolve `minu-channels.localhost` for `route.fetch`, and thread headings use root previews. Loopback forwarding and a thread-root readiness assertion corrected the fixtures. No production change was needed for those failures.
- Browser evidence covers group confirmation before mutation, default Cancel focus, keyboard confirmation and scrolling to every excluded target, partial results retained through retries, paused Fresh replacement (`replace-fresh`), unbound Fresh start (`start-fresh`), context replacement (`replace`), no retry of successful/skipped/unconfirmed results, cross-tab adoption without relabeling old results, lost acceptance without replay, mobile bounds and no parent mutation from a thread.
- Final desktop/mobile confirmation screenshots were visually inspected. `git diff --check` passed.

Review corrections: preserve exact mode across all UI projections; correlate retries with a new matching request rather than an older per-target receipt; select a pending bulk receipt before older completed/unconfirmed records; associate displayed results with their original bulk request. Backend generation/authority/idle checks remain the execution authority. The unknown-outcome guard is browser-view state, not durable server admission: a missing receipt remains unknown, Runtime idle is not confirmation, and affected sessions require inspection/manual recovery rather than blind bulk repetition. No unresolved issue was found in the reviewed UI scope.

These are implementation-author checks, not independent verifier acceptance or full CI. Required CI, real-provider/installed-app acceptance, merge and release remain separate. No live service or agent was restarted or replaced.
