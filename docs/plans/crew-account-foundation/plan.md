# MC-05: authenticated principal and service authority

Approved scope: the hosted-small-team Phase 1 account/resource foundation, continued by the owner on 1 December 2026 with explicit permission to reconcile/rebase existing work and use MinuNotes examples. This is the first reviewable MC-05 slice; sign-in/invitations (MC-06), complete hosted ingress (MC-07), execution grants and deployment retain their separate acceptance gates.

- [x] Inspect current main, Notes authentication/resource-access/invitation examples and the unmerged local-owner login draft without editing those checkouts.
- [x] Create isolated `codex/crew-account-foundation` from main `5f4b4508d42b244125a09cc3d56df7672cadb198`; preserve active/uncommitted worktrees.
- [x] Define provider-neutral authenticated account/service authority and workspace access ports. Distinguish verified account subject, durable account ID, collaboration human and workspace role. Session credentials, supplied actor headers and endpoint URLs are not account authority.
- [x] Add durable singleton service identity and unique provider-subject/account/human bindings to private Relay storage. Preserve existing migrations, data and local Runtime owner identity. Support disabled accounts and idempotent binding without reassignment.
- [x] Implement a server-only resolver over an injected verified-session provider plus current identity/membership reads. Fail closed on missing/expired sessions, disabled or unmapped accounts, wrong authority, spoofed actor, unavailable membership and insufficient role. Re-resolve current membership per operation; do not cache role in session claims.
- [x] Verify two accounts/two workspaces, distinct authorship and server roles; actor/authority spoofing; session/account/member revocation; restart and concurrent/idempotent persistence; atomic rejection of binding collisions. Run affected Control/dependency compilation and explicit new tests. Check an existing standalone-local initialization path to retain compatibility.
- [x] Independently review the exact implementation and document evidence/limits; authority-read and async-expiry findings corrected and verified.
- [x] Open [draft PR #148](https://github.com/minuscule-labs/channels/pull/148) and move MC-05 to In Review after review and focused checks passed.
- [x] Required current-target CI passed and #148 merged into pilot integration at `2920450`.
- [ ] Main landing, release/deployment and complete hosted ingress remain separate gates.

## File inventory and checks

| Files | Change | Smallest useful verification |
| --- | --- | --- |
| `packages/core/src/account-principal.ts`, `packages/core/src/index.ts` | Authority/principal, storage and verified-session/resource policy ports; reuse existing Workspace roles and Identity types | Control dependency compile; resolver contract cases below |
| `packages/relay-storage-drizzle/src/{account-principals,schema,storage,index}.ts`; `drizzle/0031_account_principals.sql`, `drizzle/meta/_journal.json`; `test/account-principals.test.ts`; existing-core workspace dependency in `packages/relay-storage-drizzle/{package.json,tsconfig.json}` and corresponding `pnpm-lock.yaml` importer | Durable authority and provider-subject binding with uniqueness, disabled state, transaction/restart semantics | Explicit storage test file covering current upgrade, reopen, conflicts and concurrency |
| `packages/control/src/account-principal.ts`; `packages/control/test/account-principal.test.ts` | Resolve authenticated subject to active human and current workspace role; verify claims before dispatch | Explicit resolver test file with two users/workspaces and spoof/revocation denials |
| `docs/plans/crew-account-foundation/{plan,summary}.md` | Notes references, integration points, exact checks and next dependencies | Content/link/diff review |

## Notes examples and reuse decisions

Read-only references in `/Users/davidkennedy/Workspaces/minuscule-labs/notes`:
- `src/api/lib/auth.ts` and `middleware/authentication.ts`: Better Auth verified sessions and distinct browser/API-key/OAuth contexts. Notes uses email OTP. Keep this first Crew boundary provider-neutral so account work does not depend on an email sender or force a password-only hosted flow.
- `src/api/lib/collaboration-access.ts`: effective role from current resource grants, independent of session identity. Reuse Crew's existing workspace memberships rather than duplicating roles in auth rows.
- `src/api/lib/collaboration-invitations.ts` and frontend `routes/invite.$token.tsx`: hashed expiring grants, account match and explicit acceptance. Apply in MC-06, not a second invitation system in this slice.
- Existing local-login `local-auth.ts`, `password-browser-auth.ts`, `auth-schema.ts`, `auth-storage.ts`: reuse the private-storage/account-human distinction and authoritative session/revocation principles. Do not copy its singleton binding, loopback-only composition, stale migration 0024 or broad UI patch into this foundation.

## Boundaries

No new public auth/hosted route is enabled here. This resolver is the server boundary consumed by MC-06/MC-07; it is not a complete hosted deployment. Existing local launcher/authentication remains active and unchanged. No new external dependency (only an explicit dependency on the existing core workspace package), ID rewrite, CLI rename, account-library migration, external-host connector, release, installation or restart. Service identity follows the private database rather than endpoint URL; restored state retains its authority. Deliberately forking a copied installation requires a separately specified identity/reset workflow.

## Hosted-pilot continuation — 2 December 2026

Owner authorized continuing the approved buildout after adopting the pilot integration workflow. Refresh the existing task history by merging integration rather than rewriting published commits.

- [x] Merge `origin/codex/crew-hosted-pilot` into the isolated MC-05 checkout; preserve existing source worktrees and PR history. Expected integration changes: release metadata, terminal preview port fixes and workflow docs. Resolve only demonstrated conflicts.
- [x] Compile `packages/control` and dependencies; run `account-principals`, `account-principal`, the two previously affected historical migration fixture files and the existing local initialization/reopen case. These checks cover account persistence and current-main integration; broad verification stays in ready-PR CI.
- [x] Review the combined diff, update this plan/summary and publish the existing PR head. Files edited directly: this plan and `summary.md`; source changes only if a concrete integration failure requires a scoped fix.
- [x] Mark #148 ready and require current-target CI before merging into `codex/crew-hosted-pilot`. Refresh #150 only after the parent lands; no third stacked PR. No release or installed-service change.
