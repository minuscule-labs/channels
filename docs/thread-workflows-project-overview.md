# Channels thread workflows project overview

Updated 29 November 2026 for the project lead.

Channels now supports a complete local task workflow: an agent can create a focused task thread, do the work in a separate session, return a linked result, and continue the original conversation. People can also start these tasks or manually report from any thread to the main conversation.

Normal threads and focused tasks use the same saved public conversation context. The distinction is the assignment and return workflow. This delivery reuses the existing conversation model and keeps advanced scheduling, hosted access, and optional context modes outside v1.

## Delivery status

The API and key-management UI shipped in v0.0.48. The thread additions below are included in the v0.0.49 release preparation. Existing v0.0.48 installations need a packaged update to use them; publication does not update an installation. See the [v0.0.49 release overview](releases/v0.0.49.md).

| Delivery | Status |
| --- | --- |
| Manual Report to main | Merged in [Channels PR 123](https://github.com/minuscule-labs/channels/pull/123) |
| Native focused task execution and return | Merged in [Channels PR 124](https://github.com/minuscule-labs/channels/pull/124) |
| Normal thread context as the focused task default | Merged in [Channels PR 125](https://github.com/minuscule-labs/channels/pull/125) |
| Runtime support for the native tool | Merged in [Runtime PR 35](https://github.com/minuscule-labs/runtime/pull/35) and pinned by Channels |

Native agent delegation currently works with newly started or explicitly replaced owned Pi main sessions. Existing sessions are not automatically replaced to install the tool. The human task UI can use an eligible agent whose Runtime supports managed task execution.

## What users can do

| Workflow | Typical use | What comes back to main |
| --- | --- | --- |
| Normal discussion thread | “Explain this decision in more detail.” | A person can use Report to main when useful. |
| Agent initiated focused task | “Test this permissions change, report the checks and limits, then continue.” | A linked result and a tool response that lets the original main agent continue. |
| Human initiated focused task | Start a defined task from a message’s Focused task action and choose an eligible agent. | A linked result for review, without waking the main agent. |
| Manual Report to main | Share a finding from a normal thread or add a human summary of task work. | An editable, human-authored summary with a link to the source thread. |

Opening a normal thread does not start an agent. Sending an addressed message can start an eligible thread agent under the existing Start permissions. Explicitly stopped or uncertain sessions still need the existing participant controls.

## Context follows the normal thread default

At first creation, both thread types save the selected parent message and recent public messages from the main conversation. The snapshot includes up to 20 messages within a nominal 16,000-character body budget; the selected root message is retained in full even if it exceeds that budget. Messages posted after the root but before thread creation may be included.

The snapshot stays fixed. Reopening a thread, retrying task creation, or continuing the main conversation does not refresh it. Each thread uses its own agent session; private main-session memory, private tool history, and sibling thread discussions are not copied.

Focused tasks also receive an explicit brief: objective, constraints, selected decisions, acceptance criteria, and artifact references. They retain configured persona, published workspace/channel instructions, and working-folder guidance.

There is no new brief-only setting in v1. A comment beside task creation records where a future creation-time opt-out could be added if actual usage demonstrates a need. Existing saved snapshots remain unchanged.

## Agent task workflow

```mermaid
sequenceDiagram
    participant Main as Main agent
    participant Channels as Channels
    participant Child as Child session
    participant Store as Database
    Main->>Channels: Delegate a task with an explicit brief
    Channels->>Channels: Check session, permissions, policy and capacity
    Channels->>Store: Save child thread, public context and retry identity
    Channels->>Child: Run with saved context and brief
    Child-->>Channels: Result with checks, evidence and limits
    Channels->>Store: Retain result, then publish linked report
    Channels-->>Main: Return the saved result
    Note over Main: Original session continues
```

A result records passed, failed, blocked, or cancelled; a summary; the revision or workspace state tested; checks actually performed; artifact references; and limits. Finishing a turn does not itself count as passing. Malformed output becomes Blocked and remains available in the child for review.

A human-started task follows the same child execution and reporting path, but has no waiting main-agent call to continue.

## Manual reporting and closing

Manual reporting is available from each thread message’s actions menu, which pre-fills the draft with that message’s text. The same menu offers Copy thread link. The person reviews or edits it, then posts it to main. Channels adds the source link and attributes the report to that person. It does not copy the full transcript or image attachments. An intentional mention can request follow-up from an already running agent; reporting does not start or resume one.

Both task creation and manual reporting preserve the original request for safe retry after a lost response, including across browser reloads. Users should use the original retry action when the outcome is uncertain rather than submit a new request.

```mermaid
flowchart LR
    A[Task running] --> B[Result available]
    B --> C[Review child and report]
    C --> D[Human closes task when agents are idle or stopped]
    D --> E[Open task slot released]
```

Completion and Close are separate. A completed task stays available for review and still occupies an agent-created task slot until a human closes it. Close rejects active or queued work; any additional agents in the task must be stopped first. Closing the thread side panel is only a UI action and does not close the task.

## System and code areas

The feature extends the existing application layers. Most coordination sits in Control, while Core and storage own the durable collaboration records.

| System area | Responsibility | Main code areas |
| --- | --- | --- |
| Web application | Task brief form, delegation policy, task status, results, Close, manual report drafts and retry controls | `packages/web/src/components/`: `conversation-page.tsx`, `focused-task-dialog.tsx`, `thread-report-dialog.tsx`; `packages/web/src/lib/thread-reports.ts` |
| Core service | Shared thread context capture, brief/result rules, current permissions, task creation and report publication | `packages/core/src/`: `conversation-service.ts`, `thread-tasks.ts`, `types.ts`, `storage.ts` |
| SQLite storage | Save context and task state; prevent duplicate requests; enforce quota and commit reports together with task updates | `packages/storage-drizzle/src/`: `storage.ts`, `schema.ts`; migration `0016_focused_tasks.sql` |
| Control | Confirm the caller, start and observe the child, retain the result, return it to main, and verify safe Close | `packages/control/src/`: `agent-host.ts`, `native-thread-tools.ts`, `server.ts` |
| Relay | Associate the native call with the current conversation, agent and turn; keep parent and child delivery separate | `packages/relay/src/relay.ts` and existing binding/session infrastructure |
| Runtime | Forward the native tool invocation from an owned Pi worker through a scoped local bridge | Runtime PR 35; Channels `runtime-source.json` |
| Packaging | Include the native extension in the installed application bundle | `scripts/build-release-package.mjs` |

The native tool is `channels_delegate_task`. Channels derives the caller, parent conversation and current execution scope from the running session. The model supplies the assignment; it does not receive an administrator API key or choose arbitrary posting destinations.

## Database updates

Migration [0016_focused_tasks](../packages/storage-drizzle/drizzle/0016_focused_tasks.sql) adds four fields to the existing `conversations` table. No separate task table was introduced.

| Field | Product purpose |
| --- | --- |
| `agent_task_policy` | Whether native agents may delegate; defaults to `approval_required`. |
| `focused_task_json` | The brief, selected agent, initiator, progress, result, message references, and Close timestamp. |
| `task_request_key` | Recovers the same task when a request is retried. |
| `task_fingerprint` | Detects a changed assignment submitted under an existing request identity. |

The existing one-discussion-thread-per-parent-message rule now applies to normal discussion threads. Multiple focused tasks can attach to the same parent message, with a separate unique request identity preventing duplicate task records.

The public context uses the existing `thread_context_json` field. The brief, child output and parent report use existing message records. Changing focused tasks to the normal context default required no additional migration. Manual reporting also reuses existing messages and request deduplication.

## Permissions and v1 limits

An owner or admin must select Allowed before native agent delegation can run. The default Approval required state blocks delegation; v1 does not include an approval inbox or an approve-once flow. Allowed covers creation, execution and return without a separate confirmation for every task. Human task creation uses the current human's permissions.

V1 permits one child level and up to five open agent-created tasks per parent conversation. Ordinary discussion threads and human-created tasks do not consume those five slots. One local controller runs at most four tasks simultaneously. A native caller waits for its child; background parallel delegation is deferred.

Existing external API keys do not gain focused task execution permissions automatically. Local MCP/API access and native session delegation remain separate entry points. Hosted access, shared server workspaces and webhooks remain a separate track.

## Things to watch during rollout

- **Separate conversations still share files.** A task session does not create a worktree or sandbox. Arrange an explicit checkout/worktree when needed, and inspect the reported revision and tested state.
- **Context is a saved snapshot.** Later decisions in main are not automatically shared. Include important task requirements in the brief.
- **Uncertain execution needs review.** Recovery observes identifiable existing work and avoids automatically launching a second worker or repeating a task. Some interrupted tasks may require manual inspection or stopping before Close.
- **A result may be retained without returning to main.** Stop, archive, policy revocation or session replacement can suppress delivery. The child keeps the result; an authorized person can review it and use Report to main.
- **Artifacts are references.** This delivery adds no new artifact storage service. Reports link to evidence; they do not automatically upload, download, copy attachments or grant access to it.
- **Rollout needs an application update and suitable sessions.** Merge status alone does not make the feature available in an already installed app or add the native tool to old workers.

## Verification and next delivery

The implementation and context-default follow-up passed focused backend checks, relevant type checks, and their seven required CI checks, including browser shards and packaging. Existing tests cover public snapshot inclusion, sibling/private history exclusion, saved context across retry/reopen, policy changes, one result/report, original-session continuation and Close.

A genuine Pi run using GPT-6.1-Sol verified native delegation and continuation before the context-default follow-up. The new default was checked through controlled integration and required CI. Opus and other native caller adapters are not covered by that genuine-model evidence.

The next delivery step is a packaged release following [the release process](releasing.md), including acceptance of the exact installed artifact. Focus that acceptance on delegation from a newly started Pi main session, a visible child with public background, one linked result, continuation in main, manual reporting, and safe Close. Keep brief-only context, hosted MCP, advanced recovery and background scheduling deferred until a demonstrated product need.

For implementation details, see [normal threads](conversation-threads.md), [native task behavior](native-thread-workflow.md), and [verification](verification/native-thread-workflow.md).
