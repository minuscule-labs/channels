# Steering and pending messages

Status: implemented for review; required CI and release acceptance remain separate. V1 keeps the existing composer/timeline and ordinary queue, with one-shot steering and basic pending-message actions. The implementation checklist is [the steering plan](plans/steering/plan.md); detailed API decisions are in [the backend contract](plans/steering/backend-contract-draft.md).

## Send and Steer now

Send retains ordinary queued delivery. [Pending ordinary messages](conversation-message-batching.md) can be delivered together in one bounded next turn. Steer now sends guidance to one selected, working agent's exact current turn. It is an explicit action for one submission; the selected recipient stays sticky, but steering does not become a persistent composer mode.

While the selected agent is working, the composer’s split control labels its primary action Queue and exposes Steer @agent now in the dropdown. The popup contains only the actions and keyboard shortcuts when steering is available; a concise explanation appears when it is unavailable. This is a one-shot choice; it does not switch the composer into a persistent steering mode. Cmd/Ctrl+Shift+Enter invokes steering while Queue is the default. An ineligible action preserves the text and attachments and explains why it cannot proceed. Existing Cmd/Ctrl+Enter and Shift+Enter newline behavior, Tab navigation/completion, mentions and skills keep their existing roles. The steering shortcut is handled before the general Cmd/Ctrl+Enter newline handler.

The selected agent must be an active participant in the same Conversation or thread as the composer, working on a verified turn with exact-turn steering support. Unsupported or unverified adapters remain unavailable. A turn selected in the main Conversation cannot be steered from a thread, or vice versa. Mentions in steering text do not select additional recipients.

The server issues an opaque target token for the reviewed turn. It reauthorizes the actor and checks the binding generation, lease, session and stable Runtime turn before dispatch. The client must never silently replace that token after a refresh, retry, turn completion or agent restart. A changed turn requires a new review; the existing draft is retained. Private Runtime session identifiers and generations do not enter public messages or browser tokens as readable values.

## Delivery outcomes

- **Pending:** the request is being resolved. It is not permission to issue a new request.
- **Accepted:** Runtime accepted the guidance for the named turn. This does not prove the model applied it.
- **Not delivered:** the request could not be delivered to its original target. It does not fall back to queueing or a later turn.
- **Uncertain:** a side effect may have occurred but its result could not be confirmed. The request must not be automatically replayed.

Each submission has a stable request id and durable receipt. After a lost response the client looks up that receipt. Reusing the same id cannot dispatch another Runtime call; using it with a different payload conflicts. A process restart or unresolved dispatch claim does not make replay safe.

Successful steering is confirmed by the message's compact Accepted by Runtime status. The composer and message body do not repeat a success notice or explanatory helper text. Failures and unconfirmed outcomes retain their feedback and recovery actions.

Steering is not an emergency stop. An in-flight tool may finish, and completed external side effects are not undone. Existing Start/Stop controls keep their separate meaning.

## Pending message actions

An authenticated author can edit or cancel an ordinary message only while the server reports it pending and editable. Message activity, a queue count or a client-side cursor cannot establish editability. Queued appears beside the message actions icon while a message remains pending. The existing message actions menu exposes Edit and Cancel message for editable messages. Steering is offered from the composer and a separate delivery popup opened by Queued ▾ immediately left of an editable pending message’s actions icon. The main message actions menu contains no steering action, and no steering button is placed below the message body. The delivery popup offers Steer @agent for the addressed agent’s current turn, with a concise reason when conversion is unavailable. There is no separate outbox or queue reordering.

With an empty composer, unmodified Up Arrow opens the latest own editable pending message in that Conversation or thread. Text, images, attached skills and active completion menus retain their existing keyboard behavior. Save applies the edit; Cancel or Escape exits editing.

An edit changes the body at its expected revision, preserving id, sequence, creation time, recipients and attachments. Editing preserves the pre-existing composer draft. If dispatch or another revision wins the race, the UI reports the conflict and retains the edited text as a draft. Abandoning the edit leaves the original message intact and restores the composer draft. Canceling a pending message records cancellation rather than deleting Conversation history.

The internal pending-to-steering conversion contract preserves a message’s id and position, checks its expected revision and stored body, and excludes it from ordinary queued triggers. The conversion and normal dispatch compete at the same durable boundary; only one can win. The Queued delivery popup uses this conversion contract; the general message menu remains unchanged.

The server seals every message revision before admitting it into **any** Runtime context, including another recipient's context and captured thread background. An admission conflict requires rebuilding the prompt from current revisions, never dispatching a stale snapshot. Once admission begins the message remains immutable even if delivery later fails or is uncertain. Legacy messages and unverified delivery metadata remain immutable.

Canceled content is excluded from future Runtime prompts and triggers. Existing admitted or historical context is not retroactively rewritten. An edited pending message must invalidate affected views and search results without changing its queue position.

## Initial support limits

Queue is the initial default. No reusable account-scoped preference facility was established, so this work does not introduce account infrastructure or claim browser-local preferences are account-wide settings.

Fresh steering and pending-to-steering conversion with images remain unavailable until exact adapter semantics are verified. Attachments are preserved; the UI must not silently drop them to submit text alone. Ordinary image-message sending retains its existing behavior.

Authored-skill invocation messages remain ineligible for edit, cancel or conversion in this guarded slice. Their public body is validated against private invocation arguments and linkage; preserving a visible skill chip is insufficient to authorize a rewrite. Existing skill sending remains available. Supporting invocation mutations requires a coordinated private-invocation contract.

Each adapter advertises exact-turn support only after verification of its public, managed-worker and native boundaries. Legacy session-only steering is insufficient. Fixture tests do not establish genuine-provider acceptance.

The pinned Runtime implements text steering for eligible owned Codex, Pi and Claude Code workers. Pi holds later input until native steering requests finish and the native queue is verified empty; ambiguous or leftover input makes that worker unavailable pending explicit recovery. Claude Code binds guidance to its native prompt ID and delivers through same-turn tool/Stop hooks. Acceptance does not guarantee model application.

Older workers, attached Pi sessions and native producers without verified targeting remain unavailable for exact steering. Updating Channels does not replace an existing worker automatically; eligibility follows the actual running worker's capability. Existing recovery and session-replacement controls govern adoption.

## Verification

Follow [AGENTS.md](../AGENTS.md): compile affected packages and run focused storage, authorization, Relay and adapter tests. Admission and mutation tests cover durable races, multiple recipients, thread capture, migration/reopen and uncertain recovery. UI checks cover draft preservation, keyboard/menu wiring and representative eligibility/outcome states with one browser worker. Required CI supplies broad integration coverage; release and genuine-provider acceptance remain separate gates.
