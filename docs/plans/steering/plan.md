# Steering and editable pending messages

V1 scope is frozen: Queue default; one selected agent and exact current turn; basic ordinary pending Edit/Cancel/Steer now; clear outcomes and draft preservation. Finish essential integration and verification. Defer account preferences, additional commands, queue reordering, separate outbox UI, authored-invocation mutations and adapters without a verified native turn fence. The owner explicitly reiterated keeping v1 simple.

Owner authorized continuation and new worktrees on 2026-11-29 (local date). Existing conversation and board scope remain the acceptance criteria. Isolated worktrees resolve the old ownership hold; do not modify or clean the legacy dirty Channels/Runtime checkouts.

## Owners and worktrees

- Foreman: coordinate contracts, dependencies, board state, and combined implementation handoff.
- sol-med: Channels backend in `worktrees/channels/steering-backend` (`feat/steering-backend`, base a1f1e57); Runtime in `worktrees/runtime/exact-turn-steering` (`feat/exact-turn-steering`, base 5389336).
- Opus UI: all UI work in `worktrees/channels/steering-ui` (`ui/steering-controls`, base a1f1e57).
- coworker: implementation-direction review; verifier: focused integrated QA after handoff.

## Checklist

- [x] Refresh M1 findings against current main; settle and record the backend/frontend contract with Opus UI before wiring live controls. Existing approval permits implementation of the agreed feature in these isolated worktrees.
- [x] Runtime: expose caller-selected exact-turn steering through the public and managed-worker boundaries. Reject stale turns after asynchronous work, keep adapter differences capability-gated, and do not retry uncertain delivery.
  Files to review/change: `packages/core/src/index.ts`; `packages/pi/src/{client,server,owned-worker}.ts`; `packages/codex/src/{client,pending-worker,worker-bridge}.ts`; `packages/claude-code/src/{client,managed-runtime,managed-session,worker-client,worker-bridge,worker-protocol}.ts`; affected adapter contract tests and fixture workers. Confirm the final file list during audit.
  Verify: compile affected Runtime packages and narrowly run exact-turn/unsupported/ended-turn tests; simulate the turn changing while a request is in flight.
- [x] Channels storage/core: persist message revisions and mutation/dispatch state. Serialize edit/cancel against admission into ANY Runtime context, including other recipients and captured thread context. Preserve order, existing history and legacy queued messages; uncertain dispatch stays sealed. Specify attachment, authored-skill and cancellation projection behavior before implementation.
  Files: `packages/core/src/{types,storage,conversation-service,http-server,client,index}.ts`; `packages/storage-drizzle/src/{schema,storage}.ts`; new additive migration and `drizzle/meta/_journal.json`; relevant core/storage tests.
  Verify: focused storage and HTTP authorization/CAS tests, dispatch-vs-edit/cancel races, multi-recipient/context admission, migration/reopen recovery, unchanged ordering and historical content.
- [x] Channels Relay/control: durable once-only steering intent/receipt, exact-turn and binding-generation checks, authorized pending mutations and safe public status. Never silently queue, retarget, replay uncertain outcomes, or claim acceptance proves model application.
  Files: `packages/relay/src/{relay,binding-store,index}.ts`; `packages/relay-storage-drizzle/src/{schema,storage}.ts` and migration only if needed by the settled transaction placement; `packages/control/src/{agent-host,contracts,server,client}.ts`; adapter glue identified in the audit; focused relay/control tests; `runtime-source.json` only when the Runtime contract dependency is reviewable.
  Verify: package type builds plus selected lease/generation/authorization/ended-turn/uncertainty tests, context sealing across normal delivery and thread creation. Test the persistence boundary, not only in-memory request state.
- [x] Opus UI: Send split control and explicit one-shot Steer now, Cmd/Ctrl+Shift+Enter, pending Edit/Cancel/Steer now, accessible eligibility/target/outcome feedback. Queue stays default; no new account-preference infrastructure. Preserve Tab, mentions/skills, images, newline shortcuts and original composer draft. Keep edited text if dispatch wins. Live actions require real durable APIs.
  Files owned by Opus UI: `packages/web/src/components/{conversation-composer,conversation-page,conversation-timeline}.tsx`; new small delivery/eligibility helper/component files as needed; `packages/web/src/lib/{query-keys,live-conversation}.ts` only if necessary; affected focused unit tests and one representative browser spec. Agree any shared control client/contracts changes with sol-med.
  Verify: focused UI logic/draft/keyboard checks and `pnpm web:check`; representative browser wiring with one worker. Cover unsupported/unverified capability, target/turn changes, races and uncertainty at the lowest useful layer.
- [x] Update `docs/product-boundary.md` with the bounded approved steering exception and document the final feature/delivery contract in `docs/steering.md`; update relevant user-facing shortcut documentation. Review content/commands/links.
- [ ] Foreman combine backend/UI on a reviewable branch, resolve shared-contract conflicts, and return completed implementation to coworker before verifier QA. Run focused integrated acceptance; required CI covers broad integration. Report exact checks and remaining CI/provider limits. Do not merge, publish or run release checks as routine development verification.

## References

- Parent: https://notes.minusculelabs.com/notes/note_01a20b0bd4bb75b9b7b8847a1c73238a
- M2: https://notes.minusculelabs.com/notes/note_01a20b0bcd977163a5242829b3a019ca
- M3: https://notes.minusculelabs.com/notes/note_01a20b0bd4a3729ca1ab65e62b5b5602
- Steering conversation: conversation_01a20ad03377743ea78ebd4ed879378a
