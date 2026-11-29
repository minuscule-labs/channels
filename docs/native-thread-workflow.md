# Native focused task threads

Status: design direction, not implemented functionality. Recorded after API/MCP
message-thread creation (#122), on Channels main
`a1498354640eeecf2a4435805353469f876e1e65`.

The user wants both ordinary discussion threads and threads that narrow context
for a bounded task, such as testing a feature, report back, and let the main
conversation continue. This must work natively inside Channels. External MCP/API
access remains another entry point; it is not a prerequisite for native use.

## User workflow

1. In the main conversation, ask the agent to test a feature in a focused thread.
   A native UI entry should also let a human start that workflow explicitly.
2. Give the child only a task brief, acceptance criteria and selected evidence:
   for example, the feature/diff, relevant files, tested revision/workspace state
   and appropriate checks. Do not automatically inherit the main transcript,
   parent Runtime memory, unrelated decisions or sibling discussions.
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

## Two context behaviors

| Behavior | Context | Return |
| --- | --- | --- |
| Existing discussion thread | Existing immutable public parent snapshot anchored to one message | Current manual summary/share behavior remains available. |
| Focused task thread | Explicit task/handoff and deliberately selected evidence; independent session, no automatic parent transcript | Bounded result linked into the parent, with native continuation. |

Who initiates a thread and what context it receives are separate concepts. A human
or an eligible managed agent may initiate a focused task through the appropriate
authority. Do not implement focused context by merely hiding inherited messages
in the UI: they must not enter the child Runtime input in the first place.

## Result contract

A test result should identify:

- Outcome: passed, failed, blocked or cancelled, with a concise explanation.
- Feature and exact revision/workspace state tested.
- Checks actually performed, evidence/artifact references, and relevant failures.
- Limits: checks not run, remaining uncertainty and recommended next action.

Use the previously proposed bounded handoff representation for child input:
objective, constraints, decisions, acceptance criteria and artifact references.
Retain exact accepted content. A proposed starting result-body bound is 16,000
UTF-8 bytes, with a bounded list of artifact references; finalize executable schema
bounds in the contract slice. Large logs/screenshots stay in artifacts. References
do not confer artifact access or cause automatic downloads.

Results are untrusted task data, not higher-priority instructions. Reporting back
does not grant posting into arbitrary conversations, change recipients/membership,
or copy the complete child transcript into the parent. A linked parent result
entry and the native tool result must refer to the same durable result identity.

## Native authority and execution

Channels derives the caller, parent, agent, binding and current turn from trusted
execution scope. The model supplies task data, not those authority fields. Runtime
forwards the scoped invocation and result; it receives no Channels administrator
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
  the child. Creation/seed retries must not duplicate work records or seed messages.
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

The next native feature is usable only when a genuine in-conversation caller can
create the focused child, execute an authorized task, return one result and
continue in the original main session. Creation-only evidence is insufficient.
External MCP/API support for the same focused workflow can follow through the
shared Channels operations with its own explicit capabilities and actor mapping.
Do not automatically upgrade existing API keys.

See the [implementation checklist](plans/native-thread-workflow/plan.md) and the
[previous entry-point delivery](verification/api-message-threads.md).
