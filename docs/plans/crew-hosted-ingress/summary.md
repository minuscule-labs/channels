# MC-07: closed hosted collaboration API and event ingress

Current status: Done on `codex/crew-hosted-pilot`. [PR #154](https://github.com/minuscule-labs/channels/pull/154) accepted at `9fdffd3` after all seven required [CI checks](https://github.com/minuscule-labs/channels/actions/runs/46950226359) passed for head `3674bfb` against `0e48546`. Focused verification covered 34 backend cases, independent security/local compatibility checks and both real hosted account browser flows. MC-08 shared execution grants and MC-09 runnable hosted composition are next; the main milestone #152 remains draft.

The sections below preserve earlier policy/HTTP implementation checkpoints and their exact evidence. Their pending-state language records those earlier checkpoints.

## Earlier policy slice — PR #153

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

## Closed HTTP/SSE implementation — 2 December 2026

Status: implemented and independently reviewed in isolated `codex/crew-hosted-http` from accepted integration `0e48546`. Required current-target CI and integration acceptance remain pending. The implementation creates an explicit loopback hosted factory with real password sessions, same-origin access UI/API and allowlisted `/api/crew/` collaboration routes; [the exact exposure inventory](exposure.md) records methods, fields, authorization and closed controls.

The boundary derives acting humans, validates actual workspace/conversation relationships, checks pinned current authority after I/O/before private output, and calls repeatable guards at queued operation entry and final storage admission. It covers conversations/messages/threads/read cursors, scoped search, staged image privacy and content, and bounded revocable SSE with reload readiness. Existing protected invitation/member endpoints also revalidate current role/session/grant at their actual boundaries. The default local caller path remains compatible.

### Verification attribution

Writer: frozen installation with unchanged lockfile; affected `pnpm exec tsc -b packages/control --pretty false`; six explicit backend files passed all **34 tests**: hosted-server9, hosted-events5, team-membership10 (including four new in-flight regressions), existing access-server1 and existing policy/composition9. Focused failures were corrected before this pass; no broad local suite or packaging routine was run.

Coordinator: independently inspected the complete new HTTP/SSE/factory/helper and changed policy/team/core mutation code and test composition. Independently passed four selected real-session/admission/stream/invitation mutation cases plus the existing standalone local initialization/persistent-reopen test. Web production build/typecheck and both existing team-access Chromium flows passed once with **one worker**, disposable ports/data, and the actual hosted factory; no new frontend flow or browser matrix. Whitespace and exact file inventory checks passed.

### Findings resolved before review

- Search now retains the optional conversation guard and verifies current hit/parent scope after query I/O.
- Private output, invitation metadata, issuer role, acceptance/recovery and member removal recheck after awaited work or before mutation. Intentional sign-out remains valid after its own revocation.
- Provisional queue-entry checks avoid stale core membership error taxonomy; the final guard remains the write-admission decision. Post-admission output denial reports conservative unknown outcome and preserves private data.
- A deterministic existing concurrent acceptance/replay failure exposed competing provider work inside a private transaction. Transaction-local durable revalidation selects only the initially provider-verified private session id/userId/expiry and reuses AccountPrincipalResolver. This never authenticates a caller-supplied session ID or renews another provider context inside the transaction; outside transactions the genuine verifier remains active. The formerly failing concurrency case and affected flows passed.
- Stream bytes remain counted during async checks; idle revocation runs under transport backpressure; early close releases late subscription, and explicit limits/deadlines clean up stalled work.

No unresolved actionable finding remains within this backend factory/closed-ingress scope.

### Limits

The factory is not wired into the installed launcher or main Conversation UI. MC-08 must enforce shared execution grants, including message-triggered Runtime delivery, before MC-09 composes a runnable hosted service; native/configuration/internal endpoints remain default-closed here. Auth and collaboration stores are independent; checks are fresh admission decisions, not distributed transactions or rollback guarantees. Already admitted work can complete after revocation and uncertain responses require stable-ID/key reconciliation. Streams require authoritative reload on reconnect; replay is explicitly unsupported. Controlled SQLite/HTTP/browser fixtures are not a genuine hosted Runtime turn, operator backup/restore, main release or installed-artifact acceptance.

Reviewed source/test snapshot SHA-256 (sorted relative path + NUL + content + NUL across the 13 changed non-document files): `568232632f8fab6187a8a9e77093afdf535ceac060cb9789adb7d4dfc0f85fe8`. Later documentation-only updates do not alter this patch.

Scoped HTTP/SSE [PR #154](https://github.com/minuscule-labs/channels/pull/154) targets pilot integration. Implementation commit `1d201cae08a0f9d5c360e4583063f453612ddb03`; follow-up tracking/document edits do not alter the reviewed source snapshot. Required current-target CI remains pending.

Final test review corrected a catch block that could swallow its own shutdown assertion. The real SSE case now drains buffered frames to EOF/recognized transport termination under a cleared two-second deadline. Writer and coordinator each passed the corrected real-session case after affected compilation. Production source and browser fixture are unchanged, so earlier backend/browser/local evidence remains applicable; required new-head CI verifies the corrected test tree.

## Closed-ingress acceptance — 2 December 2026

All seven required current-target jobs passed in CI run46950226359, attempt2. Two unfinished browser jobs were selectively retried after slow Ubuntu mirror package downloads; completed same-head results were retained. PR #154 merged at `9fdffd37e5a883e4d5b2994ce4c6d0a6ba780290`. Final follow-up changes are documentation/tracking only. The source/test snapshot above matches the accepted application patch. Full hosted installation, Runtime turn and recovery acceptance remain MC-08 through MC-10.
