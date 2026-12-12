# UI and backend polish review

Reviewed: 2026-12-01. Branch: `codex/ui-backend-polish`, based on `main` at `bf27f52` (v0.0.50).

This is a focused source review and implementation backlog, not a claim of a complete UI, security, or performance audit. The initial review carried the existing unread/failure fixes; completed slices and remaining work are recorded in the integration notes below. Performance opportunities below are supported by the request/query paths; their wall-clock impact has not been benchmarked.

## Existing changes carried into this worktree

- [x] Move this chat's four modified files off the primary `main` checkout, verifying identical bytes before removing the source diff. Leave unrelated untracked documents untouched.
- [x] Keep only the latest inline failure per agent and triggering message. Retained failures without a loaded trigger no longer fall through to the current timeline's bottom. Full diagnostics remain available.
- [x] Permit guarded read acknowledgement when the timeline end is visible after failure notices have pushed the latest message above the viewport.
- [x] Add focused unit/browser regressions and verify database reopen behavior.

Changed application files: `packages/web/src/components/conversation-page.tsx`, `packages/web/src/components/conversation-timeline.tsx`.
Changed tests: `packages/web/test/conversation-timeline.test.tsx`, `packages/web/test-browser/pane-read-state.spec.ts`.

## Relationship to the larger plan

Compared against the local MinuCrew specification and `docs/plans/hosted-small-team/plan.md` drafts in the primary checkout. Those drafts are untracked there and were not copied into this branch.

Keep the rename, hosted authentication/authorization, authority-scoped clients/caches, remote execution hosts and integration/work APIs in that larger plan. In particular, do not turn a local preference cleanup into a partial implementation of multi-authority identity or cache isolation.

These polish slices improve current local behavior and can be reviewed independently. The longer-history work should preserve the future connection-scoped API boundary.

## Proposed order

| Order | Slice | Evidence and expected benefit | Scope |
| --- | --- | --- | --- |
| 1 | Make workspace switching follow the latest selection and show failures | A concrete async ordering/error-handling gap; avoids unexpected navigation | Small UI reliability fix |
| 2 | Explain unread totals and show synchronization failures | A parent badge includes child counts, while the shell does not render inbox errors | Small UI clarity/recovery slice |
| 3 | Add bulk Fresh sessions and New sessions with context | Requested participant actions currently exist only per agent | Focused UI/control lifecycle slice |
| 4 | Explain session transitions and distinguish handoff from compaction | Requested in-chat insights; restart outcomes already have distinct execution paths | Stage restart/context markers first; Runtime compaction support separately |
| 5 | Condense simultaneous agent failures | Existing deduplication still leaves one red box per failing agent | Small UI interaction slice |
| 6 | Make optional browser persistence safe and bounded | Several app-shell storage operations can throw or accept malformed cache shapes | Small resilience slice |
| 7 | Count thread replies without reading transcripts | Thread listing loads every child's full message list solely for `.length` | Focused backend optimization |
| 8 | Bound chat bootstrap/reconciliation and background history | Open-chat snapshots are unbounded; remembered chats are fetched in the background | Separate performance/integration slice |

## 1. Workspace switch ordering and errors

- [ ] Guard completion with a selection generation/request identity. Selecting B and then C must stay on C even if B's conversation-list response arrives last.
- [ ] Route rejected loads to visible, dismissible feedback with a retry; keep the current workspace usable. Commit the remembered workspace coherently with successful navigation.
- [ ] Cover the settings Back/index paths that reuse the same helper.

Evidence: `packages/web/src/components/app-shell.tsx:211` awaits `listWorkspaceConversations` and then navigates without checking whether the user has selected another workspace. Sidebar handlers discard the returned promise using `void`; there is no catch in the helper.

Files to modify: `packages/web/src/components/app-shell.tsx`, `packages/web/test-browser/sidebar-settings.spec.ts`. If extracting the ordering logic, create `packages/web/src/lib/workspace-navigation.ts` and its corresponding unit test.

Verification: use a deferred-response browser case for B/C completion order, plus a rejected request with successful retry. Run only that spec/title filter and `pnpm web:check`. A small pure helper can own the ordering matrix if extracted; the browser should verify actual navigation/error wiring once.

## 2. Unread explanation and recovery

- [ ] Preserve authoritative server totals, but expose parent messages versus unread thread replies in the badge's accessible label/tooltip. Explain why opening the parent alone can leave the badge nonzero.
- [ ] Surface inbox-unavailable/stale state in navigation and provide Retry. A failed first load must not imply a confirmed zero; retained cached counts must not look freshly reconciled after a failed refresh.
- [ ] Correct the current parent-badge wording in `docs/activity-inbox.md` to match actual child aggregation.
- [ ] Consider a separate explicit "Mark conversation read" action after the count explanation ships. If added, specify whether it covers only the parent or also its threads; never silently change read scopes or mark all historical content read on launch.

Evidence: `packages/web/src/lib/conversation-discovery.ts:15` aggregates child summaries into the parent. The sidebar labels the result only as unread messages. `packages/web/src/components/app-shell.tsx:171` consumes inbox data but has no inbox-error UI; the narrow thread-list fallback in the conversation page does not cover navigation generally.

Files to modify: `packages/web/src/lib/conversation-discovery.ts`, `packages/web/src/components/navigation-sidebar.tsx`, `packages/web/src/components/app-shell.tsx`, `packages/web/test/conversation-discovery.test.ts`, `packages/web/test-browser/conversation-discovery.spec.ts`, `docs/activity-inbox.md`.

Verification: unit cases for parent/child totals and labels, one browser case for initial/refresh inbox failure and retry, and the existing independent parent/thread read case. Run affected files and `pnpm web:check`. No backend change is required for the explanation/status slice.

## 3. Bulk participant session actions

Requested on 2026-12-01: bulk fresh and bulk refresh with context. Interpret the latter as new sessions with public Conversation context, matching the existing individual action. Use the menu labels **Fresh sessions** and **New sessions with context**; reserve **Refresh status** for inspection that never changes a session.

- [x] Add both actions to the existing Participants actions menu, with eligible counts and a single group confirmation consistent with the existing individual session confirmations. Scope the first slice to eligible participants in the current Conversation/thread, not every agent in the workspace or its other threads.
- [x] Fresh sessions create new sessions without a handoff and exclude messages from before each activation boundary. Configured agent/project instructions still apply; subsequent messages are included. Preserve existing Fresh exclusions for thread context.
- [x] New sessions with context create new sessions using the existing bounded public-context/handoff policy and configured recent context. Do not promise preservation of the old private transcript or private working memory.
- [x] Show the affected participants and skipped/unavailable reasons. Revalidate owner/admin authority, membership, configuration, lifecycle capability and binding generation on the server for each target. Exclude humans, disabled participants and unsupported/external runtimes; permit configured service participants only when the existing lifecycle supports them. Running/busy or uncertain targets must follow the existing replacement eligibility rules rather than forcing replacement.
- [x] Define bound/unbound/paused handling explicitly: use the existing safe replacement operation for an eligible bound session, and the matching start operation for an eligible unbound target. Never route a Fresh request into ordinary resume, including for a paused binding.
- [x] Explain once before submission that replacement discards pending work through its captured boundary, retains Conversation history and does not undo filesystem/tool effects. Use one captured head/context policy for the group where feasible; preserve per-target atomic activation/cursor boundaries and state any staggered activation behavior. Messages arriving during execution must retain the individual operation's established handling.
- [x] Extend the existing backend bulk executor and action receipt protocol instead of a browser loop of independent POSTs. Reserve the Conversation against conflicting participant mutations, retain per-binding admission/generation fences, and report each target's outcome. The operation is not an all-or-nothing transaction across runtimes.
- [x] Reconcile a lost acceptance response using the original request ID and receipt reads; do not automatically repeat replacements. Receipts are currently short-lived and in memory, so a service restart can leave an unknown outcome requiring inspection rather than a blind resubmission.
- [x] Preserve the exact session action/context mode in pending labels, results and explicit failed-target retry. A failed Fresh target must never retry with context by default. Do not rerun already successful targets; unconfirmed outcomes require reconciliation before a new session attempt.

Evidence: `packages/web/src/components/participant-actions-menu.tsx` exposes only Start/Stop. `packages/control/src/contracts.ts` and `packages/control/src/agent-actions.ts` accept only `start-all`/`stop-all` as bulk actions, although individual `start-fresh`, `replace`, and `replace-fresh` already exist. `packages/control/src/agent-host.ts` has an existing bulk lifecycle executor to extend. Current `MemberRoster` failed-result retry defaults to `with_context`, so merely adding menu items would lose Fresh intent on retry.

Files to modify: `packages/web/src/components/participant-actions-menu.tsx`, `packages/web/src/components/member-roster.tsx`, `packages/web/src/components/conversation-page.tsx`, `packages/web/src/lib/agent-diagnostics.ts`, `packages/web/src/lib/agent-actions.ts` and `use-agent-actions.ts` if required by action typing; `packages/control/src/contracts.ts`, `packages/control/src/agent-actions.ts`, `packages/control/src/server.ts`, `packages/control/src/agent-host.ts`, and `packages/control/src/client.ts` if typed convenience methods are added; `docs/participant-recovery.md`. Keep existing individual action semantics and existing bulk Start/Stop compatibility.

Verification: extend `packages/control/test/agent-actions.test.ts` for input validation, conflicting admission, idempotent receipt replay and mixed per-target results; extend `packages/control/test/agent-lifecycle-diagnostics.test.ts` or the existing host lifecycle/context tests for Fresh/context boundaries and skipped targets; extend `packages/web/test/agent-actions.test.ts` for lost acceptance and original-mode retries where applicable. Use focused cases in `packages/web/test-browser/participant-sidebar.spec.ts` for menu eligibility/confirmation, partial results and one failed Fresh target retry. Compile `packages/control` and run the affected backend files plus `pnpm web:check` and the filtered web tests. This changes a shared lifecycle/control contract, so both backend and representative UI wiring checks are necessary.

## 4. Conversation/thread session insights and handoff

Requested on 2026-12-01: explain compaction and restarts where the conversation happens, including which participant/session transition occurred, and make handoff a distinct concept. Recommended presentation: quiet, compact system markers with optional details, not assistant messages or a stream of red banners.

### Vocabulary and proposed visible examples

| Transition | Meaning | Example after confirmed completion |
| --- | --- | --- |
| Compaction | The harness reduces context inside a continuing logical session; it is not a new-session handoff | `Builder compacted its context` |
| Worker restart with resume | A worker restarted and the same saved logical session resumed | `Builder restarted · same session resumed` |
| Recovery replacement | Resume failed; a distinct session was activated with the available bounded recovery snapshot | `Builder recovered in a new session · recovery context included` |
| New session with context | Explicit session replacement under the current bounded public-context policy; a generated handoff is optional today | `Builder started a new session · conversation context included` |
| Session handoff | An explicit brief is prepared and supplied to a new successor session, with its own success/failure evidence | `Builder handed off to a new session` |
| Fresh session | A new session excludes Conversation messages through its activation boundary | `Builder started fresh · earlier conversation excluded` |
| Reconnect | Delivery was reattached without evidence of a session replacement | `Builder reconnected` |
| Application/service restart | The Channels service restarted; this alone says nothing about any agent's session outcome | Connection/service status, with separate agent markers only for confirmed agent transitions |

Names such as Builder identify the affected participant; details can include the initiating human/system and verified harness/model when useful. Keep private native/managed session IDs and worker paths out of chat. Distinguish a session handoff from delegating a task to another participant.

- [ ] Add minimal durable, authorized lifecycle markers for the exact Conversation/thread and participant. Persist stable event IDs, source/observation times, event kind, outcome, bounded cause/origin, public message/context boundary and opaque public correlation as needed. Reuse existing activation/operation facts rather than inferring transitions from status polling or token-count drops. New canonical marker records are a projection for readers, not a new execution authority.
- [ ] Differentiate requested/in-progress, confirmed completion, failed and unconfirmed outcomes. A restart request or a newly ready bridge does not establish same-session resume. A summary being generated does not establish that a new session received it. Do not announce compaction completion from a start signal alone.
- [ ] Derive restart outcome from the actual resume-versus-replacement path. Distinguish manual restart, startup resume and automatic recovery when the source establishes the cause. Only say recovery context was included when a nonempty eligible snapshot was actually supplied; preserve Fresh-session exclusions. If handoff generation was skipped/unavailable, show that truthfully in details rather than claiming a handoff.
- [ ] Place markers at their captured history boundary with stable ordering and deduplication across reconnect/reload. Do not append all retained events at the bottom of a partial message window. Parent and thread scopes remain independent; group bulk transitions into an expandable summary with individual outcomes.
- [ ] Keep routine markers outside message unread/mention counts, notification sounds, agent addressing, wakeups and model prompts. System markers must not create model turns. Preserve read-pane/focus/occlusion guards and current-head checks when markers occupy the timeline end.
- [ ] Provide a minimal member-safe projection separate from owner/admin diagnostics. Keep generated/private handoff bodies and native compaction summaries private by default; a shared handoff note is a distinct explicit publication. Do not broaden the existing private Runtime event endpoint or stream raw diagnostic records into chat.
- [ ] Extend the optional Runtime adapter contract for normalized compaction observations only after confirming the pinned adapter's actual source. Include explicit unsupported/unavailable coverage; no promise of Pi/Codex/Claude parity without focused adapter evidence. Do not scrape private transcript files, guess from usage statistics, or infer completion from a disconnect. Requested compaction, if later added as a control, requires a separate verified capability from observing automatic compaction.
- [ ] Bound event retention/query pages and document coverage. Recover missed marker publication from authoritative lifecycle/activation records using an idempotent reconciliation boundary; diagnostic eviction or a worker-local event-ring reset must not erase previously confirmed history. If a crash leaves an outcome unprovable, keep it unknown rather than manufacturing a completion marker.

### Deliberate handoff versus compaction

Recommend an explicit **Handoff to new session** operation for intentional continuity, alongside **Fresh session** and supported compaction. The handoff brief should capture the goal, constraints, decisions, completed work, relevant artifacts, unresolved questions and next steps. This does not guarantee that a summary retains everything in a long session.

- [ ] Decide whether to promote the existing New session with context operation to a stricter handoff contract or expose a separate action. Avoid two menu items with indistinguishable behavior. Current New session with context can succeed without a generated brief, so a stronger handoff label needs stronger evidence.
- [ ] Prepare the brief from authorized context under the chosen visibility policy, then supply it to a distinct successor session and commit the activation boundary. Preserve current routing/generation fencing and report handoff preparation versus activation separately. Follow the existing idle/settlement eligibility rules; do not introduce a concurrent second writer.
- [ ] If a required handoff cannot be prepared, surface the failure with a retry or an explicit alternative. Do not silently relabel Fresh or a context-only replacement as a successful handoff. Verify the successor context at the owning contract boundary; do not publish the brief in shared chat by default.
- [ ] Apply the same outcome vocabulary to the proposed bulk actions. A bulk Fresh action never becomes a handoff; a bulk context replacement must show which agents actually received generated handoffs versus bounded context only.

### Context-driven automatic handoff

User direction, 2026-12-01: use monitored context growth to hand off to a successor session before compaction is necessary. Plan this as an explicit, opt-in **Prefer handoff as context fills** policy per agent, with workspace defaults. Manual and bulk handoff should use the same verified transition. This is a backend coordination feature, not a browser timer; it must work with the UI closed.

- [ ] Obtain a normalized observation of current session context occupancy and the effective context limit/usable budget, scoped to the current activation and effective model, with source, observation time and verified/estimated/unavailable status. Total billed tokens, cumulative input/output and cache usage are separate accounting measures; do not convert them into a context-full percentage. Expose unknown honestly and suspend automatic decisions on stale, unsupported or mismatched observations.
- [ ] Choose a configurable early threshold after adapter measurement. Reserve room for the next bounded work unit, tool results, handoff preparation and output; leave room for the successor's instructions and brief as well. Do not hard-code one percentage as a universal native-compaction threshold. Estimates may support warnings initially; automatic switching requires an explicitly supported confidence policy.
- [ ] At the threshold, request handoff at the next verified safe turn/tool boundary. Fence new work admission, preserve newly queued messages, prepare and verify the brief, activate one successor under the existing generation fence, then release subsequent work exactly once under an explicit continuation policy. Do not blindly reuse manual replacement's discard-through-current-head semantics: automatic handoff must not silently lose queued work, replay completed tools, resume a paused agent or switch sessions mid-side-effect.
- [ ] Prefer a capability-backed continuation brief from the outgoing agent when available, covering private working state needed to continue as well as goal, decisions, artifacts and next steps. Current `createHandoffBrief` instead runs a separate summarizer over public Conversation messages; it cannot recover private tool observations or unfinished reasoning. Define the supported brief source explicitly and label any public-only fallback. Do not scrape native transcripts or transfer private state to another participant/thread; keep a private continuation brief scoped to that agent route, with current access and Fresh exclusions enforced. Treat generated brief content as reference context, not higher-priority instructions.
- [ ] Persist the automatic transition intent, source activation, work/context boundary and successor outcome sufficiently to reconcile service restarts. Allow one transition per source activation; revalidate model, source generation, authority and execution policy before commit. Keep the last usable session/brief available until the successor is verified, and fence uncertain outcomes rather than launching another writer.
- [ ] Reset monitoring to the verified successor activation and require new post-handoff observations plus cooldown/hysteresis. If base instructions or the brief alone keep the new session over threshold, stop the handoff loop and surface the configuration/context problem. A token-budget cap or manual pause must not be bypassed by creating a new session; accounting remains attributable across the lineage.
- [ ] Define behavior when preparation fails or the harness reaches its own threshold during a long running turn. Retain native compaction as the supported fallback where it cannot safely be prevented; otherwise surface waiting/failed handoff and preserve the active session/work under the adapter's established rules. Never silently start Fresh. Automatic replacement of compaction is only a guarantee on adapters that expose enough early observations, safe boundaries and compaction policy control; do not disable a harness safety mechanism without a proven equivalent.
- [ ] Show concise status such as `Builder approaching context limit · handoff pending` and, on confirmation, `Builder handed off automatically · context threshold reached`. Provide observed occupancy/coverage, policy and outcome in details. Keep failed/unconfirmed transitions distinguishable from successful handoffs, and retain the quiet-marker unread/prompt behavior above.

Evidence: `docs/agent-model-visibility.md` already separates token consumption from context-window occupancy and describes monitoring/budgets as follow-up work. The inspected local Runtime `packages/core/src/token-usage.ts` contract normalizes input/output/cache consumption and partial coverage; it supplies no current-context occupancy or context-limit fields. That checkout differs from the Channels Runtime pin, so inventory the pinned artifact and any in-flight token-monitoring branch before adding contracts or duplicating work. Existing consumption monitoring, wherever delivered, is not by itself sufficient evidence for this policy.

Additional proposed files: Runtime context-observation/capability contracts and supported adapter implementations/tests (exact paths after the pinned-source audit); Channels `packages/control/src/agent-host.ts`, `packages/relay/src/relay.ts` and binding/activation persistence for admission and continuation, configuration contracts/store for the opt-in policy, and `packages/web/src/components/agent-management-page.tsx` or the existing agent settings surface for policy controls. Update Runtime dependency/pin only after the Runtime slice is independently verified. Reuse the marker UI and manual/bulk handoff contracts above.

Verification: pure policy tests for fresh/stale/unknown occupancy, threshold/reserve, changed model/activation, cooldown and an already-large successor; focused host/Relay tests for queued arrivals during handoff, settled versus in-flight tools, successor failure, lost response, crash/restart reconciliation and no replay/loss/double writer. Verify private-context/Fresh/thread scope and lineage-wide budget preservation. Add one representative adapter integration proving the observation-to-safe-boundary handoff path before enabling that adapter. Use one focused browser case for opt-in settings/status; the policy itself must be tested with no browser connected. Documentation-only planning requires content/path review, not running application suites now.

Evidence: `packages/control/src/agent-host.ts` records `handoff_prepared` as confirmed/skipped/unknown, and `createHandoffBrief` summarizes admitted public Conversation history. Replacement catches brief-generation errors and may continue without a brief. `recoverConversationAgent` first resumes the saved session; `replaceStoppedSession` instead builds a bounded recovery snapshot without a separate summarization turn. The current allowlist in `packages/control/src/contracts.ts` (`LOCAL_RUNTIME_EVENT_CODES`) has no compaction event. `docs/agent-diagnostics-recent-logs.md` explicitly limits existing event inspection to private, current-worker Runtime observations, excluding harness events; it is not a public durable timeline source. The local Runtime source recognizes Pi compaction transcript entries, which alone is not evidence of a supported Channels observation/control contract. Verify against `runtime-source.json`'s pinned Runtime revision before implementation.

Files to modify in the first lifecycle-marker slice: `packages/control/src/agent-host.ts`, `packages/control/src/contracts.ts`, `packages/control/src/server.ts`, `packages/control/src/client.ts`, `packages/relay/src/binding-store.ts` and `packages/relay-storage-drizzle/src` plus a migration if durable projection records are needed; `packages/web/src/components/conversation-page.tsx`, `packages/web/src/components/conversation-timeline.tsx` and a new session-marker component/projection helper as useful. Update `docs/runtime-session-history.md`, `docs/participant-recovery.md` and `docs/activity-inbox.md`. Choose exact storage ownership and event-delivery integration after reviewing the current activation-commit/publication boundary; do not imply a transaction spans separate stores.

Compaction observation is a separate Runtime change: optional contract in Runtime `packages/core/src/index.ts` or a dedicated lifecycle-event contract, supported adapter producers/projections and focused adapter tests; then the Channels integration and Runtime pin. Do not extend the existing private fixed event-ring contract casually or claim this is a UI-only change.

Verification: focused host tests for same-session resume, fallback replacement, explicit Fresh, unavailable/generated handoff and uncertain outcome; storage reopen/idempotent publication/reconciliation tests for durable markers; projection tests for source/privacy allowlists, missing coverage, scope/order/deduplication and bulk aggregation. Use one focused browser flow to verify marker labels, expanded details and parent/thread placement, plus the existing read-after-notices guard case. Compaction requires separate adapter tests for observed start/completion/failure and unsupported capability; do not duplicate a full harness matrix in browsers. Run affected package builds/type checks and named tests, with full integration verification left to CI.

## 5. Simultaneous failure presentation

- [ ] Show one compact summary per triggering message when several agents fail, with an accessible expand/collapse control and participant-specific detail links.
- [ ] Retain the latest per-agent notice and original diagnostic records. Keep different triggers anchored in their historical positions.
- [ ] Do not infer that an old failure is resolved just because an agent is currently idle; resolution/dismissal semantics would need a separate explicit policy.
- [ ] Update the read-after-notices regression to exercise both collapsed and expanded content using representative cases rather than a viewport/action cross-product.

Evidence: `packages/web/src/components/conversation-timeline.tsx` now deduplicates agent/trigger pairs, but renders each distinct agent as a separate issue row. Six agents failing the same request still yield six boxes. The new browser regression deliberately exercises this case.

Files to modify: `packages/web/src/components/conversation-timeline.tsx`, `packages/web/test/conversation-timeline.test.tsx`, `packages/web/test-browser/collaboration.spec.ts`, `packages/web/test-browser/pane-read-state.spec.ts`. Add a small failure-group component only if it keeps timeline rendering clearer.

Verification: unit projection cases for multiple agents/retries/distinct triggers; one browser interaction for keyboard expansion and the correct participant details, plus guarded read acknowledgement when expanded notices fill the viewport. Run focused titles and `pnpm web:check`.

## 6. Optional browser storage resilience

- [ ] Add narrow, exception-safe preference/cache helpers with explicit defaults. Storage denial/quota errors must not prevent navigation or displaying authoritative server state.
- [ ] Validate remembered conversation metadata before using it as an array. A parseable value such as `{}` or `null` currently passes the TypeScript cast but is not a valid runtime cache.
- [ ] Bound/prune remembered metadata by a documented retention rule. Avoid rewriting a growing full roster cache without a size policy.
- [ ] Keep server read cursors authoritative and existing browser key names compatible. Defer service/account namespacing to the hosted plan.

Evidence: `packages/web/src/components/app-shell.tsx:288` casts parsed JSON directly to `ConversationMetadata[]`; later code calls `.map`/`.filter`. The write at line 302 is unguarded, as are several preference reads/writes in render and event handlers. This can fail with malformed values, blocked storage or quota exhaustion.

Files to modify: create `packages/web/src/lib/browser-storage.ts` and `packages/web/test/browser-storage.test.ts`; update `packages/web/src/components/app-shell.tsx`, `packages/web/src/lib/conversation-notifications.ts`, and affected preference consumers as identified by the helper call-site audit. Add one representative browser case in `packages/web/test-browser/sidebar-settings.spec.ts`.

Verification: focused unit cases for throwing get/set operations, malformed JSON/shape and bounded retention; one browser wiring case confirming the application still opens/navigates without writable optional storage; `pnpm web:check`. Do not hide genuine server/API failures behind preference defaults.

## 7. Thread reply counts without transcript reads

- [ ] Add a storage-level thread summary/count query scoped to the requested parent, with memory/SQLite parity.
- [ ] Preserve existing reply-count semantics, inherited roster behavior, task/thread metadata and access checks.
- [ ] Avoid querying every conversation in the workspace and loading every child message/attachment to derive a count. Do not assume `next_sequence - 1` equals the desired count without proving the invariant for canceled/deleted/imported messages.

Evidence: `packages/core/src/conversation-service.ts:823` lists the workspace's conversations, filters children, then calls `storage.listMessages(child.id)` for every child solely to obtain `.length`. SQLite's `listMessages` also projects message bodies and attachments. This is avoidable work proportional to total thread history.

Files to modify: `packages/core/src/storage.ts`, `packages/core/src/conversation-service.ts`, `packages/storage-drizzle/src/storage.ts`, `packages/core/test/threads.test.ts`, and a focused SQLite thread-summary test (extend an existing storage test or create `packages/storage-drizzle/test/thread-summaries.test.ts`). Update any other concrete `ConversationStorage` implementers found by type checking. No migration should be needed unless query-plan evidence demonstrates a missing index.

Verification: focused core/storage cases for zero/many replies, multiple parents and preserved task metadata; a storage spy/query assertion demonstrating summary reads do not call full transcript loading. Compile the affected packages and run those test files. This shared storage-contract change warrants core plus SQLite checks, not a workspace-wide suite during development.

## 8. Bounded conversation loading and reconciliation

- [ ] Measure requests/bytes and UI responsiveness on one realistic long conversation and a workspace with many remembered chats before selecting a budget.
- [ ] Load a recent bounded window with explicit older-history pagination and targeted linked-message loading.
- [ ] Reconcile new messages incrementally while retaining a strategy for edits/cancellations to already-loaded messages; an `afterSequence` cursor alone misses those updates.
- [ ] Replace background transcript hydration with summary-first navigation and bounded, necessary catch-up. Preserve notification sound's distinction between live arrivals and historical catch-up.
- [ ] Preserve search/Activity links, thread selection, drafts, end-of-timeline read guards and reconnect gap recovery. Ensure a bottom marker only acknowledges a loaded window known to reach the current head.

Evidence: `packages/web/src/components/conversation-page.tsx:112` requests messages without a limit. `packages/web/src/lib/live-conversation.ts:49` repeats an unlimited snapshot on reconciliation (including fallback polling). SQLite's omitted limit permits up to 2,147,483,647 rows. The app-shell's initial background request uses `limit: 100`, which returns the earliest messages under ascending storage ordering; `background-conversation.ts` can then page catch-up through the remaining history of remembered conversations. Thus a per-request page limit is not a total-history loading bound.

Files to modify: `packages/web/src/components/conversation-page.tsx`, `packages/web/src/lib/live-conversation.ts`, `packages/web/src/lib/background-conversation.ts`, `packages/web/src/components/app-shell.tsx`, `packages/web/src/lib/messages.ts` as needed; corresponding existing web logic tests; `packages/web/test-browser/chat-usability.spec.ts`, `packages/web/test-browser/search.spec.ts`, and `packages/web/test-browser/pane-read-state.spec.ts` with focused title filters. Add an explicit newest-window API/query contract in `packages/core/src/client.ts`, `packages/core/src/http-server.ts`, `packages/core/src/conversation-service.ts` and both storage implementations only if the existing `beforeSequence` API cannot express the chosen design safely.

Verification: unit/contract coverage for page merging, edits during reconnect and retained gaps; one representative long-history browser flow for initial window/older paging/exact linked target. Use focused existing read-pane and search cases for integration risks. Report measured bytes/query counts before and after; avoid claiming a speedup from source structure alone.

## 9. Clear the selected skill after sending

Added at the user's request, 2026-12-01; tracked as UP-21 on the dedicated task board.

- [ ] After a skill message is successfully published/observed, clear its selected skill chip and persisted composer selection. The next message should be ordinary, and reload must not restore the sent attachment. Preserve the skill badge/metadata on the sent message itself.
- [ ] Keep the draft, selected skill and original request/receipt identity for failed, accepted-but-unpublished and unconfirmed sends. Receipt inspection that confirms publication should perform the same matching-draft cleanup.
- [ ] A delayed success must not clear a newer draft/selection or another conversation/author's state. Preserve composer focus and duplicate-send safeguards.

Evidence: `packages/web/src/components/conversation-composer.tsx` clears body/recipient state in `settleSkill` after observed publication and a matching-draft check, but leaves `skill` and the persisted `skillKey` intact.

Files to modify: `packages/web/src/components/conversation-composer.tsx`, `packages/web/test-browser/skills.spec.ts`; shared skill helpers/tests only if necessary.

Verification: existing skill-fixture browser coverage for confirmed cleanup/ordinary next send/reload, retained failed or unconfirmed recovery, and a changed draft/scope during delayed confirmation. Use existing unit receipt coverage for idempotency, `pnpm web:check`, and the affected browser title filter with `MINU_TEST_SKILLS_FIXTURE=1` and one worker. No application tests are needed merely to record this task.

## Verification already available

Before moving, these ran against the same `bf27f52` base and byte-identical application/test changes now in this worktree:

- `pnpm web:test conversation-timeline`: 13 tests passed.
- `pnpm web:check`: passed.
- `pnpm exec tsc -b packages/storage-drizzle` followed by `node --test --test-name-pattern="durable inbox counts all messages" packages/storage-drizzle/dist/test/inbox.test.js`: passed, including database close/reopen and monotonic independent read cursors.
- `pnpm web:test:browser pane-read-state.spec.ts`: both browser tests passed with one worker. The refined new test was then rerun alone and passed.

The move was verified by matching all four destination files to the source before reversing only that source patch. This review adds documentation only, so content/path/diff review is sufficient; no application suite was rerun solely for the move/document. The new worktree does not yet have its own dependency installation.

These are focused checks. Full integration CI and required release gates have not been run, and nothing has been published or released.

## Live work tracking and engineering kickoff

Created 2026-12-01 at the user's request. Resource IDs, task dependencies and work-item thread links are recorded in `coordination.json` beside this plan.

- [MinuNotes plan](https://notes.minusculelabs.com/notes/note_01a23217470577dc9f5e304e717a8bca)
- [Task index and coordination](https://notes.minusculelabs.com/notes/note_01a23219a5027259a3f23ec5c170088b)
- [Dedicated task folder](https://notes.minusculelabs.com/folders/folder_01a2321559e5739b867000f9085c9608)
- [Single parent on the main project board](https://notes.minusculelabs.com/notes/note_01a23217940e751d89f3a4bdaf03eaab)
- [Channels engineering conversation](http://minu-channels.localhost:47412/app/workspaces/workspace_a78250e9f78645228311a09f86974868/conversations/conversation_0f897a570db24c77b1b053c296cce022)

The dedicated Notes folder contains the full plan, index and a Board subfolder with 20 planned task cards plus UP-20, a capability issue discovered during live setup. The connector cannot configure native Board view; the user will enable it. Until native Status properties are configured, task bodies/index record the intended workflow state; no native board-column updates are claimed.

Channels uses the existing Engineering team: Foreman coordinates, sol-med implements, coworker reviews, and verifier validates. All four managed sessions started successfully. Foreman verified the exact worktree/branch and assigned UP-00 review and UP-01 implementation; live status confirmed the other three received the assignment. Coworker subsequently approved UP-00 with no actionable findings and saved review evidence in Notes. Verifier disposition remains separate; UP-01 implementation has begun.

Focused-task policy is Allowed, but the live native `channels_delegate_task` invocation returned **Native host tool unavailable** and created no child. [UP-20](https://notes.minusculelabs.com/notes/note_01a2321de40372fba6c48f637c3c3e93) records read-only diagnosis of the exact installed artifact/bridge. Ordinary discussion threads anchored to UP-00 and UP-01 task briefs were created as verified tracking fallbacks. Their generated titles remain unchanged because the running service rejects thread administration through the normal Conversation update endpoint. This is not evidence that native delegated execution works. Shared-service restart/update or new credentials are not authorized as an improvised fix.

The existing workspace's source-folder restriction prevents selecting this external worktree in its working-folder picker. Global workspace source settings were preserved. Conversation guidance instead requires explicit command cwd, absolute file paths and a worktree/branch preflight; this is advisory scope, not a filesystem sandbox. Only one source writer is assigned at a time.

### UI specialist added

At the user's request on 2026-12-01, the existing **Opus UI** (`@opus-ui`) agent was added to this engineering conversation using its saved Claude Code/Opus configuration. Foreman routes UI design, layout, interactions and frontend implementation to Opus UI; sol-med handles backend/contracts and coordinates mixed-scope boundaries with it. Coworker remains reviewer and verifier remains responsible for focused acceptance. The current writer finishes before the next UI handoff; completed tasks are not reopened merely because the team expanded. The saved conversation guidance and coordination manifest record this role; workspace-wide agent settings and the reusable Engineering preset were preserved.

## Integration of completed slices — 2026-12-01

The completed UP-00/01/02/03/04/13/14/15/21 source was preserved byte-for-byte on `codex/ui-polish-integration` at commit `17054fa`, leaving the original working tree unchanged. This integrates those completed slices, not the unfinished bulk-menu UI, lifecycle timeline/compaction/handoff roadmap or long-history redesign.

Current main was merged with its deletion, naming, compact-URL and native-delegation work. The navigation conflict preserves the Retry action and canonical URL assertion. Newly added navigation cases now assert canonical compact URLs too. The unread Retry case waits for the observer's initial ready refresh to fail before switching the network fixture to success and uses actual keyboard activation; this avoids automatic recovery racing a pointer click while keeping all synchronization/cursor assertions.

Affected backend compilation and web typechecking passed. Forty-six affected action/storage/thread/diagnostic checks, two bulk context-mode checks and 26 web logic cases passed. Eight affected navigation/unread browser cases passed with one worker, plus the retained collapsed/expanded failure/read-ack case. Earlier independently attributed focused skill-send and lifecycle coverage remains applicable to unchanged source. Required CI is the broad integration gate. No migration, release or installed-service update is introduced.

## UP-05 bulk participant UI — 2026-12-11

Implemented on `codex/bulk-session-actions-ui`, based on current main at `f7f6fbc`. The existing bulk backend now has capability-gated Fresh/context menu actions, one group confirmation, eligibility/exclusion previews, exact-mode pending/result labels, and safe per-target retry. Bound/paused retries replace; unbound retries start in the selected mode. Original results remain visible through retries and are scoped to the originating request, including when another tab starts a different bulk operation.

Focused author checks and screenshot review passed; see [UP-05 implementation](UP-05-implementation.md) and the [execution checklist](../bulk-session-actions-ui/plan.md). Independent review/required CI remain outstanding. Opus was unavailable through this session's agent tools; Codex authored this slice using the existing UI patterns. No native Notes board update or live-service change is claimed.

At this checkpoint, UP-06/07 session timeline insights, UP-08–12 compaction/context occupancy/verified automatic handoff, and UP-16–18 long-history work remained separate unfinished slices. This implementation does not complete that roadmap.

## UP-06/07 explicit session lifecycle insights — 2026-12-11

Implemented on `codex/session-lifecycle-insights`, stacked on UP-05 commit `abd0871`. A dedicated private marker store records explicit lifecycle intent, activation facts and outcomes; a bounded member-safe API projects these as quiet notes at loaded message boundaries. Restart distinguishes same-session resume from recovery replacement. Context labels reflect actual public snapshot/brief inclusion, with no claim of private working-state transfer. Bulk updates group without becoming messages or unread work.

The [execution checklist and evidence](../session-lifecycle-insights/plan.md) records focused storage, host, HTTP, timeline and browser checks. Local coordination status describes only this explicit-action stage. Independent review and required CI remain outstanding; no native Notes board status or live service was changed. Opus was unavailable through this session's tools; Codex authored the UI using existing timeline patterns.

UP-08–12 compaction/context occupancy/verified automatic handoff and UP-16–18 long-history work remain unfinished. Automatic startup/wake observations are also outside this stage; the API and expanded notes state that coverage limit explicitly.
