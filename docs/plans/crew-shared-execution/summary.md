# MC-08 execution safety core

The first MC-08 slice adds explicit workspace execution grants for exact operator-designated agent profiles, plus enforcement where native work actually begins. Membership alone does not authorize native execution. This is a core-library/Host change; closed HTTP controls and consent UI are the next MC-08 slice. MC-08 remains In Progress.

Base: accepted Crew integration `436cc80b92f6aa01068d75ebd877d0ee993c29d6` after PR #156 reconciled released v0.0.52. The task worktree fast-forwarded from its reviewed prerequisite without a source delta or history rewrite.

## Implementation

Private migration0034 adds workspace/config grant CAS revisions and immutable native-session provenance. Existing private/public migration SQL and journal prefixes are unchanged. Grants retain approver identity, state, fingerprint and explicit `full-os-user` acknowledgement. Stale revisions cannot overwrite/recreate revoked grants. Session IDs cannot be reassigned to another workspace/config/conversation.

`createSharedExecutionPolicy` clones operator profile snapshots and fingerprints complete configured inputs, resolved root/cwd and native-access policy. It compares live config/path, current active workspace/member/identity/participant authority, approved grant and exact session/binding generation. Duplicate, stale, disabled, cross-workspace and unrecorded profiles/sessions fail closed. Owner/admin approval requires explicit native-full-access consent. Browser-safe DTOs contain labels/adapter/opaque scope/revision/fingerprint; no root, prompt, credentials or native session IDs.

`LocalAgentHost` optionally selects the policy, validates same client/store composition, gates initial/replacement/recovery/child launches and managed reconnect/resume, records session provenance and rechecks after its persistence before binding. Shared-policy handoff summarization remains closed. Native delegation authority revalidates current shared binding; child launch/turn respects parent cancellation.

Relay uses a distinct awaited, bounded final admission before stable `startTurn` and legacy `send`, after asynchronous preparation. Denial is permanent rather than an automatic retry. Steering is also checked; reviewed steering without an actor is closed under policy. The wake callback carries the queued trigger's actor through to pre-resume admission. Startup/background restore does not inherit an original approver's membership requirement. The optional-policy absence retains standalone local operation.

## Actual application/test inventory

- Control: `src/{agent-host,shared-execution,shared-execution-contracts}.ts`, `test/{shared-execution,native-thread-tasks}.test.ts`.
- Relay: `src/{binding-store,relay,index,shared-execution}.ts`, `test/shared-execution.test.ts`.
- Private Drizzle: `src/{schema,storage,index,shared-execution}.ts`, `drizzle/0034_shared_execution_grants.sql` and journal; `test/{shared-execution,account-library,agent-account-skills}.test.ts`.
- Planning/operator evidence here and acceptance tracking for the prerequisite under `docs/plans/crew-pilot-main-sync`.

## Focused verification and review

Security, native lifecycle and persistence are the concrete shared-contract risks; no UI behavior changed. No local whole-workspace or browser suite was run.

Writer: frozen install and `pnpm exec tsc -b packages/control --pretty false` passed. **23 distinct focused cases passed** across selected development/fix runs:

- Control `shared-execution`:7, including approved Host launch/dispatch/restore, consent/privilege, async revocation/config drift, archive/provenance and removed-sender wake denial.
- Relay `shared-execution`:4, stable/legacy denial plus cancellation during authorization and bounded authorization timeout.
- Private `shared-execution`:1 released-baseline upgrade/reopen/CAS race/revocation/provenance case; affected historical `account-library`/`agent-account-skills`:6.
- Native task patterns `shared execution native child`, `native main turn delegates`, `restored legacy parent sessions`:4.
- Existing local `opt-in idle sleep survives restart`:1 after wake fix.

Coordinator independently inspected actual native effect callsites, policy/DTO/storage contracts and fixtures, verified all existing migrations/journal prefixes unchanged, and ran **9 focused cases**: approved Host/restore and blocked private-I/O membership change2; all four new Relay admission cases; revoked native-child1; existing local initialization1; final removed-message-sender wake1. Whitespace and unchanged lockfile checks passed.

Review findings fixed before commit: workspace archival and post-private-I/O public authority; immutable session provenance/current disabled/mismatched binding; bounded policy waits and post-policy cancellation; final wake now uses its triggering actor. No remaining actionable core findings. Reviewed final application/test/schema snapshot SHA-256 (relative path + NUL + contents + NUL, sorted19 package paths): `792d6e3b658ee3a80eef4611aae777c006818c07f32c0873985c727024418aa6`.

## Boundaries and pending acceptance

HTTP/session composition, configured lifecycle controls, consent UI and representative real-session browser sharing/start acceptance remain the next MC-08 slice. No hosted native route or unrestricted local proxy is opened. MC-09 still covers installed launcher/service composition and genuine runtime/operator/recovery acceptance. No Runtime source/pin, installed service, release or deployment changes.

Current native harnesses retain broad OS-user permissions. Cwd is not a sandbox; use a dedicated OS account and trusted small team. Revocation fences future admissions and cannot undo effects already admitted to a native process. Private authored, public membership and shared-execution checkpoints are explicit separate admissions across independent stores, not a distributed transaction. Required broad integration CI remains for the exact reviewed scoped PR before merge; focused passes are not a full-suite/release pass.

## Core acceptance

PR #157 source `cb522eda5f53d031fc2411318c0c5bf0907c1835` against `436cc80b92f6aa01068d75ebd877d0ee993c29d6` passed all seven required CI jobs in run47024976940 attempt2 and merged as `7af4198f3d5b192469440745d642ebc1547f0418`. Attempt1's unchanged preview test process died with SIGBUS; two isolated local preview cases passed, then the selective macOS retry passed while retaining Linux/package/browser successes. Native crash cause remains unestablished; no assertion failure was waived or unrelated source patched. Canonical pilot checkout fast-forwarded cleanly. Closed API/consent controls continue separately; MC-08 remains In Progress.

## MC-08 acceptance — 2 December 2026

MC-08 is Done on Crew integration via #157/#159. Controls source `c063440e8b18044f6686fcba0c6edf57f58d5dbe` against `7af4198f3d5b192469440745d642ebc1547f0418` passed all seven required checks in CI47029945376 attempt1 and merged as `96cbefad3724c56242a8252d22a06dffaa76b275`. Core #157 had all seven required checks pass in CI47024976940 attempt2. Notes task/board status was read back Done. Earlier superseded runs and the proved public search fixture correction remain recorded.

Canonical checkout fast-forwarded cleanly. Next is MC-09 service/Conversation UI/genuine installed-harness acceptance, still Backlog and dependency-ready. MC-10 recovery and full pilot/main gates remain open; milestone #152 stays draft. No installed service, existing native session, release or deployment was changed. This acceptance entry is documentation only; application/schema/test snapshot remains `2902f5d8c0cbf54bc63a004be9ab4b6805c9619d788ea4224ed2198a7c16f9e5`.
