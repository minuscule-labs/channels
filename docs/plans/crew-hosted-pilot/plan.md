# First hosted MinuCrew pilot: integration workflow

## Current continuation — 4 December 2026

The owner approved synchronizing with released v0.0.57, then account settings, workspace administration and account/access recovery before database backup/restore. See [the continuation checklist](../crew-account-recovery/plan.md). Optional operator-configured SMTP and verified recovery addresses are now permitted as a later access-recovery slice. This supersedes earlier blanket no-email scope statements below for this continuation; account-name/password and copied invitations continue to work without SMTP. Operator-assisted no-email reset comes first. No mail delivery, deployment or release is authorized merely by documenting the optional flow. The shared integration history and existing review/CI gates remain in force.

Approved by the owner on 2 December 2026: use a dedicated feature integration branch and durable worktree, with scoped reviewed task PRs and one milestone PR to main. This changes delivery organization, not application behavior or merge/release requirements.

## Migration checklist

- [x] Inspect active Crew PRs, current main and existing worktrees; preserve unrelated/uncommitted work.
- [x] Create `codex/crew-hosted-pilot` from main `5a94041a8a5b9b691ccad356c0021b9b2fa5b143` in `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/channels/crew-hosted-pilot`.
- [x] Publish the integration branch and open its draft milestone PR to main.
- [x] Retarget MC-05 PR #148 to the integration branch without changing its head or draft state.
- [x] Preserve MC-06 PR #150's dependency on #148 and existing reviewable head/draft state. After #148 lands, refresh #150 against integration and retarget it there before its merge.
- [x] Reconcile project specification/plan/registry and all Crew Notes task routing to this workflow, retaining historical implementation evidence and active task worktrees.
- [x] Verify remote refs/PR bases and unchanged feature heads, milestone draft status, documentation links/registry and clean worktree. No application tests are needed for this topology/documentation-only migration.

## Delivery topology

`main` -> `codex/crew-hosted-pilot` -> task branches/PRs.

The integration branch collects slices only after their required review/CI gates pass. A worktree is a checkout, not a replacement for code review or CI. Open PR code remains in its task worktree until accepted; creating this worktree does not silently merge it or claim a combined preview is already available.

| Item | Current branch / merge target | State |
| --- | --- | --- |
| Integration | `codex/crew-hosted-pilot` -> `main` via [draft PR #152](https://github.com/minuscule-labs/channels/pull/152) | Draft milestone; reconciled with released v0.0.52 and accepted MC-05 through MC-08 |
| MC-05 | [PR #148](https://github.com/minuscule-labs/channels/pull/148) -> integration | Accepted at `2920450`; all required CI passed |
| MC-06 | [PR #150](https://github.com/minuscule-labs/channels/pull/150) -> integration | Accepted at `78d2e3f`; all required CI passed |
| MC-07 | `codex/crew-hosted-ingress` from accepted integration | [PR #153](https://github.com/minuscule-labs/channels/pull/153) accepted policy at `aa110ff` and HTTP/SSE [#154](https://github.com/minuscule-labs/channels/pull/154) at `9fdffd3`; all required CI passed |
| MC-08 | [PR #157](https://github.com/minuscule-labs/channels/pull/157) / [#159](https://github.com/minuscule-labs/channels/pull/159) -> integration | Done: execution policy and consent controls accepted at `96cbefa`, required CI passed |
| MC-09 onward | Fresh scoped task branches from accepted integration | MC-09 dependency-ready, Backlog until activated; MC-10 recovery remains open |

Keep at most two dependent open PRs; do not add another stacked layer before draining the current chain. Preserve #148 and #150 rather than replacing or duplicating their review history. Merging/squashing a parent requires refreshing the child and verifying affected contracts before retargeting it.

## Scope of this milestone

First usable shared hosted pilot: independent accounts and manually shared no-email invitations; two people sharing a Conversation and one server-hosted agent; current authorization across reads/writes/search/attachments/streams/control; explicit trusted shared-agent execution policy; durable service/restart and a tested backup/restore on the pilot platform. Principal/account foundation and team access are MC-05/MC-06; full ingress, execution policy, hosting and recovery are MC-07 through MC-10.

Naming is already on main. The compatible CLI alias may remain a separate task. Optional ID changes are not a prerequisite. Remote/personal execution-host connections, three-machine coordination, expanded generic work API/Slack and federation are later milestones, not reasons to keep this branch open indefinitely.

The owner selected account-name/password and manually shared bearer invitation links. No email service, OTP or recipient-email ownership requirement belongs to this pilot. Current Notes sign-in/invitation/resource-authorization source remains a read-only flow/setup reference, with the delivery/identity differences documented by MC-06.

## Working and preview rules

- Each task keeps its own branch/worktree and one writer per file. The canonical integration worktree is the shared accepted-code/preview checkout; it is not a shared write directory for parallel tasks.
- Keep the shared integration history stable. Merge current main into it regularly; rebase task branches as needed. Do not rewrite shared integration history to move the stack.
- Existing naming/local-login/task worktrees and their changes remain intact. Old native sessions retain their original CWD; start fresh task sessions in the assigned worktree rather than silently moving a live session.
- Use separate preview ports/data, not the installed local service. Reserve 59710–59714 for the pilot preview and use a private data directory outside Git (for example `~/.minu/crew-hosted-pilot-preview`). No preview process, account proof, database, installed-service restart or deployment was created by this migration. Actual hosted startup/operator instructions are delivered with MC-07/MC-09.
- Coordinate additive migration slots through accepted integration state. Never overwrite shipped migrations; reconcile conflicting pending slots before merge.

## Gates and tracking

Drafts use focused local checks. Mark a task PR ready to run required full CI; merge only after applicable required checks/review pass. A change of base/head is not a claim that old CI automatically covers the new target. Integration is not an exemption from AGENTS.md or docs/releasing.md. No feature PR is merged as part of this routing-only migration.

Notes remains one project board with one overall parent. Tickets link their task PR and actual accepted commit. When code lands on integration, record that location explicitly; implementation complete, merged to main, released and deployed are distinct evidence. The parent/milestone PR tracks the complete pilot acceptance and eventual main landing. Do not create extra tickets merely because a task needs another PR.

The milestone PR remains draft until the full pilot acceptance and required combined verification are complete. Release/tag/publication/install acceptance are separate gates after main integration, as specified by docs/releasing.md.

## File and verification inventory

Changed files: this checklist/workflow, `docs/plans/hosted-small-team/{plan.md,tracking.json}` and `docs/minucrew-spec.md`; GitHub PR routing/descriptions; MinuCrew Notes hub, specification, plan, parent, delivery log and existing task routing metadata. No application source or tests change.

Verify: JSON parse/known task registry, relative documentation references, whitespace; Git worktree/ref ownership; branch ancestry to baseline main; #148/#150 head IDs and draft states before/after; milestone target; readback of updated Notes content. Existing application verification remains attached to its exact task revision.

## Migration completion evidence — 2 December 2026

Published the integration branch and draft milestone PR #152. PR #148 targets integration at unchanged head `076a8cc758b6d39ba43d277f771ce1793eae0197`; PR #150 remains stacked at unchanged head `d5346639742bfbe2891f1b0e31eb1bcba63b51c0`. Both remain draft. Updated and read back all 28 existing task notes plus the hub, specification, plan, parent and delivery log (33 notes total). Original task and native-session checkouts remain preserved. Required feature/integration CI and pilot acceptance remain pending; this migration changed documentation and routing only.

## Build continuation — 2 December 2026

MC-05 and MC-06 are accepted into integration after all seven required jobs passed on each exact task head/current base ([foundation CI](https://github.com/minuscule-labs/channels/actions/runs/46898035853), [team-access CI](https://github.com/minuscule-labs/channels/actions/runs/46901192212)). Published histories were refreshed with merges, not rewritten by rebase. Team-access CI found one historical public upgrade snapshot expectation; its expected empty receipt table was corrected with the failing case and receipt tests passing before fresh CI passed.

MC-07 starts with provider-neutral request/resource guards, focused unit checks and real-session composition verification. It remains In Progress until public routes, actual write/output admission and revocable streams are wired and accepted. Main landing remains draft milestone #152; no hosted preview/deployment or installed-service change is claimed.

The first MC-07 policy slice is accepted via [PR #153](https://github.com/minuscule-labs/channels/pull/153) at `aa110ff` after all seven [required CI jobs](https://github.com/minuscule-labs/channels/actions/runs/46904286322) passed. Next implementation checklist: [closed HTTP/SSE ingress](../crew-hosted-ingress/http-plan.md). MC-07 remains In Progress; MC-08 through MC-10 pilot gates remain open.

MC-07 is now Done on integration via #153/#154. Closed account-authorized collaboration HTTP/SSE, actual mutation/output guards and protected team-operation freshness passed focused, browser and required CI acceptance. MC-08 trusted shared execution policy is next, followed by MC-09 hosted/operator composition and MC-10 recovery. The main milestone #152 stays draft until those remaining pilot gates pass.

## MC-08 acceptance — 2 December 2026

MC-08 is Done on Crew integration via #157/#159. Controls source `c063440e8b18044f6686fcba0c6edf57f58d5dbe` against `7af4198f3d5b192469440745d642ebc1547f0418` passed all seven required checks in CI47029945376 attempt1 and merged as `96cbefad3724c56242a8252d22a06dffaa76b275`. Core #157 had all seven required checks pass in CI47024976940 attempt2. Notes task/board status was read back Done. Earlier superseded runs and the proved public search fixture correction remain recorded.

Canonical checkout fast-forwarded cleanly. Next is MC-09 service/Conversation UI/genuine installed-harness acceptance, still Backlog and dependency-ready. MC-10 recovery and full pilot/main gates remain open; milestone #152 stays draft. No installed service, existing native session, release or deployment was changed. This acceptance entry is documentation only; application/schema/test snapshot remains `2902f5d8c0cbf54bc63a004be9ab4b6805c9619d788ea4224ed2198a7c16f9e5`.
