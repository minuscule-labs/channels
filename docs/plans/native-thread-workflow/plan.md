# Native focused task workflow

Status: implementation and focused verification in progress. Manual reports and
Runtime invocation support have merged. The installed service remains unchanged.

## Checklist

- [x] Record the user's native test/report/continue requirement.
- [x] Reuse ordinary thread context alongside the focused task brief.
- [x] Preserve the agreed initiation/quota/Close rules and separate execution authority.
- [x] Inspect existing context launch, thread startup and manual-return behavior.
- [x] Finalize request/result schemas and a trusted Runtime invocation contract.
- [x] Implement durable child/seed/delegation/result/return persistence and recovery.
- [x] Wire native child execution and main-session continuation through control/Runtime.
- [x] Add focused-task UI, parent result visibility and policy controls.
- [x] Verify genuine native execution, context boundaries and recovery; capture UI evidence.
- [ ] Required integration CI, reviewable PRs, source/release status.

## Scope

Implement the [native workflow](../../native-thread-workflow.md): a bounded test
task with normal saved public context, independent child session, concise linked
result and continuation in the original parent session. Retain ordinary threads
and the merged human-owned-key API/MCP behavior. Hosted infrastructure is separate.

The native tool must not rely on a human administrator API key installed in the
agent. Creation-only permission is insufficient for child execution; finalize
explicit delegation authority covering create/run/report/return, with fail-closed
defaults. Existing stopped or uncertain workers retain their explicit controls.

## Source boundaries

Channels baseline: `a1498354640eeecf2a4435805353469f876e1e65`. Its pinned Runtime is
`8239db90896b5ffdff1150bf781d4fb62e90fade`. Primary Channels and Runtime checkouts
contain other work; use isolated worktrees and pinned-source-based changes. Do
not absorb or reset unrelated changes.

Existing `ConversationThreadOrigin` is rooted in a parent message and stores a
public snapshot. `agent-host.ts` supplies that snapshot to ordinary thread
sessions. The relay already scopes sessions/cursors by Conversation and participant.
Neither an observer tool event nor the existing external MCP write supplies trusted
native turn authority. Current result return is manual summary/copy; it is not
native delegation completion.

## Proposed files and smallest useful checks

The contract slice should settle names before executable edits. The following map
identifies the expected boundaries rather than promising every file must change.

| Boundary | Expected files | Focused verification |
| --- | --- | --- |
| Collaboration contract | New `packages/core/src/thread-tasks.ts`; core `types.ts`, `storage.ts`, `conversation-service.ts`, `client.ts`, `http-server.ts`, `index.ts`; focused core task tests | Strict bounded briefs/results, exact explicit handoff, separate thread variant, safe public projection and current resource checks. |
| Durable state | Storage Drizzle `schema.ts`, `storage.ts`, additive migration/journal; focused task persistence tests | Atomic quota/child/seed/retry record, same-key conflict, exact snapshot after reopen, stable result/return identity, rollback and same-controller retry consistency. |
| Native invocation | Pinned-source Runtime core contract, Pi adapter/owned-worker transport and focused adapter tests in a separate worktree | Authenticated owner/session/turn/call correlation, no model-selected authority, no database/admin credential, cancellation/restart/stale-call behavior. |
| Execution and continuation | Channels control `agent-host.ts`, configuration/contracts and a new native thread-task coordinator; relay turn/cursor/delivery paths and binding persistence; focused integration tests | Only authorized new child execution; explicit stopped-worker behavior; independent child context/session; original parent session retained; exact return and no unsafe resume after stop/archive/replacement. |
| Policy and UI | Existing settings, conversation page/timeline and participant/task presentation; focused web logic and representative browser specs | Native focused-task entry, explicit context/task brief, child progress, linked result, human idle-only Close and quota; one complete UI flow plus Testkit screenshots. |
| Future external access | Existing Agent API/MCP adapters and credential schema only in the later transport slice | Explicit new delegation capability; preserved human attribution and existing key ceilings; shared resource/retry semantics. |
| Documentation | Native workflow/plan, conversation threads, execution/product boundary and verification record | Clear proposed-versus-available status, current native permission semantics, tested source/Runtime pins and installed-release boundary. |

## Acceptance cases

1. Ask an already-running Channels agent to test a feature in a focused child.
   Verify the real native invocation path, without a caller-supplied owner API key.
2. Verify the child receives the normal saved public parent snapshot and brief,
   while sibling and private Runtime history remain excluded.
3. Verify permitted child execution, independent session/cursors and tested
   revision/artifacts. Conversation context isolation alone must not claim an
   isolated worktree or frozen filesystem.
4. Finish the child task, publish one linked concise result and continue the same
   parent session. The parent receives the result, not the child's entire history.
5. Repeat creation/completion/tool delivery across lost acknowledgments and restart:
   no duplicate seed, result entry, parent continuation or external-effect claim.
6. Remove access, change policy or stop/archive/replace the parent while work runs.
   Fail closed and retain an honest visible delivery state, without silently
   starting/replacing another session.
7. Preserve ordinary human/API-created threads. Enforce the agreed five-open-child
   rule only for agent initiation; completion alone does not bypass human Close.

Documentation-only verification for this checkpoint: review source references,
workflow/permission consistency, relative links and whitespace. No application
tests are appropriate until executable behavior changes. During implementation,
run affected files/types; required CI supplies broad integration/package gates.

Runtime #35 merged at `53893365fe482e1c44f6eb406c0d93fb4af51ebc`; manual
reports #123 merged at `13b239655f2bf89d791fbdd6375bdf5d94ce67ce`. Native caller
tools are Pi-only; human task entry requires managed turns. Recovery retains
uncertain work without a blind launch/dispatch. Required combined PR CI is pending.

Default-context follow-up: reuse normal thread capture and launch rendering.
Brief-only mode is deferred until a demonstrated need; a code comment marks the
creation-time extension point. No new UI setting or database migration is needed.
