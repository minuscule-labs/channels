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
