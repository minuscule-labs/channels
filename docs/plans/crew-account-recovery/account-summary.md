# Account and operator recovery author handoff

Stage B only, based on accepted current-main sync source `39ddc77`. Root owns final independent review, pilot ancestry merge, scoped PR, required exact-head CI and Notes acceptance. No release/deployment is included.

## Implemented

- Explicit cookie-derived current-account profile read/save, current-password change and other-session revocation. Fixed account/service expectations and approved Origin remain mandatory. The original login session is revalidated inside the private write transaction; no caller-selected account or human ID is accepted.
- Private `user.name` is canonical. The narrow public projection updates only an active human's name/timestamp, preserves current status/profile, refreshes existing roster revisions and emits through the actual hosted service. An explicit scoped profile read repairs an interrupted cross-database projection. Profile acknowledgement refreshes the Team member list immediately.
- Password change uses BetterAuth-compatible hashing, verifies the current password, consumes outstanding resets and revokes all sessions including the current session. Normal sign-in follows. Other-session revocation retains the pinned current session.
- Offline `minu-crew-hosted recover-account --data-dir <existing> --account <exact-name>` validates owned marked state, existing stable key, schema and matching existing service authority under the same lifetime lock. It skips migrations/backfill, does not initialize authority, load Runtime instances, start agents or modify profile/key/membership. Only operator stdout receives the fragment reset link; fixed failure output hides internals.
- Reset links expire in 15 minutes and store only a purpose-namespaced proof hash in the existing private verification table. Issuance preserves sessions. Completion atomically replaces the credential, consumes all outstanding same-user reset proofs and revokes sessions. It never automatically logs in, restores disabled accounts, or consumes on GET. No issuance HTTP endpoint exists.
- Login credential verification and session insertion now hold that same private transaction. A small WeakMap queue orders writes sharing one libSQL database object; database transactions retain cross-connection/process authority. This closes a verified old-password-login/reset race and prevents overlapping same-client write transaction errors.
- Existing Team UI contains account settings, reset form/confirmation and honest no-email help. Proof fragments are removed before rendering and consumed proofs are cleared immediately from parent page state. Resetting one account does not automatically log out a different account signed into the browser.

## Focused verification

- Control/dependency compile passed.
- Author auth/account/access/membership checks: 23 passed on the final backend plus the corrected exact offline CLI case passed separately (24 distinct selected cases total). Coverage includes expiry/reuse/concurrent reset, credential/proof/session rollback, current-password denial, other-session preservation, same-account session substitution, disabled account/identity, cross-database profile reconciliation, memory/SQLite roster projection/events, real auth compatibility and existing membership transaction behavior. Final review extended the exact-account reset case with a second active account: its session, identity and workspace membership remain unchanged after the owner's reset. That exact extended case and Control compile passed (465ms test).
- The controlled login race pauses the actual BetterAuth password verifier after verification, confirms transaction-bound storage, attempts reset, releases in `finally`, and verifies no old login cookie/session survives. The test has a bounded timeout. Root independently passed disable, rollback and login-race cases.
- Web account access unit file: 7 passed, including reset-fragment removal. Production web typecheck/build passed after the final member-list refresh change.
- One hosted production browser flow passed on final source (one worker, 7.5s). It retains shared conversation/start/live/image/thread/logout assertions and adds profile save with immediate member-name refresh, other-session action, actual offline recovery issuance while service stopped, service restart, issuance preserving the current cookie, reset completion, normal new-password sign-in with identical account principal and retained conversation history. Fake agent ports only; no external provider call.
- CLI root help and documentation commands reviewed; whitespace check passed. Required account PR CI remains pending. No full local suite, packaging smoke or current-pin genuine model proof is claimed.

The initial offline test used a fixed approved origin with a random listener port; the Host guard correctly denied it. The fixture now reserves a matching port. The initial controlled concurrent sign-in/reset test exposed overlapping local libSQL writes; the bounded database-object queue fixed it, after which the affected auth/membership cases passed. No guard was weakened.

## Safe screenshot artifacts

Directory: `/private/tmp/channels-crew-account-recovery/packages/web/test-results/hosted-app-real-account-ri-5963e--and-clears-scope-on-logout-chromium/`

- `crew-account-settings.png`: full expanded account card, password fields blank.
- `crew-account-reset.png`: reset form after URL proof removal, password blank.
- `crew-account-reset-complete.png`: settled confirmation, no proof or password.
- `crew-rich-hosted-conversation.png`: settled parent/thread UI retained from sync.

Screenshots were visually inspected. [Operator/user instructions](../../crew-account-recovery.md) describe session behavior, uncertain responses and the distinction between service operator and workspace admin. Roles/owner transfer, SMTP and database backup/restore remain separate stages.

## Pre-merge logout durability correction

A controlled Stage C reconnaissance probe exposed a Stage B session defect before account acceptance: BetterAuth logout used the root database outside the private transaction queue. It could acknowledge logout while another same-database account transaction was open, yet the original session remained valid after that transaction rolled back. A follow-up row observation confirmed the session row already still existed before rollback; a direct ordinary account-disable write instead reported SQLITE_BUSY without acknowledgement. This is a false logout acknowledgement under write contention, not evidence that rollback restored a deleted row. The new bounded regression reproduced that observable failure on the previous source, then passed after logout was moved into the existing private immediate transaction/queue. Clearing-cookie semantics remain unchanged. Acknowledged logout now remains revoked after the prior transaction rolls back and cannot authorize a later account mutation. An earlier already-admitted operation can finish before logout; no cancellation guarantee is claimed.

Control compile and all nine account cases plus four existing auth cases passed after this correction. The existing membership join/logout fixture was narrowed to hold its intended first admission receipt only, rather than also intercept the newly transactional logout; its authority assertions are retained. Closed HTTP and that exact membership logout boundary also passed (15 affected cases total for this correction). This correction requires fresh exact-head CI; previous-head results do not establish account PR acceptance.


Installed BetterAuth explicitly catches session-deletion failures, so the final correction also verifies the signed cookie's provider session inside the transaction and requires its durable row to be absent after library logout. A remaining row produces unavailable/503 and no confirmed logout or clearing-cookie response. The injected actual-provider delete failure case passes, as does invalid-cookie clearing. Control compile plus ten account and four existing auth cases passed after this postcondition; the affected HTTP and membership logout boundaries are checked separately. This is still awaiting fresh exact-head CI.


## Existing browser sound-test readiness correction

CI `47449208857` later failed an unchanged main-browser sound-unlock assertion, before isolated Team verification. Current account source and accepted18ca335 share identical AppShell/sound/mock/test/main-entry/fixture source. Exact local cases passed on current8ab80a3 and accepted-equivalent39ddc77. A private controlled app-module gate on both sources proved the race: DOMContentLoaded, saved local preference and zero init-mock counters can precede app readiness, so an early genuine Shift has no handler; after the loaded Workspace agents view, Shift resumes once and preference/all stays unchanged. Safe results are in `/private/tmp/crew-sound-ready-vcv0gduz/{current,base}.json`.

The test now waits for that authenticated loaded view before enabled and muted gestures. All original audio, context, notification, preference and no-toggle assertions/timeouts remain. The exact corrected case passed6.3s with one worker. No application sound change, sleep, timeout increase, product test hook or broad repeat was added. Coordinator reviewed the minimal three-line test delta; fresh exact-head CI remains required.

## Stage B acceptance

PR170 merged into the hosted pilot as `9e14d4081989991b71657a2a69d19c2bdb9962a0`. All seven required jobs passed in CI47451350442, attempt1, for exact source `c562be6768a190ee2eea950ff885ff82d9c124f7` against accepted base18ca335: Linux/macOS, browser shards1/2/3, aggregate browser and release-package. Earlier failures were diagnosed and corrected; none was waived. Canonical checkout fast-forwarded cleanly. This accepts account/operator recovery on the feature branch; it is not main landing, release, deployment or database restore acceptance.
