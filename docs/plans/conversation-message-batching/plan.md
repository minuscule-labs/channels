# Conversation message batching

Branch: codex/conversation-message-batching. Base: latest fetched origin/main, bf27f52 (2026-12-01).

- [x] Collect bounded ordinary pending messages for one participant when ready; preserve chronological context through the selected snapshot, message IDs and wake policies.
- [x] Seal selected message revisions and persist the group before Runtime dispatch. Recover the same group/turn after restart; atomically committed public responses still advance through the group's final addressed message.
- [x] Keep steering, authored skill invocations, focused task execution, and legacy non-recoverable/custom cursor-store integrations on their existing paths. Cancellation of an active grouped turn cancels that group.
- [x] Update queue copy to pending messages, not promised separate turns.
- [x] Verify grouped delivery, messages arriving during work, context/page limits, recovery/lost acknowledgements, cancellation/edits, and special-input boundaries with focused Relay/storage tests; run affected builds and web logic/type checks.

Implementation files: relay.ts and a message-batch helper; memory/SQLite private Relay stores and private schema/migration; existing activity strip and its test. No Runtime adapter or public Conversation response contract change is planned. The existing final trigger is the group's last addressed message, preserving public response/cursor atomicity. Optional private cursor stores lacking group persistence retain sequential behavior.

One group is bounded by configured context count/token budget. Required pending inputs cannot be trimmed out of the prompt; excess work stays queued. Intervening unaddressed chat is context and never independently wakes peers. Original messages remain unchanged apart from normal context-admission sealing. New messages after the snapshot stay queued. No task-management state is introduced.

## Verification

Focused checks passed: 13 new Relay batching/race/recovery checks; three memory/SQLite reservation, migration and reopen checks; 101 existing Relay/context/thread checks; 14 control delivery/native-task/steering checks; 69 authored-invocation delivery/recovery checks; and three activity-strip checks. The 20 existing queue/wake/cancellation checks were rerun after the queue-accounting fix. `pnpm exec tsc -b packages/control` and `pnpm web:check` passed. `git diff --check` passed.

Required CI remains the broad integration gate. No release, packaging, real-provider acceptance, or running-service upgrade was performed.

## CI follow-up — 2026-12-01

- [x] Update the two legacy migration fixtures to remove the new batching table before rewinding migration markers. Production migration SQL is unchanged.
- [x] Align activity-strip and participant-sidebar browser expectations with pending-message labels; always reset the shared activity fixture after the activity test.
- [x] Compile Control/dependencies; run nine affected storage/migration tests, three activity-strip unit tests, web typechecking, and the four browser cases that failed in CI (one worker). All passed.
- [ ] Push the correction and pass required combined CI before merge.
