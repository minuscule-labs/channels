# Workspace administration author handoff

Stage C is implemented on corrected account source `481cccc5de356f2ba30c132df87c37a99dfcf520`. Root owns independent final review, accepted-base ancestry, scoped PR, required CI and Notes. No Stage C acceptance, release or deployment is claimed here.

## Behavior and boundaries

- Current owners can change another active human member/admin between those two roles. Ownership changes use a separate explicit transfer: the target becomes owner and the actor becomes admin atomically. Existing local owner/removal rules remain unchanged.
- The narrow Core service/storage operation checks active workspace, distinct active human actor and target, current actor ownership, target role and target membership timestamp. SQLite performs both transfer writes in one immediate transaction; memory applies both without an asynchronous gap after its checks. No generic human-role Core HTTP route was added.
- Team membership derives the actor from the real original cookie. A private immediate transaction holds the active actor session/account and the target's existing active Team binding/user/provisioning while the public transaction commits. A final callback revalidates original session, expiry and owner authority after public reads and immediately before the public writes. Public workspace/member/identity state is checked under that public transaction.
- Role and transfer POSTs use exact account/service expectations, approved Origin, bounded JSON and strict field allowlists. Browser input cannot substitute the actor, a foreign account or an owner role. Membership timestamp/role compare-and-swap rejects stale requests. Transfer responses allow the former owner to remain an active admin.
- Team UI uses the existing pending/error/refresh pattern. Only owners see role controls; transfer confirmation states the target and resulting admin role. Immutable account names disambiguate duplicate display names without exposing internal email or raw IDs. An uncertain action is not automatically replayed; role controls wait for authoritative member refresh.
- Workspace admin authority still does not grant global account recovery. SMTP and database recovery are not part of this slice. Logout durability was corrected in Stage B and merged into this branch before continuing; there is no additional auth-engine change in Stage C.

## Source inventory

- Core: `storage.ts`, `conversation-service.ts`, `index.ts`; public Drizzle `storage.ts`.
- Private authority: `account-principals.ts` adds an existing-only stable-identity lookup.
- Control: `team-membership.ts`, `team-access-contracts.ts`, `team-access-server.ts`.
- Web: `lib/team-access.ts`, existing `components/team-access-app.tsx` member controls.
- Verification: new `control/test/team-workspace-admin.test.ts`, extended closed HTTP boundary test, one new case in the existing Team Playwright fixture/spec.
- Documentation: continuation plan, read-only Notes references and [user/operator instructions](../../crew-account-recovery.md).

No table, migration, dependency, Runtime pin, provider integration, email delivery or backup/restore implementation changed.

## Focused verification

- Control/dependency compile and sequential production web typecheck/build passed. The first compile identified a missing Core type re-export and two test callback annotations, corrected before executing tests.
- Seven new admin cases passed: memory/SQLite fields and atomic role/transfer behavior; SQLite trigger failure on the second transfer write rolls back target promotion; real-account owner/stale/former-owner policy; disabled private account and concurrent public membership/identity disable; original-session substitution/expiry at final admission; admitted work/logout ordering; duplicate display names with immutable account-name projection.
- Existing affected contracts passed: closed HTTP access/role fields and Origin/scope/CAS (1); current issuer/member roles and logout during membership work (2); concurrent last-owner removal protection (1); memory/SQLite join/removal policy (2). Thirteen distinct focused backend cases total. Root independently passed the rollback and final-session/expiry cases.
- One real-cookie Team browser case passed with one worker: owner setup, teammate join, member-to-admin, admin-to-member, explicit transfer, former-owner role controls absent and new-owner controls visible. Existing fixture/config is reused; no browser matrix.
- Initial extended HTTP fixture temporarily left a previously ordinary member promoted, so its later original member-policy assertion correctly got invalid-input400 rather than forbidden403. The fixture now explicitly demotes the teammate before those unchanged assertions; the exact case passed afterward. No product guard was loosened.
- Documentation command/link review and whitespace checks passed. Required exact-head/current-base CI is still pending; focused results are not a full-suite claim. No packaging smoke or external model call was run.

## Safe browser artifacts

Directory: `/private/tmp/channels-crew-workspace-admin/packages/web/test-results/team-access-owner-changes--86fb8-rough-real-account-sessions-chromium/`

- `crew-ownership-confirmation.png`: member section only, explicit named ownership confirmation.
- `crew-new-owner.png`: member section only, new owner's controls.

These captures exclude invitation links and credentials and were visually inspected after the final one-worker browser pass (3.1s). Both views are settled and readable; the confirmation names the target account and the new-owner view shows the former owner as admin.

## Combined UI follow-up after parent refresh correction

Parent account fix `8ab80a30679693ff8e680d4a001dfb4b504678ec` was merged into this slice as `44f3d4837fd0d28f278758b3e95a5d674bf251fe`. Source review confirms only acknowledged profile saves increment the profile/member refresh counter. Parent workspace-list reconciliation no longer refires a denied child query; ownership actions retain their own panel mutation revision and parent role-key refresh.

Sequential production web typecheck/build passed (6.73s), then only the ownership browser flow passed on29432/29433 with one worker (3.1s). Promotion/demotion, named explicit transfer, former-owner controls absent and new-owner controls visible assertions remain intact. No application source change, backend/release checks or broad browser repeat was needed. Parent acceptance and this slice's exact-head/current-base CI remain pending.
