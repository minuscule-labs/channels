# MC-06 no-email team access

Status: In Review in [draft PR #150](https://github.com/minuscule-labs/channels/pull/150); implementation, focused acceptance and independent source review passed on `codex/crew-team-access`, isolated at `/private/tmp/channels-crew-team-access`. Stacked on current MC-05 PR148 head076a8cc and reconciled with main5a94041; original foundation/integration and local-login worktrees are preserved. No release, deployment or installed-service change.

## Product flow

The owner specified no emails and manually shareable links. Use account-name/password sign-in, not email OTP, mail delivery or a typed-email ownership claim. Operator creates the first owner's setup proof outside public HTTP. Owner/admin-created invitation links show workspace, role and expiry; the recipient signs in/creates an account and explicitly accepts. Registration alone is not workspace membership. Used links cannot admit a second account or re-enable removed membership.

Setup and invitation proofs use URL fragments, stripped before React renders and retained only in page memory across auth/account-switch/review. Link creation and its authorized same-intent retry may return the same bearer URL to its creator; lists/revocation/status never reveal stored raw proofs. Library provider/session credentials, internal email fields and session records remain private. Account/session responses are minimal DTOs.

## Notes references

Read-only Notes reference revision: `ae69598a3ccf5260ce1b58530d20839e7f14488a`; the referenced files had no working-tree diff. Sibling Notes files: frontend `routes/auth.tsx`, `routes/invite.$token.tsx`, `lib/auth-client.ts`; backend `routes/auth.ts`, `lib/auth.ts`, `lib/collaboration-invitations.ts`, `lib/collaboration-access.ts`, `lib/otp-email.ts`. Notes establishes verified session identity independently of current resource grants and makes invitations explicit preview/accept operations. Crew adapts those patterns to bearer links and password accounts, removing Notes' email-OTP and invited-email match requirements because no email is sent. Its development terminal/OTP text is not copied into Crew.

The installed earlier local-login draft provides pinned Better Auth1.7.24/Drizzle adapter examples, authoritative cookie/session checks and private authentication state. Its singleton owner mapping, stale migrations and broad UI patch are not imported. The installed username plugin APIs/schema were inspected before use.

## Boundaries and review points

This is an explicit access-only server/factory and separate built `team.html` entry. It must not forward local launcher cookies, internal service tokens or arbitrary Core/Control API routes. Existing local index, routes and proxies retain their current composition. MC-07 must provide complete conversation/search/attachment/control/lifecycle/stream hosted ingress and revalidation during I/O; MC-08 execution grants and MC-09 installed pilot deployment remain separate.

Private invite claim and public membership commit need durable same-account receipts. Claim records distinguish consumed/admitted from completed membership; a consumed link is not falsely reported as revocable after admission. Public membership/receipt commit must converge after failure and must not replay a previously removed grant. Setup/account provisioning similarly needs stable server-generated IDs and recoverable partial progress across the private/public stores.

Review found an observed-account race: a shared cookie can switch accounts before another tab receives the auth-change notification. Authenticated access requests therefore carry expected account/service headers strictly as mismatch-denial constraints, checked against the real session. Status/login remain discovery/authentication operations. Frontend account/workspace generations and current-resource refresh complement this pre-dispatch guard; request claims never establish identity.

Independent review found a public-preview expiry defect: completed invitations remained publicly previewable after expiry. Public preview now expires every original link. A distinct authenticated, account-scoped pending-join recovery preview supports the already-admitted claimant within its persisted short recovery window, without allowing completed/anonymous/other-account previews. This closes the UI reopen/restart gap as well as the metadata lifetime issue. The disabled-target continuation guard and same-document fragment reopening were also corrected and verified before final review closure.

## Verification and attribution

Backend author evidence:
- `pnpm exec tsc -b packages/control --pretty false` passed.
- Explicit Control `team-auth`, `team-membership` and `team-access-server` compiled test files passed across the focused development/fix runs: 4 session/setup, 6 invitation/recovery and 1 HTTP cases.
- Private `team-auth` migration/rollback test: 1 passed. Public `team-membership` memory/SQLite receipt parity and forced receipt-write rollback tests: 3 passed. Total: 15 new backend cases; focused affected cases were rerun after fixes, not all workspace tests.
- Existing core owner-governed membership update and SQL concurrent-last-owner cases passed. Auth/core/adapter are pinned to 1.7.24; ORM operations are encapsulated in private storage to avoid peer-type conflicts.

Frontend author evidence:
- Seven focused `team-access` logic cases passed (six initial cases, then the added recovery-routing case); web typecheck and latest multi-entry production build passed.
- The actual owner-setup/invitation/account-switch/removal/revoke/logout/restart browser flow passed against built React, production access server and real SQLite, one worker/no retries. No mocked authentication success path.
- A new reopened near-expiry interrupted-join browser case initially exposed same-document fragment capture; the entrypoint was corrected and that failing case passed after rebuilding. The UI retains sign-in/account-switch affordances for pending recovery without reopening public metadata or signup.

Coordinator independent execution on the final runtime/UI patch:
- Existing local initialization/launch-session/persistent-reopen regression: 1 passed.
- Existing core owner-governed membership/roster regression: 1 passed.
- Real HTTP scope/closed-route test passed independently, then passed again after protected continuation was added.
- Selected lost-ACK/removed-member, expired-public/same-account recovery and elapsed-recovery cases: 3 passed independently after final backend corrections.
- Existing main application Conversation creation/roster browser case passed against the production Vite preview build, one worker/no retries, isolated 59610–59614 ports. This checks the integration risk from adding a second build entry.
- BOTH final team-access browser cases passed together independently: 2 passed in 4.3 seconds, one worker/no retries, separate output directory. Safe signed-in member screenshot visually inspected; no proof/link/password shown.

Independent read-only reviewer examined backend, persistence/receipts, HTTP, UI and CI hook; final PASS at application/schema/package snapshot `b0641ac29aa7ad16902610bd680159b53f6b3741ea12508fd87d9fe0a5ff3acc` (25 files). Reviewer made no edits and ran no checks; author and coordinator execution remain separately attributed. Closed findings: expired public preview, scoped pending continuation, and disabled-target continuation after lost completion acknowledgement. The actual browser discovered/fixed fragment navigation separately. Required full CI remains for the combined ready PR; focused passes are not a full-suite or release pass.

## Integration and remaining acceptance

The isolated team spec is wired once into existing browser shard 1 after a production web build, with one worker and separate `team-results.json`. Broad CI is not repeated locally. This remains an access-only factory/UI; installed hosted startup, conversation/attachment/control/stream routing, host/execution grants, deployment and genuine Runtime acceptance belong to subsequent planned slices.

Creation retries recover one frozen available grant; lists do not reveal its raw URL. An invitation already admitted to a specific account cannot be recalled by Revoke; callers get a conflict and may remove the resulting membership. Public preview always expires at its original deadline; only the verified pending claimant may resume within its persisted window of 10 minutes/current session. Completed or removed membership is never regranted by receipt replay. Reinstating existing disabled membership requires a separate explicit administration action; neither old nor new invitation links perform that action. Owner removal/transfer and operator password-recovery CLI are not exposed by this slice.

No Notes source, original login/foundation worktree, production database or installed service was changed by this work. No deployment/release is claimed.

Application implementation revision: `1290af65a191ee256b9f95503ed89999bce911e9`; following tracking edits are documentation only. MC-06 saved board status was freshly read back as In Review. Required full CI, merge and installed hosted acceptance remain pending.

## Historical migration fixture correction — 2 December 2026

Pre-CI persistence review reproduced two existing historical-fixture failures: both rewound the journal while leaving0032 team authentication tables, causing migration replay to report `team_auth_accounts already exists`. Corrected only the two fixture setup blocks to remove all seven0032 tables in dependency-safe order before the historical rewind. Production migrations and assertions are unchanged.

Writer verification: affected relay-storage TypeScript compilation and all 11 tests across `account-library`, `agent-account-skills`, `account-principals` and `team-auth` passed. Coordinator independently inspected the exact10-line fixture diff and migration table/foreign-key inventory; whitespace check passed. A broader local suite is not warranted for this fixture-only delta; current-target ready-PR CI remains required after dependency refresh.

## Accepted foundation refresh — 2 December 2026

MC-05 merged into `codex/crew-hosted-pilot` at `2920450143201ed2648f99e23a4b0375a5d276d7` after all seven required CI jobs passed in [run46898035853](https://github.com/minuscule-labs/channels/actions/runs/46898035853). Merged that accepted integration head into this task without conflicts/history rewriting. The refresh changed documentation only: the package, lockfile and CI diff from fixture-fix head `0a38fb5` is empty.

Affected Control/dependency compilation and all11 real-session/setup/invitation/HTTP cases passed on the refreshed tree. The separate11-case storage fixture/migration pass and previous unchanged web/browser acceptance remain applicable; broad current-target CI is triggered on the retargeted ready PR. No deployment, release or installed-service change.

## Current-target CI fixture correction — 2 December 2026

Required [run46900188297](https://github.com/minuscule-labs/channels/actions/runs/46900188297) reported one Linux backend failure: the historical public folder-upgrade test expected a complete table snapshot without the newly introduced empty `team_join_receipts`. The upgrade and preserved old data matched. Added only that expected empty table; preserved all row, foreign-key, usability and reopen assertions. Production code/migrations unchanged.

Writer passed affected public-storage compilation, the previously failing migration title and all3 existing receipt persistence tests. Coordinator reviewed the exact one-line test delta and whitespace. New-head required CI must pass before integration; the superseded failing run is not a pass.
