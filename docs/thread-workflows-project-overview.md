# MinuCrew thread workflows project overview

Updated 29 November 2026 for the project lead.

MinuCrew now supports a complete local task workflow: an agent can create a focused task thread, do the work in a separate session, return a linked result, and continue the original conversation. People use ordinary threads and can copy a message or its link into the main conversation.

Normal threads and focused tasks use the same saved public conversation context. The distinction is the assignment and return workflow. This delivery reuses the existing conversation model and keeps advanced scheduling, hosted access, and optional context modes outside v1.

## Delivery status

The API and key-management UI shipped in v0.0.48. The agent task workflow shipped in v0.0.49. Current source simplifies human menus to Copy link, Copy message and Start/Open thread, with agent permission in Conversation settings; that UI follow-up needs a subsequent packaged update. Existing v0.0.48 installations need a packaged update to use them; publication does not update an installation. See the [v0.0.49 release overview](releases/v0.0.49.md).

| Delivery | Status |
| --- | --- |
| Native focused task execution and return | Merged in [Channels PR 124](https://github.com/minuscule-labs/channels/pull/124) |
| Normal thread context as the focused task default | Merged in [Channels PR 125](https://github.com/minuscule-labs/channels/pull/125) |
| Runtime support for the native tool | Merged in [Runtime PR 35](https://github.com/minuscule-labs/runtime/pull/35) and pinned by Channels |

Native agent delegation currently works with newly started or explicitly replaced owned Pi main sessions. Existing sessions are not automatically replaced to install the tool. Humans request delegation through the main agent; there is no separate human task-creation mode.

## What users can do

| Workflow | Typical use | What comes back to main |
| --- | --- | --- |
| Normal discussion thread | “Explain this decision in more detail.” | A person can write a summary in main and paste a source link. |
| Agent initiated focused task | “Test this permissions change, report the checks and limits, then continue.” | A linked result and a tool response that lets the original main agent continue. |
| Copy message and Copy link | Reuse message text or navigate directly to a source message, including inside a thread. | The person chooses what to summarize and share. |

Opening a normal thread does not start an agent. Sending an addressed message can start an eligible thread agent under the existing Start permissions. Explicitly stopped or uncertain sessions still need the existing participant controls.

## Context follows the normal thread default

At first creation, both thread types save the selected parent message and recent public messages from the main conversation. The snapshot includes up to 20 messages within a nominal 16,000-character body budget; the selected root message is retained in full even if it exceeds that budget. Messages posted after the root but before thread creation may be included.

The snapshot stays fixed. Reopening a thread, retrying task creation, or continuing the main conversation does not refresh it. Each thread uses its own agent session; private main-session memory, private tool history, and sibling thread discussions are not copied.

Delegated work uses the starting message for instructions, constraints, selected decisions, acceptance criteria, attachments and artifact links. Those are message content, not mandatory schema fields. Sessions retain configured persona, published workspace/conversation instructions, and working-folder guidance.

There is no separate brief form or mandatory title. Explicit titles are optional; unnamed threads use the starting-message preview. Existing saved snapshots remain unchanged.

## Agent task workflow

```mermaid
sequenceDiagram
    participant Main as Main agent
    participant Channels as MinuCrew
    participant Child as Child session
    participant Store as Database
    Main->>Channels: Delegate from the current starting message
    Channels->>Channels: Check session, permissions, policy and capacity
    Channels->>Store: Save child thread, public context and retry identity
    Channels->>Child: Run the starting message with saved context
    Child-->>Channels: Result with checks, evidence and limits
    Channels->>Store: Retain result, then publish linked report
    Channels-->>Main: Return the saved result
    Note over Main: Original session continues
```

A result is a normal message describing work, evidence and limits. It is persisted once and referenced by the execution record. Execution completion does not mean checks passed; failures reported in the message remain failures. There is no required JSON result form.

Human users create ordinary discussion threads. Agent-created task threads still show progress and results, and keep the existing Close control.

## Sharing messages and closing tasks

Every message menu offers Copy link and Copy message. Main messages also offer
Start thread, or Open thread when one exists. Copy message copies the original
text, including Markdown; attachments are not copied. Copy link opens the exact
message in its conversation/thread. Links do not grant access.

A person can summarize work in main and paste a source link. Human Focused task
and Report to main controls have been removed from the current UI. Automatic
reporting for delegated agent work remains part of the native tool workflow.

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
| Web application | Copy actions, normal thread entry, delegation permission in settings, task status/results and Close | `packages/web/src/components/`: `conversation-page.tsx`, `conversation-timeline.tsx`, `conversation-settings-page.tsx` |
| Core service | Shared thread context capture, message-backed execution rules, current permissions, task creation and report publication | `packages/core/src/`: `conversation-service.ts`, `thread-tasks.ts`, `types.ts`, `storage.ts` |
| SQLite storage | Save context and task state; prevent duplicate requests; enforce quota and commit reports together with task updates | `packages/storage-drizzle/src/`: `storage.ts`, `schema.ts`; migration `0016_focused_tasks.sql` |
| Control | Confirm the caller, start and observe the child, retain the result, return it to main, and verify safe Close | `packages/control/src/`: `agent-host.ts`, `native-thread-tools.ts`, `server.ts` |
| Relay | Associate the native call with the current conversation, agent and turn; keep parent and child delivery separate | `packages/relay/src/relay.ts` and existing binding/session infrastructure |
| Runtime | Forward the native tool invocation from an owned Pi worker through a scoped local bridge | Runtime PR 35; Channels `runtime-source.json` |
| Packaging | Include the native extension in the installed application bundle | `scripts/build-release-package.mjs` |

The native tool is `channels_delegate_task`. MinuCrew derives the caller, parent conversation and current execution scope from the running session. The starting message supplies the assignment and the model supplies a retry ID, optional same-conversation message reference and optional title; it does not receive an administrator API key or choose arbitrary posting destinations.

## Database updates

Migration [0016_focused_tasks](../packages/storage-drizzle/drizzle/0016_focused_tasks.sql) adds four fields to the existing `conversations` table. No separate task table was introduced.

| Field | Product purpose |
| --- | --- |
| `agent_task_policy` | Whether native agents may delegate; defaults to `approval_required`. |
| `focused_task_json` | Creator, selected agent, initiator, progress, input/result/report message references, and Close timestamp. |
| `task_request_key` | Recovers the same task when a request is retried. |
| `task_fingerprint` | Detects a changed assignment submitted under an existing request identity. |

The existing one-discussion-thread-per-parent-message rule now applies to normal discussion threads. Multiple focused tasks can attach to the same parent message, with a separate unique request identity preventing duplicate task records.

Public context uses `thread_context_json`. The original request remains in its starting message; child output and parent reports use normal message records. New tasks create no duplicate seed message. A one-time startup migration converts completed legacy records, retaining their historical messages and materializing metadata-only results as ordinary child messages. Unfinished or broken legacy records stop conversion for inspection. Older clients are unsupported. Saved parent sessions require explicit **New session with context** to adopt the new native declarations; reconnect never silently replaces them. See [upgrade behavior](native-thread-workflow.md#upgrade-existing-installations).

## Permissions and v1 limits

An owner or admin who actively participates in the conversation must enable agent delegation in Conversation settings before native delegation can run. The default Approval required state blocks delegation; v1 does not include an approval inbox or an approve-once flow. Allowed covers creation, execution and return without a separate confirmation for every task. Human users create ordinary threads under their existing permissions.

V1 permits one child level and up to five open agent-created tasks per parent conversation. Ordinary discussion threads and human-created tasks do not consume those five slots. One local controller runs at most four tasks simultaneously. A native caller waits for its child; background parallel delegation is deferred.

Existing external API keys do not gain focused task execution permissions automatically. Local MCP/API access and native session delegation remain separate entry points. Hosted access, shared server workspaces and webhooks remain a separate track.

## Things to watch during rollout

- **Separate conversations still share files.** A task session does not create a worktree or sandbox. Arrange an explicit checkout/worktree when needed, and inspect the reported revision and tested state.
- **Context is a saved snapshot.** Later decisions in main are not automatically shared. Include important task requirements in the starting message.
- **Uncertain execution needs review.** Recovery observes identifiable existing work and avoids automatically launching a second worker or repeating a task. Some interrupted tasks may require manual inspection or stopping before Close.
- **A result may be retained without returning to main.** Stop, archive, policy revocation or session replacement can suppress delivery. The child keeps the result; an authorized person can review it and copy a summary and source link into main.
- **Artifacts are references.** This delivery adds no new artifact storage service. Reports link to evidence; they do not automatically upload, download, copy attachments or grant access to it.
- **Rollout needs an application update and suitable sessions.** Merge status alone does not make the feature available in an already installed app or add the native tool to old workers.

## Verification and next delivery

The implementation and context-default follow-up passed focused backend checks, relevant type checks, and their seven required CI checks, including browser shards and packaging. Existing tests cover public snapshot inclusion, sibling/private history exclusion, saved context across retry/reopen, policy changes, one result/report, original-session continuation and Close.

A genuine Pi run using GPT-6.1-Sol verified native delegation and continuation before the context-default follow-up. The new default was checked through controlled integration and required CI. Opus and other native caller adapters are not covered by that genuine-model evidence.

The next delivery step is a packaged release following [the release process](releasing.md), including acceptance of the exact installed artifact. Focus that acceptance on delegation from a newly started Pi main session, a visible child with public background, one linked result, continuation in main, copying message text/links, and safe Close. Keep alternate context modes, hosted MCP, advanced recovery and background scheduling deferred until a demonstrated product need.

For implementation details, see [normal threads](conversation-threads.md), [native task behavior](native-thread-workflow.md), and [verification](verification/native-thread-workflow.md).

## Other-harness implementation update

Codex and Claude Code focused-task delegation now has isolated working-source
implementation and genuine model/task/report/continuation evidence. Both reuse the
same Channels permission and coordinator. Claude's native tool wait has an
approved maximum of about 24.9 days even when the Workspace is Indefinite; that
limit is stated in its tool description. This work is not yet in the merged
Runtime pin or an installed release. See the [plan](plans/focused-tasks-other-harnesses/plan.md)
and [verification](verification/focused-tasks-other-harnesses.md).
