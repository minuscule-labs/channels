# Routines: delivery and temporary monitoring

## Scheduled messages

The [routine service](../../../packages/control/src/routines.ts) defaults to a scheduled message. Existing routines keep this behavior.

| Decision | Behavior |
| --- | --- |
| Authority | The [local routes](../../../packages/control/src/server.ts) require a browser session, not a bearer credential. The service checks active human owner/admin membership and scopes each routine to its owner. [Manage Channels](../../native-agent-tools.md#trusted-agent-autonomy) is not permission to schedule as that human. The separate [Agent API and MCP](../../agent-api-credentials.md#delegated-routines) require explicit, scoped routine permissions. |
| Destination and attribution | One new or existing top-level conversation, one participating agent. The owner sends the approved prompt addressed to the agent. Everyone who can read the conversation can see it. Editing cannot retarget it. |
| Admission | Recheck owner, membership, participants, lifecycle, current revision and agent availability. The integrated message path checks again before commit; standalone control checks before its HTTP request. Loss of access turns the schedule off. Inactive conversation, busy, muted or unavailable agent: skip this occurrence. A sleeping eligible binding may wake; never start a stopped or unbound agent. |
| Recovery | [Claim and advance together](../../../packages/relay-storage-drizzle/src/routines.ts). Check only the latest missed occurrence. A pre-claim lookup failure remains retryable. Never automatically resend an uncertain claim. A later distinct occurrence may still run. Off cannot recall an accepted prompt; Run now is a separate explicit attempt. |
| Completion and cost | `sent` means the conversation accepted a message. It is not a receipt for agent work, task success or a reply. Busy checks are not a task-level overlap lock. No per-run session isolation, silent delivery, completion tracking or routine-specific token, spend or execution timeout limit is implied. |

[Service tests](../../../packages/control/test/routines.test.ts) cover the permission boundary, claims, stop/off races, lost receipts, and manual and restart delivery through a fake managed agent. They do not use a provider or prove that a model follows a monitoring prompt.

## Background tasks

Crew uses the same schedule, ownership, expiry, delivery keys and history. A background task runs in the selected agent’s conversation session, with that agent’s tools and permissions. The scheduler keeps the prompt out of the public timeline. It can still appear in session context and routine settings. Only schedule work you would entrust to the agent directly. Turning off chat delivery does not restrict the actions its tools can take.

Each dispatched check uses a model turn even if nothing is posted. Crew runs up to four background checks at once, with one per workspace agent. If the agent is busy, Crew skips that occurrence. A message arriving during a check waits for the agent to finish. A quiet result only updates history. A report goes to the conversation under the agent’s identity with an empty recipient list. A delivery key guards against repeating the same occurrence. Turning off the schedule prevents future checks. It cannot undo work the agent has already done.

## Choose the simplest tool

1. **Existing completion signal:** use the job's notification, a focused task's [automatic report](../../native-thread-workflow.md), or a command that waits for completion. Don't poll for an event Crew already receives.
2. **Short mechanical wait:** if a process can stay attached, run a bounded script or CLI watcher with a deadline and stop on success, failure or cancellation. Example: wait for CI to finish, then ask an agent to diagnose a failure once. No agent turn per poll. Don't install a persistent background process to emulate scheduling.
3. **Temporary routine:** consider this when the session may end and repeated checks require judgment, e.g. deciding whether a stalled investigation needs human input. At a 15-minute interval, message mode can produce 96 visible prompts per day. Background checks can keep chat quiet at the same cadence.

## Human-set expiry

The optional end time must be in the future and after the first matching occurrence. The editor interprets it in the calendar zone (viewer’s local zone for elapsed intervals), without shifting it to a matching weekday. A nonexistent end time is invalid; an ambiguous new end uses the earlier instant.

The daemon excludes ended routines from due scans, checks again before claiming and rechecks the clock at final message admission. This applies to scheduled, catch-up and manual sends. An attempt canceled at admission stays in history. An accepted message or turn cannot be recalled. Ended status comes from the daemon clock on list refresh; the stored next occurrence remains a recurrence cursor, not permission to send.

An ended routine keeps its history. Extending or clearing an expired deadline leaves it Off. Reactivation requires an explicit action by the owner or a granted integration with `routine.manage`. The [service tests](../../../packages/control/test/routines.test.ts) cover the deadline boundary, restart, admission races, manual and resume attempts, deletion and migration. [Browser tests](../../../packages/web/test-browser/routines.spec.ts) exercise a deadline across a daylight-saving transition, blocked controls after expiry and explicit reactivation after extension.

## Stop on completion

Every scheduled background task can end its own schedule. After the agent verifies the goal and Crew confirms the final report was posted, Crew pauses the matching revision and records the result together. A manual run, quiet result, ordinary update or lost delivery receipt cannot signal completion. A coordinator with the scoped `routine.manage` grant can also turn off the schedule. Deletion is separate and removes run history.

## Proposal — agent drafts, human starts (not implemented)

Use the existing prompt routine and editor, not a second scheduler or workflow engine. A native agent can suggest settings in its reply but has no routine tool. Delegated external integrations are separate.

**Example:** “Watch the investigation every 15 minutes for two hours.” The agent proposes the specific task, prompt, current conversation, itself as target, first check at 10:00 and end at 12:00 local time. The owner sees at most eight scheduled opportunities (10:00–11:45), including the message attribution and visibility, before choosing to start. A restart at 12:05 sends nothing.

- **Prefilled drafts.** Only a currently approved, participating agent in a human-requested top-level conversation may propose a finite self-check there. Bind the proposal to the actual agent, workspace, conversation and source request, not IDs or credentials supplied in a prompt. No direct access to owner CRUD. Show the proposer, exact text, cadence, end and maximum scheduled attempts to the participating human owner/admin. Nothing runs until that human explicitly accepts. Revalidate scope and permission on acceptance and deduplicate retries. An unaccepted draft must not become an active routine, create a conversation or send a message.
- **Keep control simple.** Reuse Off for immediate cancellation and the existing confirmed Delete for removing the routine and history. Keep expired history until deletion; conversation messages remain. No automatic renewal, agent-managed edits, chains of monitors or self-restarting schedules. Never infer completion from `sent` or free-form reply text.

Before adding drafts, test forged destinations, duplicate acceptance, revoked approval, non-owner access and dismissal without side effects. A deadline bounds future sends, not spend or the duration of an accepted turn. Autonomous scheduling would require a separate decision on authority, attribution, quotas and cancellation.
