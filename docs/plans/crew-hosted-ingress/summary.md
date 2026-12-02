# MC-07 first slice: request and resource authorization policy

Status: server-only policy implemented and reviewed, then refreshed onto accepted MC-06 integration `78d2e3f`. This policy slice passed required CI and is accepted into integration at `aa110ff`; complete public ingress remains pending. This adds no enabled public route, installed service change or execution grant.

## Behavior

`HostedAuthorization.authenticate(headers)` snapshots request credentials and requires expected account/service headers matching a verified account principal. Frozen request/resource objects pin account, human, service and session. Workspace and conversation guards support only `read` and `participate`; each `check()` re-resolves current sessions/accounts/human/workspace membership. Conversation guards derive the actual workspace from trusted metadata, pin that binding, reject missing/malformed/pending-deletion state and require active human roster membership for participation. Read visibility follows existing active workspace membership, rather than implicitly enrolling a reader.

Metadata is checked around asynchronous authorization and revalidated after lookup. Live returned roster mutations during the final awaited account check deny. Resource/storage/provider errors are sanitized. Expected-scope headers are a stale-account fence, never authentication. Unsupported execution/configuration actions fail closed. Notes' verified-session versus current-resource separation was the read-only reference; no special coordinating-client privilege was introduced.

## Verification and review

Writer: frozen locked dependency installation (no lock change); `pnpm exec tsc -b packages/control --pretty false`; explicit `hosted-authorization.test.js` (8 new policy cases) plus `account-principal.test.js` (5 existing resolver cases), all 13 passed. No broad local suite/browser/release checks.

Coordinator: inspected both complete new source/test files and the exposure inventory. Independently ran three policy cases covering cross-workspace/resource binding, session/account/member revocation during blocked metadata I/O and session loss during membership lookup; all 3 passed. Whitespace check passed. No unresolved source finding within this primitive-only boundary.

## Limits and next slice

These guards are explicit admission/output primitives. They are not a storage transaction, lock or transport cancellation mechanism. Independent reads cannot prevent a later change after the final freshness check. No HTTP handler, message/attachment commit, search response or event stream uses this file yet. The next slice must invoke guards after body/content I/O and at actual queued write admission/output boundaries, apply real team sessions and close/clear streams on authority loss; actual-session HTTP/SSE tests are required before claiming complete hosted ingress.

The task starts from accepted foundation rather than stacking on unaccepted MC-06. Accepted team-access integration is merged into this task. The scoped policy PR targets integration directly; future HTTP wiring remains a separate reviewable slice. Main landing, first genuine hosted agent turn, deployment and release remain separate pilot acceptance gates.

## Accepted real-session composition — 2 December 2026

Merged accepted MC-06 integration `78d2e3fe742bc38988a80b56c39e8b2a312fba13` without conflict. Both prerequisite PRs passed all required current-target CI before integration. No published history was rewritten.

Added one actual provider/resource composition case, `hosted-authorization-team.test.ts`, using the accepted real Better Auth password sessions and private/public SQLite fixture. Two distinct accounts explicitly join a workspace, obtain valid participant guards, retain workspace-visible read versus participant-write boundaries, lose access on real membership removal, and lose owner session authority on actual sign-out. This tests the shared adapter contract absent from injected verifier tests; it is not a repeated HTTP/browser matrix.

Writer passed frozen installation with unchanged lockfile, affected Control/dependency compilation and all9 composition/policy cases on the accepted combined tree (8 existing policy cases plus1 real-session case). Coordinator inspected the complete new composition test and confirmed it calls the real accepted APIs and checks actual revocation outcomes. Existing five resolver cases and the coordinator's three independently selected policy checks remain applicable; no production change followed their pass. Required broad CI remains for the ready policy PR; no public-ingress, installed-service or release acceptance is claimed.

Scoped policy [PR #153](https://github.com/minuscule-labs/channels/pull/153) targets the accepted pilot integration branch. Canonical tracking updates were merged before ready-PR CI; they change documentation only. MC-07 stays In Progress pending actual public ingress wiring.

## Policy acceptance on integration — 2 December 2026

All seven required current-target jobs passed for head `8a1e10e` against integration `7e50b0b` in [CI run 46904286322](https://github.com/minuscule-labs/channels/actions/runs/46904286322). PR #153 merged at `aa110ff3e5289f6b127b580101a2c989b5b288f3`. This accepts the guard-only slice; MC-07 remains In Progress pending [actual closed HTTP/SSE ingress](http-plan.md). Documentation-only acceptance/tracking updates do not change the CI-accepted application patch. No main release, hosted deployment or installed-service change.
