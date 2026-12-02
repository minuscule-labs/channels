# MC-07: hosted resource policy, then closed ingress

Owner authorized continuing the Crew buildout on 2 December 2026. MC-05 is accepted at integration `2920450`; MC-06 PR #150 is running current-target CI. This first reviewable policy slice depends only on accepted MC-05. Full HTTP/SSE composition remains dependent on MC-06; no third stacked PR or unaccepted public routes.

- [x] Inspect approved MC-07/R2 scope, actual local/internal/public-access boundaries and Notes authentication/current-resource authorization examples.
- [x] Create isolated `codex/crew-hosted-ingress` from accepted integration `2920450` in `/private/tmp/channels-crew-hosted-ingress`; preserve original sessions/worktrees.
- [x] Add provider-neutral server-only request authorization in `packages/control/src/hosted-authorization.ts`: copy request credentials, require expected account/service fences, pin verified account/human/authority/session, check current workspace membership for reads/participation and actual conversation-to-workspace relation. Reuse AccountPrincipalResolver; sanitize infrastructure errors. Do not expose or log credentials.
- [x] Return request/resource guards that re-resolve current authorization and pinned resource relation after awaited work or at real admission boundaries. Reads are workspace-member visible; writes require the acting active human participant. Deleted/pending-deletion resources deny; unsupported actions do not confer execution/configuration privilege. Do not claim a guard alone enforces commit or transport cancellation.
- [x] Add focused `packages/control/test/hosted-authorization.test.ts` with real account SQLite persistence and injected verified sessions/resource fixtures. Cover account/service mismatch, copied credential mutation, cross-workspace resources, participant writes, session/account/member/identity revocation, reassigned resource workspace, authority loss during metadata I/O and safe infrastructure failures. Test actual policy invariants, not every implementation branch.
- [x] Compile affected Control/dependencies and run the explicit policy/resolver files. Independently review source and record exact results/limits in `docs/plans/crew-hosted-ingress/summary.md`; no broad local suite or browser test for this server-only policy.
- [ ] Reconcile accepted MC-06 integration before a reviewable task PR; open a scoped draft to integration after checks. Update existing MC-07, parent/log/registry with exact scope; do not mark full ingress Done.
- [ ] Subsequent MC-07 slice: explicitly compose actual team sessions with public HTTP routes, body/write admission guards, filtered search/attachments and revocable bounded streams. Apply focused real-session/HTTP tests before claiming complete ingress. Settings/native controls stay default-denied until separately authorized; no generic proxy of internal/local HTTP routes.

## File inventory

Only new `packages/control/src/hosted-authorization.ts`, `packages/control/test/hosted-authorization.test.ts` and `docs/plans/crew-hosted-ingress/{plan,exposure,summary}.md` in this policy slice. No existing core/storage/public routes, migrations, package versions, UI, Runtime or Notes source edits. If actual wiring needs more files, update the subsequent plan first.

## Notes references and boundaries

Read-only sibling Notes `src/api/middleware/authentication.ts` separates verified session/API-key/OAuth actors; `src/api/lib/collaboration-access.ts` derives current effective permissions from resource grants. Apply those principles to existing Crew workspace/participant semantics. This slice neither adds a privileged coordinator client nor expands browser authority to internal service/API-key/native actors.

Captured request credentials identify one logical account/session; later guard calls must not switch to a newly returned subject. A resource guard pins its original conversation/workspace binding and fails if it changes. Current membership alone permits reading workspace-visible conversations; participation requires an active human roster entry as well. Guard users must call at actual queued write admission and before output; this file alone does not enforce service storage commits or close streams. Public HTTP wiring and complete revocation acceptance remain pending.
