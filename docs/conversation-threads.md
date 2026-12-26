# Conversation threads

Hover over a message or tab to its actions and select the **Start thread** speech bubble. On phones, the actions stay visible. You can also choose **Start thread** from the message menu.

The discussion opens in its own tab. Select the reply count or **Open thread** to return to it. Replies stay in the thread. Select the parent name in the thread to see the original message, author and attachments in context.

## Conversation tabs

Select a Conversation in the sidebar to resume its tabs, focused view and split. Select the highlighted Conversation again to return to its main chat. Switching conversations keeps your place and drafts. A link from Search, Activity or a notification opens the specific message or thread it points to.

To keep two conversations together, **Cmd-click** on Mac or **Ctrl-click** on Windows or Linux in the sidebar. You can also choose **Open in new tab** from the conversation menu. The sidebar highlights the Conversation whose layout you’re using. Selecting the other Conversation normally restores its own layout.

On desktop, select **Minimize sidebar** in the top left to give your tabs more space. Search, Activity and account settings remain available. Select **Expand sidebar** in the same spot to see your conversations and switch workspaces. The browser remembers this choice for each person and workspace. The phone drawer always opens in full.

When there’s room, opening a thread from its Conversation shows it beside its parent. Each pane has its own tabs. Opening another thread from the same Conversation adds it to the thread pane. If you placed an unrelated view beside the Conversation, it stays in place. Choose **Open full width** from the **Threads** menu to see just the thread.

Use **Split view** to open another tab, thread or Conversation beside the current view. You can also drag a tab onto either side of the content area. Drag tabs along a strip to reorder them or between strips to move them. Selecting an existing tab shows it in its own pane. The focused tab has a filled background and a blue icon. An outline marks the selected tab in the other pane.

Drag the divider or focus it and use the arrow keys. Enter or a double-click resets the split to equal widths. **Expand** gives a pane the whole area. **Restore split view** brings back both panes at the same widths. To return to one strip, choose **Combine panes** from a tab menu. Narrow windows show one view at a time and restore the layout when both panes fit again.

Use the down arrow in either pane or the tab count on a phone to list all open tabs by recent use. The current tab is checked. Focusing a pane moves its selected tab to the top of the list. It keeps its position on the strip. The menu can also move a tab to the other pane. On phones, the menu offers **Close current tab**.

Use Left and Right, Home or End on a tab to switch within its strip. Hold Alt and Shift with Left or Right to reorder it. Delete, a middle click or the tab’s × closes it. In a thread, Escape also closes the view. Closing a selected tab shows the most recent tab left in its pane. Closing a pane’s last tab gives the other pane the full width. Closing the last tab in a layout returns to Activity. Agents and local sessions keep running. Use **+** in local Crew to create tools or reopen running sessions for that pane’s conversation.

The browser remembers up to 24 tabs per Conversation for this session. Layouts and divider widths are saved separately for each person and Workspace. It keeps the active view, its split partner and local tools first, then the most recently used tabs. Select the pin beside **Close thread** to keep that thread available across the Workspace and in future browser sessions. Unpinning leaves the current tab open. Closing a pinned tab removes its pin. Saved chat references contain no message text. Each view checks current access before showing content.

Each Conversation keeps its own toolbar below the tabs, even in a split. Select **Threads** there to browse existing threads, or select the stacked avatars to see participants. A thread shown beside its parent shares the parent’s stack. A thread opened on its own has its own stack. On desktop the list opens over the content without resizing it. On phones it opens in a drawer. A parent Conversation and its thread share people. Each has its own agent statuses and actions under its name.

Choose **Bulk actions** beside the Conversation or thread name to manage its agents together. The menu lists the actions your role and the connected runtime support. In a split, actions apply only to the section you choose.

The **Threads** control lists all threads, their starting-message previews, reply totals, unread counts, and execution status when applicable. Thread links beneath starting messages also show reply totals. Individual messages omit the visible sequence label beside the author and timestamp; sequence identifiers remain available for links and navigation. Human-created threads display a short preview of the starting message as their title, falling back to `Thread #<message number>` when there is no text; explicit titles are preserved. It can open a thread or jump to its starting message without scrolling through history. Each starting message also keeps a separate link for every attached thread, including agent-created threads; multiple threads from the same message do not overwrite one another.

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
