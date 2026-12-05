# Manual data recovery: author handoff

Source is ready for coordinator review in `codex/crew-db-recovery`, based on approved `8b2ea7a`/accepted pilot `a10e3ee`. No writer commit, push, release, deployment, native provider call or original user-state operation was performed. Required combined-source CI and chosen-host acceptance remain pending.

## Delivered behavior

`minu-crew-hosted backup` captures both stopped-writer databases, attachment objects, hosted profile and key into an exclusively reserved private bundle. It holds the existing lifetime lock, takes SQLite snapshots, validates exact supported migration ledger/schema, integrity/foreign keys, account/service/profile/slot mappings and referenced image bytes, then publishes a size/digest manifest after file/directory synchronization. Temp uploads are ignored and deleting tombstones may lack bytes. Existing destinations and ancestry overlap are refused. The backup payload has a durable non-runnable marker; the outer incomplete marker also blocks startup before that payload marker exists.

`restore` requires a new state directory and explicit existing replacement project root. It validates the bundle, holds the destination lifetime lock, copies files using no-follow/fstat validation and complete writes, rechecks copied digests, sanitizes offline and revalidates before durable completion. Hosted startup rejects backup payloads and incomplete restores before and again under its lock. Failures before completion leave the destination fenced; on any reported failure, preserve it and retry into a new destination. No existing directory is replaced. The original bundle remains unchanged by restore.

Stable accounts, IDs, memberships, roles, settings, conversation/image/history and authored audit records are retained. Passwords are replaced with random valid hashes; old sessions/proofs/invitations and agent credentials are invalidated, and the cookie key rotates. Existing separate operator account recovery restores access to the same active people, never disabled ones. No global workspace-admin reset powers are added.

Old execution bindings, pending batches/shared sessions and runtime ownership are removed. Active history is retired at its conversation cutoff; cleanup is neutralized without deleting audit records. Pending messages are canceled, pending steering becomes uncertain, unfinished child tasks become blocked, and public/private cursors move past backed-up messages. Every config gets an explicit revoked availability grant, including prior default-enabled ones. Enable followed by Start creates fresh native ownership and does not replay old queued work. Normal non-restored restart behavior remains covered by existing tests.

No Core/storage interface, schema, migration, dependency, Runtime or persistent recovery UI/mode change was needed. The CLI passes existing packaged migration-asset paths and reads source/release product metadata without loading Runtime. The coordinator independently exercised a bundled CLI layout; that evidence is maintained in the root-owned review.

## Source inventory

- New Control `hosted-state.ts`: owned existing state/profile/key wrapper and shared startup guards. Existing `hosted-account-recovery.ts` reuses it while keeping existing-only authority checks.
- New Control `hosted-data-recovery.ts`: schema/manifest/file validation, coordinated backup, fenced fresh restore and offline sanitizer.
- Existing Control `hosted-cli.ts` early commands/help and `hosted.ts` early/under-lock guard only.
- New backend `hosted-data-recovery.test.ts`: four focused disposable cases. Existing hosted production fixture/spec extended with one roundtrip.
- New `docs/crew-data-recovery.md`, account/operator guide links, task plan and this author summary. Coordinator-owned `references.md` and `review.md` were not edited by the writer.

## Focused verification

- Control compile and dependency references: `pnpm exec tsc -b packages/control --pretty false` passed, including the final guard and focused-task fixture.
- New recovery file: all four cases passed after payload-marker implementation. Subsequent narrow deltas were checked with only affected cases: final outer-marker controlled race/corruption case passed; final pending-task/history/fresh-work case passed. Resource-close nesting and extra symlink/rehash-mapping assertions also compiled and their affected boundary case passed.
- Directly affected existing offline-account file (1) and hosted-app file (4) passed. These prove existing CLI recovery, normal native/account restart, disabled config preservation, wrong-state refusal and disconnected admission behavior. Later changes only add backup/incomplete-state guards and offline recovery logic.
- `pnpm web:check` and `pnpm web:build` passed. Build emitted the existing large-chunk notice.
- One production browser flow, one worker, isolated ports29542/29543: passed8.5s against payload-marker implementation. It exercises two real-cookie accounts, shared history/PNG, offline roundtrip, revoked old cookie, same-principal password reset, disabled restored agent, explicit availability+UI Start and fresh result2 with no historical turn replay. The later guard only adds rejection during the incomplete pre-payload-marker window, verified with the backend gate; successful browser behavior is unchanged. No web source changed after its passing build.
- `git diff --check` passed; doc flags/links reviewed. No full local suites or release/package smoke were run.

Safe restored screenshot: `packages/web/test-results/hosted-app-real-account-ri-5963e--and-clears-scope-on-logout-chromium/crew-restored-conversation.png`. Inspected: retained result1/history, no secrets; the existing image fixture is1px and appears correspondingly tiny. Fixtures/processes are closed and disposable data removed by cleanup; only safe test artifacts remain.

## Initial fixture failures and corrections

The initial new HTTP fixture omitted its required idempotency key, expected reset denial401 instead of the existing400 contract, and used positional invocation inserts without the later optional routing column. Those fixture assumptions were corrected without changing product behavior. Canonical temp paths were needed for deterministic filesystem fault hooks. The unsupported-schema check now modifies a cold snapshot and updates its digest to test schema validation directly rather than mixing source schema manipulation with a libsql snapshot client.

A test-only raw NativeSQLite audit connection was opened/closed while the restored libsql app was live, followed by observed `SQLITE_IOERR_SHORT_READ` on new message admission. Moving every raw audit read before live startup removed the failure; the first new send then passed. Product SQLite schema/sanitization work is offline under locks. The likely mixed-library/POSIX-lock explanation is an inference, not a production behavior claim. The committed fixture does not mix those live connections or log raw diagnostic payloads.

The focused-task fixture initially reused pending backlog as task context; actual core admission correctly seals referenced context. The final fixture creates the task from retained history first, then a distinct pending message, proving both blocked-task retention and pending-message cancellation with no assertion weakened. Normal fresh Start may connect its new session, so native assertions identify old session IDs rather than prohibiting the new connection.

## Remaining limits

These are manual commands on a private trusted bundle. Hashes are corruption checks, not authenticity. Project/native history/provider logins are excluded. No scheduler, retention, destination/encryption integration, SMTP or deployment is included. Stopping Crew does not terminate already-running external harness workers; the operator must isolate originals and inspect uncertain external effects before activating restored jobs. The operator guide records this explicitly. A portable fake-runtime drill is not genuine-model or target-host recovery acceptance.
