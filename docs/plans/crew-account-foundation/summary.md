# MC-05 account foundation

Status: implementation and focused review/checks passed; [PR #148](https://github.com/minuscule-labs/channels/pull/148) is available on `codex/crew-account-foundation`, baseline main `5f4b4508d42b244125a09cc3d56df7672cadb198`. This is a server-only prerequisite for sign-in/invitations and closed hosted ingress. No public authentication route or deployed hosted product is claimed.

## MinuNotes examples applied

- Verified browser sessions establish the authenticated user; API-key and OAuth contexts are distinct. Crew keeps its authenticated account subject separate from the collaboration human and service authority. Future integration actors do not become human owner sessions.
- Current resource grants determine effective roles. Crew reuses current workspace membership rather than accepting a session/body role or duplicating membership in authentication storage.
- Notes invitations bind a hashed, expiring invitation to the authenticated invited account with explicit acceptance. That remains the next MC-06 flow, with email OTP as an existing product reference.
- Crew's local-owner login draft demonstrates private authentication storage, stable account/human mapping and authoritative revocation checks. Its singleton-owner policy, loopback HTTP composition, old migration slot and UI patch are not imported into this multiuser foundation.

Notes source references: `src/api/lib/auth.ts`, `src/api/middleware/authentication.ts`, `src/api/lib/collaboration-access.ts`, `src/api/lib/collaboration-invitations.ts`, `src/frontend/routes/invite.$token.tsx`, `src/frontend/lib/auth-client.ts` in the sibling Notes repository. Reference revision: `ae69598a3ccf5260ce1b58530d20839e7f14488a`; these referenced files have no working-tree diff. These files were read only; Notes has unrelated active changes that remain untouched.

## Integration boundaries

An authentication provider verifies credentials/sessions. The resolver accepts only that trusted server port's verified subject, looks up its durable account/human mapping, then checks current account, human and workspace membership. Client identity/role/authority fields cannot establish permission. A service's endpoint can change without changing its persistent authority ID.

MC-06 supplies the real sign-in and invitation composition, reusing the provider-neutral port. MC-07 must apply it to every admitted hosted resource request and revalidate long-lived streams and in-flight operations. This change does not expose the existing local gateway as a hosted route. Shared agent execution grants remain MC-08; a membership role is not a filesystem or host-administration grant.

## Verification and review

Author verification passed:

- `pnpm exec tsc -b packages/control --pretty false` — affected package/dependency compilation.
- `node --test packages/relay-storage-drizzle/dist/test/account-principals.test.js` — 4 persistence tests (upgrade through0030, restart, existing configuration/Runtime-owner retention, concurrent authority/binding, immutable conflicts and disabled state).
- `node --test packages/control/dist/test/account-principal.test.js` — 5 resolver tests (two accounts/workspaces, spoofed author/authority, fresh roles/status/session revocation, unmapped/nonhuman/expired inputs, expiry during awaited reads, sanitized infrastructure failure).
- Frozen installation and `git diff --check` passed. External dependency resolutions are unchanged; the lockfile adds only the existing core workspace dependency.

Coordinator independent review: reviewed the complete core/control/persistence/migration and test delta. Two findings were corrected before handoff: authority reads attempted an INSERT per request, and expiry could pass before awaited reads but elapse before admission returned. Established authority reads are now read-only, and expiry is rechecked after awaited authentication/resource reads. No remaining actionable finding within this server-only boundary.

Coordinator independent execution on the final application patch:

- `node --test --test-name-pattern='two accounts|actor, role' packages/control/dist/test/account-principal.test.js` — 2 selected tests passed.
- `node --test --test-name-pattern='local product initializes once' packages/control/dist/test/control.test.js` — 1 selected existing initialization/launch-cookie/lock/persistence-reopen regression passed.

Implementation commit: `19154b2909481ab59edb8be40ea86a9c64895d76`; subsequent documentation-only tracking changes do not alter that application patch.

These are 10 distinct focused tests overall, with two security cases independently repeated. The account tests use real private SQLite persistence plus an injected verified-session provider and resource fixtures. They do not prove genuine identity-provider login, invitation delivery, complete public-route authorization or immediate transport cancellation. MC-06/MC-07 must supply and accept that composition. No UI changed, so browser checks were not added. Broad integration remains required CI once the PR is ready; no full-suite/release acceptance is claimed.

## Current-main merge preparation — 1 December 2026

Integrated main `a91e9b4b237b95b1811596ff7862c8ff15f9c693` in an isolated checkout, preserving the author’s final tracking update and original worktree. The complete foundation delta was inspected; it adds no public route or credential verifier. Locked installation, affected Control/dependency compilation, all nine account/persistence tests and the existing local initialization/reopen case passed on the combined tree. The PR is being marked ready for required full integration CI; these focused checks do not claim a full-suite pass or hosted login acceptance.

Ready-PR CI exposed two older migration fixtures that synthesized a historical schema by deleting migration records and selected tables from a current database. Their setup now also removes the new account/service tables before replaying migrations; production migration behavior is unchanged. Both failing fixture files and the new account-persistence file pass together (10 tests), with affected storage compilation. Fresh required CI verifies the correction.

## Hosted-pilot integration refresh — 2 December 2026

Merged integration `0dd0b74` (including v0.0.51 main `5a94041`) into the existing published MC-05 history without conflict or application source changes. This is a merge refresh, not a rebase. The original author checkout remains untouched. Required current-target CI runs after ready-for-review; earlier cancelled/skipped jobs are not a pass.

Focused verification passed on the combined tree: affected Control/dependency TypeScript compilation; all 15 tests across resolver, account persistence and the two historical-migration fixture files; existing local initialization/reopen test (1). No broad local suite, release check, packaging smoke or service restart. #150 remains stacked until this prerequisite lands.
