# Routines in MinuCrew

**Choose an agent, write a prompt, and set a schedule.** By default, Crew creates one conversation named after the routine when you save. You can also choose an existing conversation. Every run uses the same conversation.

## Using routines

Open **Workspace Settings → Routines** in local Crew as an active human owner or admin. Each person manages their own routines.

1. Choose **Create routine**, name it, select an agent and write the prompt. The agent picker shows the observed model and effort or the saved launch settings when available. In **Message** mode, Crew posts the prompt under your name and addresses the agent. Choose **Background task** to send the instructions to the same agent without posting them in chat.
2. **New conversation** adds you and the agent. Open the conversation from the saved routine and start the agent before the first run. For an existing conversation, choose one you participate in and select a participating agent.
3. Choose a start time, repeat pattern and time zone. Optionally set **Ends** in the same zone as the start. Preview up to two future runs. New routines default to **On**, starting in 10 minutes and repeating every 10 minutes. A past start makes the latest missed occurrence eligible immediately. Choose **Off** before saving to start later.
4. **Off** stops scheduled sends. **On** resumes at the next future occurrence. **Run now** makes one immediate attempt even while off, leaving the switch and next scheduled time unchanged. At the end time, **Ended** replaces the switch and Run now is unavailable.
5. Each card shows when the latest attempt started and its outcome, even if newer runs from other routines fill the history. Open **Runs** for your latest 50 attempts across the workspace. Filter by routine, or choose **View runs** on a card for that routine’s latest 50 attempts. **Run now** shows a brief result and leaves you on the list. **Prompt sent** means the conversation accepted the message. Select the routine name in **Runs** to check the conversation for a response or verify an unconfirmed delivery.
6. Editing keeps the destination and switch unchanged, except that extending or clearing an expired deadline leaves the routine **Off** until you turn it back on. Renaming a routine leaves the conversation name intact. **Edit → Delete routine** removes the routine and history after confirmation. Messages stay in the conversation. Deleting a conversation also removes its routines.

## Monitor a goal

Select the participating agent that already has the context and tools for the job. The agent works in its usual Crew session. The prompt stays out of the chat timeline, but the agent can remember it and people with access to the routine can read it.

Give the agent a clear goal. For example, “Check the release build. Flag any new blocker. When the release is published, post the release link and stop monitoring.” The scheduled agent can stop its own routine by confirming completion. Crew switches the schedule off after the final report is posted and keeps the history. An authorized coordinator can also turn the routine off. Set **Ends** to bound the monitoring period even if the goal is never met.

In **Runs**, **Running** indicates an outstanding check. **No update** means it finished quietly. **Update posted** means Crew published a report. Check the switch to see whether monitoring has stopped. A skipped or failed run gives no assurance about the goal.

## Delivery

The [local daemon](../../../packages/control/src/daemon.ts) checks on startup and every 15 seconds, one pass at a time. It can run with the browser closed. The [routine service](../../../packages/control/src/routines.ts) processes only the newest due occurrence and sends visible messages through the [conversation message path](../../../packages/core/src/conversation-service.ts).

- Crew checks the owner's current access, both participants, conversation state and [agent availability](../../agent-idle-sleep.md). A sleeping agent can wake for a direct message. A routine never starts a stopped or unbound agent.
- Busy, muted or unavailable agents and snoozed or settled conversations skip that occurrence. Loss of access turns the routine off. Turning off cannot recall a message already sent.
- The integrated app repeats these checks before the message commits. The standalone control CLI can send scheduled messages. Background tasks require the integrated app so Crew can recheck access as it posts a report.
- Existing dry-run routines upgrade to **Off**. Review the prompt and destination before turning one on. Existing playbook and workflow drafts keep their type and text and cannot run.

## Execution policy and temporary monitoring

See the [execution contract and agent-created routine proposal](execution-policy.md). Human-owned routines may have a fixed deadline. Coordinators can create and manage schedules using [explicit, scoped routine grants](../../agent-api-credentials.md#delegated-routines) through the Agent API and MCP. Use an existing completion signal or a short bounded script for a mechanical check. Reserve a routine for repeated judgment or monitoring that must survive a restart.

## Workflows

Build workflows separately. Once a workflow can be started on its own, a routine can schedule it by reference. The workflow owns its steps and approvals. Prompt routines can ship independently.

## First delivery tests

Use a fake agent and sample data. The [scheduler test](../../../packages/control/test/routines.test.ts) uses one agent in two conversations and sample schedules that overlap on Tuesday and Thursday.

| Routine | Sample schedule | Example prompt behavior |
| --- | --- | --- |
| Health log | Daily | In an existing conversation, ask for today's check-in only if it is missing. An existing entry should prevent a second reminder. |
| Workouts | Tuesday and Thursday | Reuse the dedicated conversation to show the planned workout. Wednesday should produce no workout prompt. |

Tests verify separate histories, recipients, timing and duplicate suppression. A fake managed agent also receives a manual prompt while the schedule is off and, in a separate test, the latest missed scheduled prompt after restart without a browser. Manage Channels alone cannot create or operate a human’s routines. The agent handles the check-in and workout instructions.

## Another use case

A workspace owner schedules Foreman to check for stalled work every 15 minutes. Foreman can flag a blocker and decide whether to open a thread on a parent message. This uses the existing [Manage Channels permission](../../native-agent-tools.md#trusted-agent-autonomy). A routine grants no extra permissions and opens no threads itself.

## Schedule preview

The editor and local daemon share [Crew’s recurrence adapter](../../../packages/control/src/routine-calendar.ts). Only the daemon checks for due work. The adapter validates a small RRULE subset before calling the pinned `rrule-temporal@2.3.2` library. Its types do not cross the adapter boundary. See the [library evaluation](rrule-evaluation.md) and [calendar tests](../../../packages/control/test/routine-calendar.test.ts).

The local API uses `rrule`, `tzid` and `firstDueAtMs` (the first matching instant, in epoch milliseconds). Optional `endsAtMs` is a separate, exclusive delivery deadline, not an RRULE `UNTIL`: it also blocks late catch-up. On edit, omission preserves the deadline and `null` clears it. The editor generates these fields and restricts the rule to the patterns below.

| Repeat | Stored rule | Timing |
| --- | --- | --- |
| Interval | `FREQ=MINUTELY;INTERVAL=1440` | Exactly 24 hours, UTC anchor; any positive whole minute interval is supported within timestamp limits. |
| Daily | `FREQ=DAILY` | Same wall time in the selected IANA zone. |
| Weekdays | `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR` | Monday through Friday. |
| Weekly | e.g. `FREQ=WEEKLY;BYDAY=TU,FR` | One or more selected days, ordered Monday through Sunday. |
| Monthly | `FREQ=MONTHLY` | Day of the starting month, skipping months without that date. |

Calendar starts use minute precision and local years 1970–9998. The editor aligns a weekly start to the first selected day. The service requires a matching anchor. A nonexistent initial time is invalid. Later DST gaps are skipped, and a repeated local time occurs only once, at its earlier instant. The preview uses the schedule zone. The list and history show actual instants in the viewer’s zone.

[Elapsed intervals](../../../packages/control/src/routine-schedule.ts) retain constant-time arithmetic and [precision tests](../../../packages/control/test/routine-schedule.test.ts). Calendar lookups retain the original anchor and calculate the newest due and next future occurrence. For exact skipped counts only, the daemon counts outstanding calendar occurrences in windows of at most 366 days, not from the beginning of the routine. The count costs more after long downtime. The editor preview skips this count.

Example: first due 09:00 UTC, interval 15 minutes, same day. The focused tests cover these cases without starting a service.

| Observed | Last processed | Due | Older skipped | Next |
| --- | --- | --- | ---: | --- |
| 08:59 | — | — | 0 | 09:00 |
| 09:00 | — | 09:00 | 0 | 09:15 |
| 09:00 | 09:00 | — | 0 | 09:15 |
| 10:07 | 09:00 | 10:00 | 3 | 10:15 |
| 10:07 | 10:00 | — | 0 | 10:15 |
| 09:55 after clock rollback | 10:00 | — | 0 | 10:15 |

## Persistence and recovery

The [editor](../../../packages/web/src/components/routine-editor.tsx) creates the conversation first, then saves the routine with its ID. If the second step fails, retry in the editor to reuse the conversation. If you close the editor instead, you can choose that conversation when you start again.

The [storage adapter](../../../packages/relay-storage-drizzle/src/routines.ts) records a claim and advances the cursor in one SQLite batch before sending. Each scheduled delivery uses the routine ID, revision and due instant as its idempotency key. Manual runs use a separate request ID. A failed lookup before the claim leaves the occurrence due. A crash or lost receipt after the claim leaves an unconfirmed outcome and Crew will not resend automatically.

- [Migration 0036](../../../packages/relay-storage-drizzle/drizzle/0036_routines.sql) stores definitions and history in the private Relay database.
- [Migration 0037](../../../packages/relay-storage-drizzle/drizzle/0037_routine_recurrence.sql) converts minute intervals to UTC RRULEs while preserving their timing.
- [Migration 0038](../../../packages/relay-storage-drizzle/drizzle/0038_routine_delivery.sql) turns old schedules off, preserves dry-run history and adds unique delivery keys. Update the local app and daemon together.
- [Migration 0039](../../../packages/relay-storage-drizzle/drizzle/0039_routine_expiry.sql) adds a nullable end time. Existing schedules keep their switch, timing and history with no deadline.
- [Migration 0040](../../../packages/relay-storage-drizzle/drizzle/0040_routine_delegation.sql) stores an optional integration ID and required capability, not the key secret. Existing routines remain human-authorized.
- [Migration 0041](../../../packages/relay-storage-drizzle/drizzle/0041_background_routines.sql) keeps existing schedules in message mode and preserves past runs.

## Focused verification

From the worktree root, run the following checks. The [service tests](../../../packages/control/test/routines.test.ts) use temporary databases. The [browser tests](../../../packages/web/test-browser/routines-background.spec.ts) use simulated model responses.

```sh
pnpm exec tsc -b packages/control
node --test packages/relay/dist/test/private-turn.test.js packages/control/dist/test/routine-background.test.js
node --test packages/control/dist/test/routine-schedule.test.js packages/control/dist/test/routine-calendar.test.js packages/control/dist/test/routines.test.js packages/control/dist/test/agent-routines.test.js
node --test --test-name-pattern="HTML page navigations" packages/core/dist/test/browser-urls.test.js
pnpm web:check
pnpm web:test:browser routines.spec.ts routines-background.spec.ts
```
