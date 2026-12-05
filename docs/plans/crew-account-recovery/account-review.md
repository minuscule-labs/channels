# Independent account/access review

Reviewed 4 December 2026 against the accepted main-sync source and installed BetterAuth 1.7.24 implementation. This review covers Stage B; role transfer, SMTP and database restore are separate.

## Boundaries checked

- Protected routes derive the target from the real original cookie session and require expected account/service headers. Extra target fields and foreign Origin are rejected. Transaction-local revalidation reads the pinned durable session without provider renewal. Password changes intentionally return success after revoking that session, rather than applying a contradictory post-write session check.
- Password credentials retain BetterAuth's existing hash/verify format. Reset proof, credential replacement and all target-session/outstanding-proof invalidation share one private transaction. Tokens are hashed, purpose scoped and expiring; public reset has no issuance endpoint, no caller-selected target and no automatic login. GET only serves the form.
- Review found a concurrent old-password sign-in could otherwise insert a session after reset. Credential verification and session insertion now serialize with reset in the same private write boundary. A bounded database-object queue prevents same-client write overlap; cross-connection/process authority remains SQLite's responsibility.
- Human display-name writes change only name/timestamp under an active-human condition. They preserve status/profile and update roster revisions through the actual hosted service. The private display name is canonical; explicit scoped reads reconcile an interrupted public projection. Review checked the controlled disable and rollback paths.
- Offline operator recovery validates existing private owned files/profile/key/schema/service authority and holds the existing lifetime lock. It does not initialize missing authority, migrate/backfill, replace keys, adopt local state, start Runtime or grant workspace-admin account-takeover powers. Recovery proof is printed only as intentional operator output.
- Browser requests retain fixed account/service expectations. Reset fragments are removed before rendering, consumed proof is cleared on success and password fields are cleared on submit. Different currently signed-in accounts get an explicit switch choice. Acknowledged display-name changes refresh membership display immediately.

## Independent verification

The coordinator ran three focused current-backend cases: disabled identity during name projection, reset rollback when session deletion fails, and concurrent old-password login/reset. All passed. Author's affected auth/access/membership/CLI, web access and single production browser evidence is recorded in [account-summary.md](./account-summary.md); it was reviewed rather than duplicated broadly.

Visually inspected settled full account-settings card, reset form and reset confirmation. Password fields were blank and no proof was visible. Documentation commands, TTL/session behavior, relative links and whitespace were reviewed.

Required exact-head/current-base CI remains the broad acceptance gate. This is not a new genuine model proof, deployed service, release or database restore acceptance.

## Pre-merge logout follow-up

Stage C investigation identified and reproduced an account-session durability flaw on the prior Stage B head: logout acknowledged success while an unrelated account transaction was open, but the original cookie remained valid after that transaction ended. A follow-up row probe showed the session had never been deleted. Installed BetterAuth's `api/routes/sign-out.mjs` catches deletion failures and still returns success. A direct account-disable probe instead failed with `SQLITE_BUSY` without acknowledging a write; the evidence does not show general private-write rollback leakage.

Before accepting Stage B, the writer serialized BetterAuth logout through the existing private transaction queue and added a controlled failure-before/pass-after regression. It verifies the original cookie remains invalid, the response still clears cookies, and a later account mutation is denied. The intended semantics serialize logout after already-admitted writes; this does not cancel earlier work. Logout also verifies the signed cookie's session and requires its durable row to be absent before committing success; a remaining row returns503. Author passed 16 affected account/auth/HTTP/logout cases on the corrected source. The coordinator independently passed both the contention regression and injected actual-provider deletion failure (163ms/134ms); invalid-cookie clearing remains covered. Source review found no remaining actionable issue. Fresh exact-head CI is required for the corrected head; Stage C remains a separate slice.

## CI fixture startup correction

Run `47443202596` on account source `481cccc` passed Linux/macOS, packaging and browser shards2/3, but shard1's isolated Team server could not bind59432. Its98 ordinary browser cases and19 skills cases had passed; no Team assertion ran. The failed runner did not retain a socket inventory, so its prior socket owner is unknown. An isolated Linux probe reproduced a client connection in TIME_WAIT preventing a listener within the default ephemeral range; this establishes the collision mechanism, not that runner's exact event history.

Reviewed the workflow-only mitigation: existing Team/hosted environment plumbing selects29432/29433 and29542/29543, below the default Linux client-port range; failure-only diagnostics report that range and relevant sockets. Product/default local ports, assertions, single-worker isolation and refusal to reuse another server remain unchanged. YAML/shell checks, three existing CI guards and one Team plus one hosted browser flow passed on the selected ports. All required checks must pass on the new source before merge.

## Removed-member refresh correction

Run `47446230200` passed both platforms, packaging and browser shards2/3; the isolated Team fixture now started, but its original removal case did not reach No workspace access. A local exact-case trace on the same source showed removal returned200, followed by788 denied member reads and787 aborted workspace requests. The newly added profile-refresh prop reused the parent workspace-request revision: each child403 triggered another parent revision and child fetch, starving the authoritative empty workspace response.

Reviewed the narrow fix: a separate profile revision changes only on acknowledged profile save. Workspace membership refresh no longer feeds back into its own denied child query; immediate profile/member-name refresh remains. The existing browser case holds the empty parent response until a child denial and checks bounded denied reads, preserving all original removal/invitation/logout assertions and the original visibility deadline. Its polling clock is controlled so the request-count assertion cannot race the ordinary15-second poll. Cancellation handling ignores only a superseded route already being handled.

Author production type/build and both affected Team and hosted profile/recovery flows passed. The controlled trace now has one403 and one aborted parent request. The coordinator independently passed the exact controlled removal case (one worker,4.0s) and visually inspected its settled No workspace access screen. Backend source is unchanged. Required CI must pass again on this corrected source; no earlier failure is waived.

## Existing sound-test readiness correction

Run `47449208857` passed both platforms, packaging and browser shards2/3. Shard1's existing restored-sound case sent its keyboard gesture before the app was ready; its isolated Team step therefore did not run. AppShell, sound implementation/mock, entry, fixture and this test have no delta from accepted18ca335. The exact test passed locally on both the current and accepted-equivalent source, so that alone did not establish the cause.

A controlled app-module gate on both sources established the missing barrier: after DOMContentLoaded, persisted preference and init-script zero counters already pass while the app is absent; a trusted Shift then resumes zero contexts. After the loaded authenticated Workspace agents heading, the same gesture resumes one context and leaves the saved preference unchanged. Reviewed the two proof records and the minimum test-only correction: await that existing loaded UI after each reload, including the muted case. All original sound/context/preference and subsequent-message assertions and timeouts remain. No product code, test hook, delay or retry was added. The author's exact corrected browser case passed in6.3s. Fresh required CI remains the acceptance gate for this delta.
