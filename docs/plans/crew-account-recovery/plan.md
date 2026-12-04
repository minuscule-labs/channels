# Crew continuation: current-main sync, then account/admin recovery

Approved by the owner on 4 December2026: sync the hosted feature with latest main, continue user/admin and account/access recovery flows discussed in the linked Campfire thread, and leave database backup/restore for the following stage. The existing shared integration history must be preserved. No release, main landing, deployment, bought resources or installed-service changes are included.

## A. Main synchronization

- [ ] Fetch/verify main and integration heads, inspect applicable AGENTS and released migration/Runtime/package changes; keep original dirty checkouts/native sessions untouched. Start isolated `codex/crew-main-sync-v57` from integration `c2155c5` at `/private/tmp/channels-crew-main-sync-v57`.
- [ ] Merge current main (observed `246df479612023aacce3fe2c148cd222af1348e6`, v0.0.57) into the task branch, preserving history and all accepted hosted behavior. Resolve actual conflicts in Control Host/contracts/configuration/session/hosted modules, Core clients/service, web entry/components, release metadata/workflow/package/lock as necessary; released migrations remain immutable and main's released Runtime pin is the baseline.
- [ ] Writer records exact changed/conflicting files and checks before edits. Compile affected Control/dependencies and web; targeted hosted factory/facade/availability/native integration and one hosted plus representative local browser where shared wiring changed. No full local suites or routine release smoke.
- [ ] Coordinator independent review and minimum affected checks, scoped PR to pilot, all required exact-head/current-base CI before integration merge. Keep milestone #152 draft; update Notes/delivery evidence with accepted sync. Do not claim old genuine proofs cover changed Runtime pin/platform behavior without appropriate new proof.

## B. Account and operator recovery (first feature slice)

- [ ] Inspect BetterAuth/private schema/API, current session transaction pinning, Team handlers/UI, hosted CLI/data lock and Notes flow references. Write concrete source/test inventory in this plan before changes. Reuse actual account identity and existing auth engine, no parallel auth store/framework.
- [ ] Add self account settings for display name and password change with current-password verification/fresh session, plus sign out other sessions. Preserve account ID, workspace membership/history and disabled state. Expose only explicit current-account routes with account/service/Origin guards and conservative uncertain outcomes.
- [ ] Implement one reset-completion operation with short-lived single-use hashed proof, atomic password replacement/token consumption/session invalidation, normal sign-in afterwards. GET/preview never consumes proof; no token in logs/query/persistent browser storage. Issuing/requesting a reset alone does not invalidate access; suspected-compromise revocation stays explicit.
- [ ] Provide an offline installation-operator CLI to identify the exact account and issue a reset link under the existing private data-dir lock/OS-owner guard. Recover the sole owner without restoring a database. Preserve roles/membership and do not re-enable disabled accounts. Workspace admins do not gain global account recovery authority. Reuse durable transactions and existing source identity; avoid a durable job system.
- [ ] Add user-facing reset and no-email help/contact flows using existing Team/account UI patterns. First slice works without SMTP. Explain operator versus workspace-admin authority in concise UI/operator documentation.
- [ ] Focused auth/store/HTTP cases and one real-cookie operator-reset browser path: existing identity/membership retained, reset single-use/expired denial, old sessions invalidated, disabled account not resurrected, caller/account substitution denied. Typecheck/build affected code; one worker. Coordinator review, required scoped CI and Notes acceptance before merge.

## C. Workspace administration

- [ ] Extend existing Team membership UI/API for allowed role changes and explicit owner transfer. Revalidate real original session/admin authority at commit; retain an owner and active target human membership. No cross-workspace/global account takeover or password setting by ordinary workspace admins.
- [ ] Add only needed focused role/owner-boundary tests and representative existing Team browser interaction; reuse existing invite/remove coverage. Scoped review/CI, no UI matrix or needless approval ceremony.

## D. Optional email self-service recovery

- [ ] After core reset flows work, add operator SMTP configuration/private transport and verified optional recovery address using the same completion mechanism. Existing username/password + copied invitation links always work without SMTP. Changing recovery address requires reauthentication/new-address verification; previously unverified signup input is never recovery authority.
- [ ] Expose minimal configured/unconfigured state and honest help behavior. Rate-limit neutral reset requests, use approved public origin, keep mail credentials/proofs out of agents/logs and test with a local stand-in transport. No real emails sent by this task to other people, no purchased mail provider or unsolicited activity emails.
- [ ] Focused transport/config/address-verification/request/reset tests and one relevant UI interaction, then review/required CI. Keep optional email separate if it exceeds a reviewable slice; maximum two dependent open scoped PRs and no new stack layer before draining.

## Deferred

MC-10 data/database/attachment backup, restore and interrupted-work disaster recovery follows these access flows. Host remains undecided. Nightly7-daily/4-weekly encrypted off-server policy is only proposed, not an activated schedule. No personal/remote agent connectors, workspace switcher, Slack or external Foreman client are added.

## Main-sync preflight — 4 December 2026

Verified task `codex/crew-main-sync-v57` at `c2155c5ad29b562d7d47f58ae1906accadd7a6b8`; remote main is exactly `246df479612023aacce3fe2c148cd222af1348e6` and remote pilot still `c2155c5`. Common ancestor is released0.0.52 `40bc47216715e90208d4fa65c3d1c0adc541c63a`. Main contributes130 changed paths, notably shared browser/terminal lifecycle, thread work tabs, compact headers and unified search. Main has no migration/schema delta relative to the ancestor. Preserve its0.0.57 release metadata and Runtime `c94c0e94f60d52e433560218cd7b662e0482bec2`.

- [x] Inspected root AGENTS (only applicable AGENTS found), current source/package/lock/CI and released migration/pin inventory. Original dirty checkouts and native sessions remain untouched.
- [ ] Run the actual merge with no commit; record conflict paths before resolving. Anticipated overlapping areas are Control client/package metadata, Core client/service search contracts, main Conversation/AppShell/composer/roster/search/work-pane UI, namespaced browser storage integration, release bundle and CI. No account/recovery feature code belongs in this sync.
- [ ] Resolve conflicts by preserving both current-main local functionality and accepted hosted fixed-account/closed API/capability gates. Inspect new thread pins/work tabs for account-scoped storage and a usable hosted thread path; preserve managed browser/terminal controls only where their existing transport is supported. Keep all released SQL unchanged.
- [ ] Use a separate clean current-pin Runtime checkout/archive (never the dirty original Runtime); install locked dependencies in this isolated task worktree. Compile affected Control/dependencies and web. Focused checks cover hosted persistence/facade/availability, affected Core search/shared contracts, and browser wiring where merge conflicts expose a real shared risk. One hosted rich flow plus a representative local thread/search/browser case with one worker; broaden only for concrete failures/integration differences. Required CI provides broad verification later; no full local suites, release check or routine packaging smoke.

Actual conflict inventory/resolution and precise final checks will be appended below before any resolution edit.

## Actual merge resolution inventory — 4 December 2026

Git merge conflict phase is complete and uncommitted. Root performed the Git-metadata escalation; writer resolves source. Exactly seven unmerged paths were reported before resolution edits:

1. `packages/core/src/storage.ts`: retain hosted TeamJoin imports and main's shared search comparator/boundary imports.
2. `packages/web/src/components/conversation-page.tsx`: use main compact header/thread-tab/work-pane contracts while retaining the accepted hosted account/participant guards.
3. `packages/web/src/components/conversation-work-pane.tsx`: combine main thread/browser types with hosted scoped session storage. Hosted mode supports thread tabs/pins only, skips all terminal/browser queries and hides unsupported native/preview creation; standalone local mode keeps main's managed surfaces.
4. `packages/web/src/components/navigation-sidebar.tsx`: retain main unified sidebar search control and remove the obsolete moved WorkspaceCreateDialog conflict branch; existing hosted admin/native gates remain.
5. `packages/web/src/components/search-page.tsx`: retain main unified search sorting/title UI with hosted namespaced session-view storage; remove imports superseded by main refactoring.
6. `packages/web/test-browser/conversation-discovery.spec.ts`: preserve main's event-driven held failed Retry request/busy-state barrier and hosted branch's actionability-aware clicks, all original unread/no-read assertions unchanged.
7. `scripts/build-release-package.mjs`: union BetterAuth externals with main playwright-core/ws externals, keeping both hosted bin and main runtime-browser package dependencies.

Necessary non-conflict integration checks/edits are limited to: explicit hosted search `sort` query allowlist/forwarding (`hosted-routes.ts` plus focused HTTP contract case); new main thread-pin storage events matching the hosted physical namespace (`thread-tab-pins.ts` and one unit case); existing hosted browser spec adapted to main compact headers plus thread-only tab behavior and absence of unsupported native controls. No account recovery feature code or schema change is included.

Verification for these concrete risks: locked install; Control/dependency compile; hosted factory/facade/availability cases, focused search route + storage grouping/sort cases; affected web logic/thread-pin/search tests and web build; the existing hosted flow with one new thread-tab interaction, the local thread-tab case and unread Retry case. One worker per fixture. Preserve main's0.0.57 version and Runtimec94 pin; use `/private/tmp/crew-runtime-pin-c94c0e9` for relevant composed checks. No full suites or packaging smoke.

## Main-sync resolution and verification result

Both main updates are incorporated without rewriting shared history: initial v0.0.57 merge `a8512a6`, then current main `20b8661` (five typography files, no further conflicts) as `18b1a62`. Released SQL is unchanged. Locked install, Control/dependency compile, 12 selected backend cases, 25 affected web logic cases, production web build, two local browser cases and the single hosted production browser flow passed. The coordinator also passed three controlled native-child/progress cases; no external model was called. The hosted test's direct thread-setup POST now includes its required approved Origin; no product guard was loosened. Exact results and startup/fixture corrections are recorded in [main-sync-summary.md](./main-sync-summary.md). Required current-head CI remains the broad integration gate before pilot acceptance.
