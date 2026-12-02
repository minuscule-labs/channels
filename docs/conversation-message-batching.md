# Queued conversation messages

When a Relay binding begins its next ordinary turn, it captures the current conversation head and groups pending messages addressed to that participant, including intervening conversation context in order. The agent receives one prompt and gives one reply using the later updates. Message identities, authors, recipients and transcript order remain intact. Messages appended after the captured head wait for a later group; this does not interrupt or steer an active turn.

Groups use the binding's existing context count/token estimate (defaults: 20 messages and 4,000 tokens; at most 1,000 messages). Overflow stays queued. A single oversized message remains deliverable on its own, following the existing context behavior. Required inputs cannot be trimmed to make room for older history. Image metadata counts toward the estimate; existing pixel capability and aggregate limits still apply.

Before dispatch, Relay admits the selected message revisions through the existing all-or-nothing sealing boundary and reserves a private group. A concurrent edit/cancellation that wins admission causes reselection from current messages. Admitted messages remain sealed even if dispatch later fails. Cancel current settles the active group; later queued messages remain eligible.

The private record stores message IDs, sequence bounds, context limits and session/binding scope. It contains no transcript copy. Recovery reuses that group and the Runtime turn keyed by its final addressed message, even if newer messages have arrived or context settings have changed. The existing public response transaction atomically commits one response and advances through that final addressed message. Lost acknowledgements reuse the same turn and response identity. Completed groups are cleared; cursor advancement also prunes completed records.

Steering, authored Skill invocations and focused task execution retain their existing dispatch paths. A Skill or steering message ends an ordinary group. Wake policies remain in force: unaddressed peer replies are context and cannot independently wake agents. Bindings need a recoverable Runtime and group-capable private cursor store; legacy ports and custom stores without these optional methods retain sequential delivery. Built-in memory and SQLite Relay stores support grouping, with an additive SQLite migration.

The activity strip describes counts as pending messages. Counts use the existing exact/lower-bound contract. An inexact zero count adds no queue label, preserving the actual active phase and elapsed time without implying a backlog scan. The API field name `queuedTurns` is retained for compatibility.

Focused implementation and verification evidence is recorded in the [plan](plans/conversation-message-batching/plan.md). Full integration CI and release acceptance remain separate gates.
