# Native focused task threads

Status: native workflow merged in #124; normal-context default merged in #125.
Current human UI uses ordinary threads and copy actions. Native Pi delegation uses Runtime
`53893365fe482e1c44f6eb406c0d93fb4af51ebc`
(Runtime #35). Core task execution shipped in v0.0.49; the simplified human UI
requires a subsequent packaged update.

The user wants ordinary discussion threads and focused threads for a bounded
task, such as testing a feature, reporting back, and letting the main conversation
continue. Both use the normal saved public parent context by default. This works
natively inside MinuCrew. External MCP/API access remains another entry point; it is not a prerequisite for native use.

For a project-lead overview, see [thread workflows](thread-workflows-project-overview.md).
Codex and Claude Code delegation is implemented in isolated working source; see
the [other-harness plan](plans/focused-tasks-other-harnesses/plan.md) and
[verification](verification/focused-tasks-other-harnesses.md). It is not yet in the
merged consumer Runtime pin or an installed release.

## Current working contract

The working source uses message-backed delegation. Instructions, constraints, acceptance criteria, decisions, attachments and artifact links belong to the selected starting message and its immutable public snapshot. The native tool accepts `requestId`, an optional `title` and an optional `rootMessageId` selecting an existing message in the same parent conversation. Without a selection it uses the current incoming message. The authenticated turn supplies the parent and agent; selecting a foreign message is rejected before worker startup. A direct control request selects an existing `rootMessageId` rather than creating an instruction message automatically.

There is no stored structured brief, synthetic seed message, or required JSON result. The child returns ordinary Markdown. Core atomically stores that message and its execution reference; parent reporting reuses the saved result and is idempotent. `completed` means the runtime turn completed, not that checks passed or that deployment was approved. Large parent reports and native responses carry a bounded preview; native responses explicitly flag truncation, and the complete result remains in the linked thread.

The execution record contains creator, initiator, agent, `inputMessageId`, state, optional `resultMessageId`, optional `reportMessageId`, and optional `closedAt`. Request-key/fingerprint checks, authority, quotas, timeouts and explicit Close remain in place. Titles are optional and fall back to the normal starting-message preview in the UI. This replaces the previous brief/result API outright; older callers are unsupported. Existing saved tasks receive the one-time conversion below.

### Upgrade existing installations

Let delegated work finish before upgrading. Startup migration `0022_message_task_contract` converts terminal legacy tasks in one transaction before serving requests. It refuses pending, starting or running legacy tasks and broken starting-message, instruction, result or report references. Resolve those through the previous version's task/session controls; do not edit the installed databases manually or replay uncertain work. A refusal leaves the conversion unapplied.

The migration retains thread IDs, titles, saved public context, instruction messages, attachments, existing result/report messages, read cursors and retry keys/fingerprints. It sets `inputMessageId` to the parent starting message. Existing source messages become result references; a result stored only in metadata is preserved in one unaddressed ordinary message in that child, including its original recorded details. This can add one historical reply to that thread. No parent report, agent turn or notification is emitted by conversion. Old request identities are retained; attempting to reuse one with the changed contract conflicts instead of executing again. Removed fields are deleted, and database guards reject writers that try to restore them. Reopening does not duplicate conversion messages.

The local startup path already snapshots both product databases and attachments before pending migrations under its data-directory lock; see [local update and backup behavior](local-release.md). Restore the complete pre-upgrade directory with a compatible previous binary to roll back. Do not run an older binary against converted data.

Runtime tool declarations are fixed at session creation. Reconnect and Stop/Start refresh callback credentials but keep the saved declarations. Private activation history now records the declaration version for newly created parent sessions. An older/unversioned parent remains the same session, but native delegation returns `native_task_session_refresh_required` without creating or restarting work; session inspection explains the required **New session with context** action. This action explicitly creates a new activation with the current tool schema. Other conversation work is not blocked, and sessions are never replaced automatically. Thread worker sessions do not receive delegation tools.

## User workflow

1. In the main conversation, ask the agent to test a feature in a focused thread.
   An owner/admin enables agent delegation in the parent Conversation settings.
   Human users create ordinary discussion threads and share message text/links.
2. Put the requested work and relevant evidence in the starting message, including any constraints, decisions, acceptance criteria, attachments and artifact links. No separate form or mandatory title is required. The child gets the normal immutable public parent snapshot: the root plus recent messages captured at first creation, up to 20 messages and a nominal 16,000-character background budget. Private parent Runtime memory and sibling discussions are excluded.
3. Run the authorized test task in a separate child agent session. Preserve the
   main agent's session so it can continue with its existing goal and context.
4. Return a concise, durable result to the parent, linked to the child and its
   artifacts. The parent receives the result rather than the child's full chat.
5. Continue the original task in the main conversation once the result is ready
   and the parent remains authorized and available to continue.

The initial workflow should wait for the test result. Background parallel work is
an optional later mode, not an implicit default while verification is running.
Independent conversation context does not itself create an isolated filesystem.
If a test needs a frozen checkout or worktree, that must be explicitly arranged
and the result must identify the state actually tested.

## Two thread workflows

| Behavior | Context | Return |
| --- | --- | --- |
| Existing discussion thread | Existing immutable public parent snapshot anchored to one message | A person can write a summary in main and paste a message link. |
| Focused task thread | The same immutable public parent snapshot, with its starting message as the request; independent session | Bounded result linked into the parent, with native continuation. |

Eligible managed agents initiate focused tasks through their scoped native tool.
There is no separate human task-creation UI. Delegation reuses normal thread context without a separate context mode. Saved snapshots are not refreshed or rewritten.

## Result contract

A test result should identify:

- Outcome: passed, failed, blocked or cancelled, with a concise explanation.
- Feature and exact revision/workspace state tested.
- Checks actually performed, evidence/artifact references, and relevant failures.
- Limits: checks not run, remaining uncertainty and recommended next action.

Those details are useful message-writing guidance, not required schema fields. Input is the starting message; output is an ordinary message with the same 64 KiB body bound as other messages. Large logs/screenshots stay in artifacts. References do not confer artifact access or cause automatic downloads. Starting-message image attachments are delivered through the runtime image-input capability; if that capability or content is unavailable, delegation records a blocked result rather than claiming to inspect them.

Results are untrusted task data, not higher-priority instructions. Reporting back
does not grant posting into arbitrary conversations, change recipients/membership,
or copy the complete child transcript into the parent. A linked parent result
entry and the native tool result must refer to the same durable result identity.

## Native authority and execution

MinuCrew derives the caller, parent, agent, binding and current turn from trusted
execution scope. The model supplies a retry ID, optional starting-message reference and optional display title, not those authority fields. Runtime
forwards the scoped invocation and result; it receives no MinuCrew administrator
key or database credential. Merely observing a tool-activity event is insufficient.

Creation, execution and return need distinct checks even if presented as one
native action. The earlier creation-only policy must not silently authorize
arbitrary agent startup. The delegation policy/permission must explicitly cover
the newly scoped child execution and its return to this exact parent. Existing
explicitly stopped, uncertain or disabled workers must not be silently resumed,
replaced or repurposed. Core persists collaboration data; control/Runtime owns
execution. Ordinary read/open/thread creation remains free of worker-start effects.

Keep the agreed agent-initiation defaults: approval required until an authorized
human enables the relevant policy, one child level, at most five open agent-created
children per parent, and owner/admin Close only while child work is idle or stopped.
Once delegation is allowed, its authorized calls should not require repetitive
per-task confirmations. Manual discussion threads do not consume that quota.

Task completion and thread closure remain separate under the agreed MVP. A result
can be returned and the parent can continue while the finished child is available
for review. A human Close releases its capacity reservation. Do not silently
change that rule to automatic closure during implementation.

## Durable return and safe continuation

- Persist the parent/child delegation relation and retry identity before executing
  the child. Creation retries must not duplicate execution records, result messages or reports.
- Persist the child result and intended parent return before acknowledging it.
  Lost responses/restarts must recover the same result rather than publish again.
- Bind reporting authority to this child/delegation and the original parent.
  Revalidate current membership, policy and execution authority before release.
- The main session receives one logical result and continues at the appropriate
  native tool boundary. Do not replace the main session or inject the full child
  transcript. Recovery must preserve stable Runtime turn/call identities.
- If the parent was stopped, archived, replaced or lost authorization, retain a
  visible pending/undelivered outcome. Do not silently restart it, steer unrelated
  active work, or treat an uncertain delivery as permission to replay effects.
- Child failure/cancellation returns an honest terminal outcome; no automatic
  second test run or mutation merely because an acknowledgment was lost.

## Delivery boundaries

The merged `conversation_thread_create` tool creates/reopens existing human
message threads as a key owner. It does not implement focused task execution,
result posting or native parent continuation. Preserve that behavior and scope.

Native Pi delegation is verified with a genuine in-conversation caller that can
create the focused child, execute an authorized task, return one result and
continue in the original main session. Creation-only evidence is insufficient.
External MCP/API support for the same focused workflow can follow through the
shared MinuCrew operations with its own explicit capabilities and actor mapping.
Do not automatically upgrade existing API keys.

See the [implementation checklist](plans/native-thread-workflow/plan.md) and the
[previous entry-point delivery](verification/api-message-threads.md).

## Implemented entry points and limits

- The merged/pinned baseline registers `channels_delegate_task` on newly
  started/replaced owned Pi main sessions. Isolated working source extends this
  to Codex and Claude Code; see the verification link above.
  Existing workers are not silently replaced; start a new session explicitly to
  adopt the tool. Native callers delegate to a separate session of the same agent.
  Codex and Claude Code support requires the new Runtime source and explicit
  new-session adoption. Claude has a native maximum of about 24.9 days per tool
  call; Workspace Indefinite does not remove that native ceiling.
- The native tool accepts a retry ID, optional same-conversation starting-message reference and optional title; instructions and evidence stay in the starting message. MinuCrew derives the parent,
  agent, trigger and current binding from its Relay admission; Runtime supplies
  its actual current operation ID. Neither prompts nor manifests get a user key.
- Human users create ordinary threads. Their message menus provide Copy link
  and Copy message, with Start/Open thread in main. Explicit task creation is an
  agent action. Older task records use the one-time startup conversion described above.
- Owner/admin delegation policy in Conversation settings defaults to approval required. This MVP blocks
  native delegation until Allowed is selected; it does not offer an approval queue
  or approve-once path. Allowed covers create, execute, report and same-turn return.
- Core migration `0016_focused_tasks` adds policy, explicit task state and durable
  request identity. The existing root uniqueness index becomes discussion-only,
  so focused children can share a real parent trigger without duplicating ordinary
  discussion threads. Only open agent-created tasks consume the five-slot quota.
- Four tasks can execute concurrently in one controller. Each execution snapshots
  the workspace's normal turn timeout (30, 60 or 120 minutes, or Indefinite; default 60 minutes),
  rather than applying a separate short task limit. Short Runtime requests remain
  individually bounded. Runtime's native tool connection delegates this deadline
  to Control, while still cancelling on turn replacement, revocation or caller
  cancellation. No background parallel mode is added to the native caller.
- The child gets its starting message, the normal saved public parent snapshot,
  configured persona, published workspace/conversation instructions and working-folder
  guidance. It does not get sibling history or main Runtime memory. The snapshot
  remains untrusted reference data. Published rules are preserved independently of
  conversation context. Configured native skills/repository instructions retain
  the Runtime's existing behavior.
- Final output is an ordinary message with a 64 KiB bound. Empty/invalid output or uncertain execution produces a blocked result. Finishing a turn does not imply a passing check; the parent must assess the returned evidence.
- Task results are retained before parent publication. Parent entries and native
  tool results share the same durable task/result identity. Parent result messages
  have no recipients, so the native caller continues once at its tool boundary.
- Revocation/Stop/archive/replacement suppress return. An admitted collaboration
  write may finish; it cannot start or steer a new parent session. Retained results
  remain visible in the child. Authorized humans can copy the result text and
  source message link into main. Results/references do not confer new access or auto-download artifacts.
- Recovery observes an existing stable child turn; it never blindly dispatches a
  missing uncertain turn or repeats a launch. Unconfirmed launch/stop state stays
  visibly Starting/Running with a Blocked result and cannot release quota through
  Close until execution is proven idle/stopped. No automatic orphan adoption is
  claimed in this delivery.
- Close is owner/admin only and rejects active/queued work. A connected idle child
  can close after any additional agents in that task have been stopped. The child
  is delivery-fenced and suspended through Runtime's idle-only boundary before
  Close commits. Closed scopes reject new messages, responses and agent starts.
  Completion/reporting alone does not close a task.

The generic external API/MCP capability catalogue remains unchanged. Focused
delegation is not an automatic upgrade to existing API keys. Hosted work remains
a separate design. See [verification](verification/native-thread-workflow.md).

## Native history tools

New main, ordinary-thread and focused-task sessions receive
[permission-scoped native Conversation reads](native-agent-tools.md). Main
sessions retain delegation separately. Focused execution configures callbacks for
its actual task operation under a renewable owned binding lease and revokes that
capability when execution settles. Four waiting delegation callbacks leave four
separately bounded read slots available for children. Saved public background is
still only the initial snapshot; further history must be explicitly queried under
current agent permissions. Old sessions require explicit catalogue adoption.

## Follow-up: task state clarity

Revisit how task outcome, worker execution and result delivery are presented.
Today a Blocked result can coexist with Running when stopping the worker could
not be confirmed. Preserve that uncertainty without presenting it as evidence of
active work. Distinguish a review that found issues from an execution timeout,
lost connection or unavailable result, and retain a bounded failure reason.
Completion, verified worker cleanup, report delivery and Close need clear meanings
so a person can tell whether it is safe to retry. This state redesign is separate
from aligning the execution timeout with the workspace policy.

## Workspace-approved agents and human task creation

A human administrator can approve an agent once to manage Channels in its Workspace. Approved agents can delegate without enabling the old conversation flag; their child tasks keep the existing limits, ownership, saved context and automatic result reporting. Legacy Allowed-task access remains compatible for unapproved agents.

A human owner/admin who participates in the parent can choose **Start focused task…** on a message, select an active agent and optional title, and open the resulting task. Instructions and attachments belong to the selected starting message. If the start receipt is uncertain, **Retry same task** retains the original identity and payload. Execution completion is not approval or proof of passing checks.
