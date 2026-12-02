# MC-07 first slice: request and resource authorization policy

Status: server-only policy implemented and reviewed on accepted MC-05 integration `2920450`. Complete public ingress and required CI acceptance remain pending. This adds no enabled public route, installed service change or execution grant.

## Behavior

`HostedAuthorization.authenticate(headers)` snapshots request credentials and requires expected account/service headers matching a verified account principal. Frozen request/resource objects pin account, human, service and session. Workspace and conversation guards support only `read` and `participate`; each `check()` re-resolves current sessions/accounts/human/workspace membership. Conversation guards derive the actual workspace from trusted metadata, pin that binding, reject missing/malformed/pending-deletion state and require active human roster membership for participation. Read visibility follows existing active workspace membership, rather than implicitly enrolling a reader.

Metadata is checked around asynchronous authorization and revalidated after lookup. Live returned roster mutations during the final awaited account check deny. Resource/storage/provider errors are sanitized. Expected-scope headers are a stale-account fence, never authentication. Unsupported execution/configuration actions fail closed. Notes' verified-session versus current-resource separation was the read-only reference; no special coordinating-client privilege was introduced.

## Verification and review

Writer: frozen locked dependency installation (no lock change); `pnpm exec tsc -b packages/control --pretty false`; explicit `hosted-authorization.test.js` (8 new policy cases) plus `account-principal.test.js` (5 existing resolver cases), all 13 passed. No broad local suite/browser/release checks.

Coordinator: inspected both complete new source/test files and the exposure inventory. Independently ran three policy cases covering cross-workspace/resource binding, session/account/member revocation during blocked metadata I/O and session loss during membership lookup; all 3 passed. Whitespace check passed. No unresolved source finding within this primitive-only boundary.

## Limits and next slice

These guards are explicit admission/output primitives. They are not a storage transaction, lock or transport cancellation mechanism. Independent reads cannot prevent a later change after the final freshness check. No HTTP handler, message/attachment commit, search response or event stream uses this file yet. The next slice must invoke guards after body/content I/O and at actual queued write admission/output boundaries, apply real team sessions and close/clear streams on authority loss; actual-session HTTP/SSE tests are required before claiming complete hosted ingress.

The task starts from accepted foundation rather than stacking on unaccepted MC-06. Refresh against accepted team-access integration before the combined task PR. Main landing, first genuine hosted agent turn, deployment and release remain separate pilot acceptance gates.
