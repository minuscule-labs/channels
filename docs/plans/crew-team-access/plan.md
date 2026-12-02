# MC-06: no-email sign-in, setup and shared invitations

Authorization: owner continued the approved Crew hosted plan, explicitly requested Notes flows/setup as examples, and specified no emails with shareable links. Owner authorized rebasing as needed. MC-05 remains a separate PR; this stacked worktree preserves its current head and reconciles main. This continuation authorizes this concrete implementation slice; no new approval is needed for routine choices below.

- [x] Read Notes login/auth setup, invitation preview/accept/expired/mismatched-account flow, grant transactions and the old Crew singleton-login work.
- [x] Create isolated `codex/crew-team-access` from current MC-05 `076a8cc` and merge main `5a94041` without editing concurrent foundation/local-login worktrees.
- [x] Implement real password sign-in/out, durable private sessions and operator-proof owner bootstrap using the existing draft's pinned Better Auth1.7.24 pattern. No email sender, OTP or email-recovery requirement. Use account name/password if supported cleanly by the installed username plugin; any library-required internal email field remains server-only and carries no ownership proof. Public product DTOs expose only the actual account name/profile and safe principal.
- [x] Implement owner/admin-created, random hashed, expiring, revocable, single-use invitation links. Preview shows selected workspace/role; account creation requires a valid operator/invitation proof. Signed-in users explicitly accept; links are bearer grants with no email-recipient claim. No owner invitations; members cannot issue invitations or remove members. Preserve the last owner.
- [x] Make setup/provisioning/join effects durable and retry-safe across private auth and collaboration stores. Use stable server-generated human/workspace IDs and persistent claim/receipt state. Expiry/revocation and concurrent acceptances must not grant two people or resurrect removed membership on replay. Partial persistence failure must have a bounded, same-account recovery path; document actual transaction/admission limits.
- [x] Compose a closed team-access HTTP server/factory exposing only scoped authentication/setup/invitation/membership APIs and team-access assets. No fallback to local launch cookies, service tokens, arbitrary collaboration/control proxying or public Better Auth handler. Exact approved Origin/Host for mutations, HTTPS cookies except loopback fixtures, body/attempt bounds, safe errors, no credentials/tokens in logs/JSON/referrers. This access-only composition does not claim MC-07 conversation/stream ingress coverage or enable hosted mode in the installed local service.
- [x] Build real React team-access setup/sign-in/invite-review/team-member UI, grounded in Notes' flows and current Crew styles. Bootstrap/invitation tokens stay out of query strings/storage/telemetry; hold fragment proofs in memory after stripping them. Recheck auth on focus/account change; clear prior-account private state on logout/expiry. Preserve pending invitation through sign-in, require explicit Accept, show honest consumed/expired/revoked errors and permit sign-out/account switch. Include owner/admin create/copy/revoke-link and member-removal controls with truthful error/pending states. Only confirmed server results update membership.
- [x] Run focused backend persistence/session/invitation/HTTP contract checks plus affected compilation; relevant web type/logic checks and one real production-auth React browser flow with one worker. Include two independently signed-in users, distinct authorship, logout/restart, expiry/revocation/reuse and unauthorized member mutations. Preserve existing local initialization and current built application entry. No routine full suites/release smoke.
- [x] Independently review final source, fix actionable findings and record exact evidence/limits. Final read-only application review passed at snapshot `b0641ac29aa7ad16902610bd680159b53f6b3741ea12508fd87d9fe0a5ff3acc`.
- [x] Open [draft PR #150](https://github.com/minuscule-labs/channels/pull/150), stacked on MC-05 PR #148, and reconcile MC-06 to In Review with verification/readback.
- [x] Required current-target CI passed and #150 merged into pilot integration at `78d2e3f`.
- [ ] Main landing, release/deployment and full MC-07 hosted ingress remain separate gates.

## File inventory and ownership

Backend writer owns:
- `packages/control/src/{team-auth,team-membership,team-access-server,team-access-contracts}.ts`; optional narrow `team-access-paths.ts` for private key/setup handling; corresponding explicit `packages/control/test/{team-auth,team-membership,team-access-server}.test.ts` and private fixture.
- `packages/core/src/account-principal.ts` only additive real-session/resource ports as required; existing core workspace membership/storage/service/types and focused tests only where a durable join receipt is necessary for cross-store retry safety. No broad authorization rewrite.
- `packages/relay-storage-drizzle/src/{team-auth-schema,team-auth-storage,account-principals,schema,storage,index}.ts`; additive private0032 migration and journal; focused team-auth storage tests. Preserve0031 account bindings and current historical migration fixtures.
- If required for atomic membership/receipt commit: core storage port plus implementations in `packages/core/src/storage.ts` and `packages/storage-drizzle/src/{storage,schema}.ts`, additive next public0022 migration/journal and affected explicit storage test. Use this only for demonstrated same-account join replay/removal fencing; do not use best-effort cross-database rollback.
- `packages/control/package.json`, `pnpm-lock.yaml`: pinned Better Auth1.7.24 and its same-version Drizzle adapter, as in the installed prior draft; exact installed APIs/schema must be inspected. Export browser-safe type-only contracts as `./team-access-contracts`. No frontend credential dependency or native-runtime change.

Frontend writer owns:
- `packages/web/team.html`, `packages/web/src/team-main.tsx`, `packages/web/src/components/team-access-app.tsx`, `packages/web/src/lib/team-access.ts`; optional tightly related subcomponents/logic modules; reuse current Crew styles.
- `packages/web/vite.config.ts` additive multi-entry build preserving existing index.html, proxy and frame policy; `packages/web/test/team-access.test.ts` for focused flow/proof/redirect/state logic.
- `packages/web/team-access.playwright.config.ts`, `packages/web/test-team-access/{fixture-server.mjs,team-access.spec.ts}` for one isolated production-server/built-React flow. Backend public server API is the test target; no entirely mocked auth success path.
- `packages/web/tsconfig.json` to check the dedicated browser config/spec; `.github/workflows/ci.yml` to run the isolated production team flow once on browser shard1 after focused acceptance; `packages/web/package.json` only if a focused existing-runner command is needed; coordinate shared lockfile with backend writer. CI wiring only after focused proof, scoped to one existing browser shard, without rerunning the entire suite locally.

Coordinator owns `docs/plans/crew-team-access/{plan,contracts,summary}.md`, Notes tracking, independent review/selected verification, commit/PR reconciliation. One writer per file; no source changes in Notes, old login or the foundation worktree. Writers must coordinate contracts directly, stop builds before handoff and not commit/push independently.

## Notes references and adaptation

Read-only sibling Notes: `src/frontend/routes/auth.tsx`, `src/frontend/routes/invite.$token.tsx`, `src/frontend/lib/auth-client.ts`, `src/api/{routes/auth.ts,lib/auth.ts,lib/collaboration-invitations.ts,lib/collaboration-access.ts}`. Notes verifies email OTP and recipient email; Crew explicitly omits that delivery/ownership model. Preserve its explicit acceptance and current-resource authorization pattern, using password accounts and manually shared grants. Keep Notes' pending/error handling but handle library return errors explicitly and do not copy development OTP-terminal text.

## Hosted boundary

MC-06 completes account/team-access flows in an explicit access-only composition. MC-07 still must expose conversation/search/attachment/control/lifecycle/stream routes through current resource authorization with revocation during I/O. No generic API key or internal service credential becomes a browser session. MC-08 defines execution grants; MC-09 supplies installed hosted deployment/supervision. Do not expose the old singleton-owner gateway or claim a usable shared-agent deployment from access-only browser acceptance.

## Pilot continuation: historical migration fixtures — 2 December 2026

Owner authorized continuing the approved buildout. A focused pre-CI persistence check reproduced two failures: the older account-library and agent-account-skill fixtures remove migration journal entries from a current database while leaving the newly added `team_auth_*` tables. Replaying0032 then fails because those current tables already exist. This is invalid historical fixture construction; production migrations are not changed.

- [x] Reproduce with affected storage compilation and the two explicit historical fixture files plus account-principals. Two fixture failures, eight passing cases.
- [x] Correct only `packages/relay-storage-drizzle/test/{account-library,agent-account-skills}.test.ts`, constructing a valid pre-migration schema by removing0032 tables before replay (or an equally narrow historical-schema fixture correction). Preserve realistic authored/configuration state and existing assertions; do not weaken production migrations with IF NOT EXISTS.
- [x] Rerun failing files and account-principals/team-auth migration checks after affected storage compilation. Independently inspect the fixture-only diff; document evidence in this plan/summary.
- [x] Commit/publish the scoped #150 fixture fix (`0a38fb5`); #148 landed after required CI, and this task refreshed cleanly onto integration `2920450`.
- [x] Retarget #150 directly to integration, mark ready and require current-target CI before merge. No third stacked PR, release or installed-service change.

## Required CI finding: public upgrade snapshot — 2 December 2026

Current-target CI run46900188297 failed one public storage migration test: its complete post-upgrade schema snapshot lacks the new expected-empty `team_join_receipts` table. The migration itself succeeded and existing rows matched.

- [x] Update only `packages/storage-drizzle/test/folder-storage.test.ts` expected post-upgrade snapshot to include empty `team_join_receipts`, keeping preservation/foreign-key/reopen assertions intact.
- [x] Compile affected storage and rerun the failing test title plus existing `team-membership.test.ts` receipt persistence checks. Review exact diff, publish correction on #150, and require new-head CI. No production migration or assertion removal.
