# Conversation threads

Open a Conversation from the sidebar. Choose **Start thread** from a message’s actions menu to discuss that message in a separate tab. Its reply count and **Open thread** action return to the same discussion. Replies stay in the thread. Select the parent name beside the thread title to see the original message, author and attachments in context.

## Workspace tabs

Conversations and threads share one tab strip. Each opens at full width by default. On a wide screen, use **Split view** to choose a second tab, thread or Conversation. You can also choose **Open beside** from the **Threads** menu. Click in either pane to focus it. Selecting another tab replaces the focused view while the other stays in place.

Drag the divider or focus it and use the arrow keys. Enter or a double-click resets the split to equal widths. **Single view** keeps the focused tab visible. Narrow windows show one tab at a time and restore the split when both panes fit again.

On phones and when the strip fills up, select the tab count to see open tabs in order of recent use. The current tab is checked. The **Open tabs** section in **Split view** follows the same order, leaving out the current tab. Focusing a pane moves it to the top of the list. The strip keeps its original order. On a phone, the menu also offers **Close current tab**.

Use Left and Right, Home or End on a tab to switch. Delete or the tab’s × closes it. In a thread, Escape also closes the view. Closing a view leaves agents and local sessions running. Use **+** in local Crew to create tools or reopen running sessions for the focused conversation. Closing the last tab returns to Activity.

The browser remembers up to 24 tabs per person and Workspace for this session. It keeps the active view, its split partner and local tools first, then the most recently used tabs. Pin a thread to keep it across browser sessions. Closing a pinned tab removes its pin. Saved chat references contain no message text. Each view checks current access before showing content.

A persistent **Threads** control in the Conversation header lists all threads, their starting-message previews, reply totals, unread counts, and execution status when applicable. Thread links beneath starting messages also show reply totals. Individual messages omit the visible sequence label beside the author and timestamp; sequence identifiers remain available for links and navigation. Human-created threads display a short preview of the starting message as their title, falling back to `Thread #<message number>` when there is no text; explicit titles are preserved. It can open a thread or jump to its starting message without scrolling through history. Each starting message also keeps a separate link for every attached thread, including agent-created threads; multiple threads from the same message do not overwrite one another.

Unread reply counts appear beside thread links. They use the same server read
state as Activity, stay independent of the parent's read cursor, and contribute once to the parent's sidebar badge. Zero and loading counts
have no badge; a failed read-state fetch shows one retry notice. Reading a preview
does not mark replies read.

Within each existing folder and lifecycle group, Conversations are ordered by the
latest persisted parent or child message, including your own and already-read
messages. Empty Conversations use their creation time. Folder order stays the same.

## Context and agents

Each thread has its own message stream, drafts, retry keys, and per-agent Runtime sessions. Main conversations and threads share [participant targeting](participant-targeting.md), with separate per-user browser-local selections. Opening, reading or drafting in a thread does not start agents.

An addressed browser **Send** can start eligible never-bound thread agents, using existing Start permissions:

- Explicit recipients take precedence. Multiple explicit agents can start; that message does not replace the sticky selection. Broadcast never initiates startup.
- Without explicit recipients, default to the root's active agent author. For a human-authored root, use its sole active agent recipient; otherwise leave selection/start manual.
- Each user's selected recipient remains the default for their followups. A new single mention, recipient-control choice or Reply switches it without changing the parent's selection or rewriting message text.
- The message is saved with its normal retry key before startup; the new session includes that trigger and earlier directly addressed pending questions, above public retirement floors. A failed or partially failed startup preserves the durable message and same-key retry.
- Existing bindings—including explicitly stopped, uncertain or disabled sessions—are never implicitly resumed or replaced. Use the participant controls for those actions. Ordinary members can still post messages but do not gain Start privileges.

This behavior uses the authenticated local thread-send endpoint. Direct public message API writes do not start workers. Existing Start, Stop, session-replacement, parent lifecycle and working-folder permissions still apply; parent/sibling sessions and the context snapshot remain unchanged.

For a new thread, the initial public context is captured through **first thread creation**, not just through the root message:

- Always retain the selected root and mark it as the thread's starting message for the agent.
- Include recent parent messages within a maximum of 20 messages and a nominal 16,000 message-body-character budget. The root is retained in full even if it exceeds that background budget.
- Keep the selected messages in parent sequence order.
- Persist the snapshot unchanged. Reopening the thread, delayed agent startup, or later parent/sibling discussion does not refresh it. Existing stored snapshots are not retroactively rewritten.

Ordinary with-context session launches use that public snapshot as untrusted reference data, not higher-priority instructions. **Fresh session** deliberately omits inherited background. Private parent Runtime transcripts and tool history are never cloned. Conversation isolation does not isolate the shared project filesystem.

## Inherited administration

Threads inherit the parent's current participants, lifecycle, and working-folder configuration. They cannot independently widen membership, change working folders, or reopen an archived parent. Archive the parent only when managed main/thread work is idle or stopped; an archived parent freezes thread writes and prevents agent starts. Reopen through the parent.

## Sharing messages

Use a message's actions menu to choose **Copy link** or **Copy message**. Copy
message copies its original text, including Markdown; image attachments are not
copied. Copy link opens that exact message, including its thread when applicable.
Links do not grant access to the conversation.

Main-conversation menus also offer **Start thread**, or **Open thread** when one
already exists. Human users have one thread workflow. To share a result, write a
summary in main and paste a source link; there is no separate Report to main or
human Focused task action in the current UI.

Agents can still delegate bounded work into task threads, return a linked result,
and continue in main. Workspace owners/admins who actively participate in the
parent conversation can enable this in **Conversation settings → Agent delegation**.
Delegated work uses its starting message for instructions and evidence, and returns a normal result message; no separate brief or JSON result form is required. Delegated work uses the same Threads UI. Execution progress and the human **Close thread to replies** action remain visible. Activity keeps its mention/participation rules for All and Threads. **Unread** includes all unread thread replies and ordinary Conversation messages regardless of participation. See the [native
workflow](native-thread-workflow.md).

The simplified menus and settings placement require a packaged update after
v0.0.49. Existing conversations, stored reports and task records remain unchanged;
no migration is needed for this UI change.
