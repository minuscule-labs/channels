# MC-08 sharing API and consent controls

This followup makes accepted execution grants usable through the authenticated Team UI. Owners/admins explicitly share or revoke an operator-designated profile; members see approved availability. The same exact-profile policy gates actual Host/Relay work. Native lifecycle/configuration routes remain closed; MC-09 retains installed service and genuine Runtime acceptance.

Base: accepted execution core `7af4198f3d5b192469440745d642ebc1547f0418` (PR #157). Worktree fast-forwarded from reviewed core source without a source delta/history rewrite.

## Resulting behavior

`createSharedExecutionPolicy` captures optional authoritative public readers and actually uses them. Internal factory registration retains the exact captured resource/store objects; caller options mutation cannot substitute an advertised authority. `HostedSharedExecution` requires that resource to equal TeamAuth/HostedServer public storage, and the exact Drizzle binding/grant/private-auth database. HostedServer rechecks composition before mounting. Missing composition remains default-closed.

GET `/api/crew/workspaces/:id/shared-agents` returns safe catalog state, role and `canApprove`; members see only approved entries. POST `.../shared-agents/:configId/grant` performs bounded revision/fingerprint/state/consent CAS with strict Origin, query/body allowlists and derived actor. No root/model/harness/command/credential/actor/native-session input is accepted. The server carries HostedAuthorization's original session ID internally; it never enters browser DTOs. Initial verification and transaction-local durable session/account/service/owner revalidation prevent a substituted/revoked session or lost role from committing.

CAS admission reads current profile config in its private transaction. Existing workspace/agent row converters were extracted unchanged for reuse; no schema or migration change. Session renewal never nests through a separate Better Auth context under the grant transaction. Public membership and private authority remain explicit separate admission checkpoints, not a distributed transaction.

SharedAgentAccess reuses the existing Team flow. It requires native-full-OS-user consent, displays shared/revoked/changed state and distinguishes a fresh operator-designated profile from config needing operator correction. Account/workspace component keys, aborted reads and request generations suppress stale scope results. Unknown mutations retain one frozen intent; authoritative GET confirms it, permits same-intent retry or supersedes it after intervening state/profile changes. No optimistic grant or silent resurrection.

## Actual files

Control: package contract export; `src/{hosted-authorization,hosted-routes,hosted-server,shared-execution,shared-execution-contracts,hosted-shared-execution}.ts`; `test/{shared-execution,hosted-shared-execution}.test.ts`. Relay: `src/{index,shared-execution}.ts`. Private storage: `src/{storage,shared-execution,configuration-records}.ts`. Web: `src/components/{team-access-app,shared-agent-access}.tsx`, `src/lib/team-access.ts`, `test/shared-agent-access.test.ts`, existing Team browser fixture/spec. Operator/planning evidence under this folder and `crew-shared-execution`.

## Focused checks and review

Authority, persistence admission and actual UI wiring justify the affected backend/web/browser set. No local full workspace/unit/browser/release suite was run.

Writer: affected Control/dependency compilation; web typecheck and production web build passed. **37 distinct focused cases passed**: actual-session sharing API6, existing core policy7, grant persistence1, hosted authorization8, web scoped/reconciliation logic12, representative browser1. Final server-only original-session pin was followed by affected compile/API/auth checks and an actual-route negative regression: real provider/account/service verification remains intact while same-account session substitution returns401 and persists no grant. Browser uses one worker, actual TeamAuth cookies, SQLite, HostedServer and guarded Host fake Runtime. Private test-operator configure/start endpoints exist only in fixtures; no production Start endpoint/button was added.

Coordinator independently reviewed API composition/admission, safe DTOs, row converter extraction, revision/uncertain-state behavior, keyed scope handling, feature absence and native-route closure. Independently ran all5 original actual-session API cases plus the targeted stale-grant revocation case, and the extended consent/member/approved-work/drift/revoke/restore browser flow on isolated59562/59563 ports, all passed. Visually inspected consent/approved screenshots. Verified converter bodies byte-equivalent and no schema/migration/lockfile delta. Whitespace passed. Final21-path package snapshot (sorted relative path + NUL + content + NUL): `2902f5d8c0cbf54bc63a004be9ab4b6805c9619d788ea4224ed2198a7c16f9e5`.

Review findings resolved: immutable actual-resource capture; usable fresh-designation reapproval vs blocked config drift; request's original session carried into grant admission; durable `canRevoke` distinguishes stale active approvals from already-revoked grants and confirms uncertain stale revocations. Revoking a stale grant remains effective after restoring the exact old config. No remaining actionable findings. Required current-target CI remains before scoped merge; focused verification is not a full-suite/release pass.

## Notes references and boundaries

Read-only Notes revision `ae69598a3ccf5260ce1b58530d20839e7f14488a`, sharing components and invitation/access flows recorded in plan and core operator doc. Crew retains no-email accounts and manually shared team invitation links. Agent execution consent is workspace-scoped and separate from membership; there is no privileged coordinator client type.

Current harnesses retain full OS-user access; cwd is not a sandbox. Revocation fences future admission and cannot undo already admitted native effects. No Runtime source/pin, installed service, deployment, release, remote connector or production launcher change. Main milestone #152 remains draft. MC-08 can be recorded Done after required CI/integration acceptance of these controls; MC-09 starts service/genuine harness/recovery work.

Superseded source `ea9aa19` CI47028070266 was cancelled while all jobs were still in progress for the final durable-state refinement. Stale Revoke already existed in that source; the refinement replaces revision/state inference with durable availability and correct uncertain confirmation. Fresh complete required CI applies to the corrected head; no old result is claimed for it.

## CI search fixture correction

Corrected-source `fb8f704` CI47029048475 found an assertion in unchanged public `message-search.test.ts`: literal `cafe` search also matched a generated parent report URL whose random hexadecimal task ID contained that text. Production search correctly included it. Writer and coordinator independently reproduced this deterministically on memory and SQLite by forcing a valid task ID suffix `cafe`, then verified the new marker on both stores.

Changed only the decomposed fixture body marker to `unicodecafe\u0301`, its precomposed negative query to `unicodecafé`, and its positive query to `unicodecafe`, plus a nonhex-marker comment. Normalization/casefold/insert-path assertions remain intact. Public search implementation and schema are unchanged. Added actual file: `packages/storage-drizzle/test/message-search.test.ts`. Writer affected storage/dependency compilation and the two selected memory/SQLite cases passed; coordinator ran both proofs and the two selected cases independently, all passed. These two cases bring writer focused total to37. Required CI applies freshly after this fixture-only correction; the assertion was fixed rather than retried away.

## MC-08 acceptance — 2 December 2026

MC-08 is Done on Crew integration via #157/#159. Controls source `c063440e8b18044f6686fcba0c6edf57f58d5dbe` against `7af4198f3d5b192469440745d642ebc1547f0418` passed all seven required checks in CI47029945376 attempt1 and merged as `96cbefad3724c56242a8252d22a06dffaa76b275`. Core #157 had all seven required checks pass in CI47024976940 attempt2. Notes task/board status was read back Done. Earlier superseded runs and the proved public search fixture correction remain recorded.

Canonical checkout fast-forwarded cleanly. Next is MC-09 service/Conversation UI/genuine installed-harness acceptance, still Backlog and dependency-ready. MC-10 recovery and full pilot/main gates remain open; milestone #152 stays draft. No installed service, existing native session, release or deployment was changed. This acceptance entry is documentation only; application/schema/test snapshot remains `2902f5d8c0cbf54bc63a004be9ab4b6805c9619d788ea4224ed2198a7c16f9e5`.
