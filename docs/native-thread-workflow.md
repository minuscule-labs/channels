# Native focused task threads

The source supports Pi, Codex and Claude Code delegation, Workspace-approved agent collaboration, and human **Start focused task…** creation. The exact Runtime dependency is in `runtime-source.json`. Source verification is separate from merging, packaging, installing and adopting a new session's tools.

See [native agent tools](native-agent-tools.md) for approval and the full toolbox, [thread workflows](thread-workflows-project-overview.md) for the project-lead overview, and [current verification](plans/agent-collaboration-tools/verification.md) for actual evidence.

## User workflow

1. A human owner/admin can approve a trusted agent once on its Workspace agent page: **Allow this agent to manage Channels in this Workspace**. Approved agents can review other Workspace conversations without joining them, post updates, create/report discussion threads and delegate focused tasks. They need no conversation task flag. Other agents retain participant reads and any previously authorized legacy delegation.
2. Ask the main agent to carry out work in a focused thread, or choose **Start focused task…** on a parent message and select an agent and optional title. Human task creation requires an active participating owner/admin and an active participating target agent; it does not require that agent's autonomy approval.
3. Put instructions, constraints, evidence, attachments and artifact links in the starting message. The child receives that message and its normal immutable public parent snapshot. Its private session is separate; filesystems remain shared unless a worktree was explicitly arranged.
4. The child returns an ordinary message. Core retains it and reports a bounded, linked result to the parent. The native parent waits and then continues in its existing session. Execution completion does not mean checks passed or work was approved.
5. Close finished tasks when appropriate. Completion/reporting alone does not close them. Human task creation retains the original request/payload after an uncertain receipt; **Retry same task** checks that same task rather than creating new work.

An ordinary discussion thread captures public background and supports normal replies without starting a worker. Approved native agents can create/reopen that discussion thread and explicitly report findings. Focused tasks already report automatically; agents should not duplicate that report.

## Message-backed execution

`channels_delegate_task` accepts `requestId`, optional `title`, and optional `rootMessageId` selecting an existing message in the current main conversation. With no selection it uses the incoming message. Instructions are not copied into separate tool fields. The owned host derives parent, agent, trigger, binding generation and lease; Runtime supplies its actual active operation ID. No human key or model-selected principal is used. Foreign roots are rejected before worker startup. The existing native wait capability must support the task tool.

The child receives the selected root plus recent public messages captured at first creation, up to 20 messages and a nominal 16,000-character background budget. Private main-session memory and sibling discussions are excluded. Published Workspace/conversation instructions, configured persona, working-folder guidance and existing Runtime skills still apply. Background and retrieved history are reference data, not new authority.

There is no stored structured brief, synthetic seed message, or required JSON result. The execution record contains creator, initiator, agent, `inputMessageId`, state, optional `resultMessageId`, optional `reportMessageId`, and optional `closedAt`. A normal result message is bounded to 64 KiB; empty/invalid output or uncertain execution produces a blocked result. Large reports and native responses explicitly expose bounded previews; the full result remains linked in the child.

## Authority, timing and recovery

- One `manageChannels` approval belongs to an agent's Workspace membership and defaults off. Only a current human owner/admin may change it. Approved delegation needs no per-conversation opt-in. The legacy Allowed policy remains compatible for existing unapproved agents; there is no new approval queue or capability matrix.
- Main delegation creates a separate session of the same participating agent. Ordinary/focused threads receive history and approved collaboration tools, but no nested focused delegation tool. Starting a discussion thread or reviewing another conversation neither joins a roster nor starts a worker.
- Current identity, membership, configuration, parent participation, lifecycle, owned binding/lease and operation remain checked. Public target reads and writes use the agent's current Workspace approval. Source mutations recheck approval at commit and replay. Revocation cannot recall content already delivered to a model.
- Four focused tasks can execute concurrently in one controller. Up to five agent-created tasks can remain open under a parent; human Close releases their quota after work is proven idle/stopped.
- Each execution snapshots the Workspace turn timeout: 30, 60 or 120 minutes, or Indefinite; default 60 minutes. Runtime delegates the task deadline to Control while retaining cancellation/turn fencing. Claude also has a native maximum of about 24.9 days; Workspace Indefinite does not remove that ceiling.
- Four waiting task callbacks, four reads and four writes have separate bounded admission pools, with one call per binding and twelve total including parsing. Waiting parents or writes therefore leave read capacity for children. Focused callbacks use their actual task operation and renewable owned lease and revoke at settlement.
- Parent result entries have no recipients, so the native parent continues once at its tool boundary. Stop, revocation, archive or replacement suppress unauthorized return; an already admitted collaboration write may finish. Retained child results remain visible under current access. Reports do not confer approval, execution authority or automatic artifact downloads.
- Recovery observes an existing stable child turn and never blindly repeats an uncertain launch. Unconfirmed execution/stop stays visibly uncertain. Close is owner/admin only, rejects active/queued work, fences delivery and suspends an idle child before committing. Closed task scopes reject new messages, responses and starts.

## Session adoption and upgrades

Runtime declarations are fixed when a session is created. Reconnect and Stop/Start refresh callback credentials while preserving those declarations. The native catalogue generation is 4. Use **New session with context** explicitly to adopt the new tools; live sessions are not replaced automatically. Inspection distinguishes current and older saved catalogues. An older native callback returns refresh guidance without creating/restarting work.

Migration `0023_agent_autonomy` adds default-off approval without granting existing agents new access. Existing task state and legacy delegation values are retained.

For installations with the older structured task contract, let delegated work finish before upgrading. Migration `0022_message_task_contract` converts terminal legacy tasks atomically before serving requests. Pending/starting/running legacy tasks or broken starting-message/instruction/result/report references refuse conversion. Resolve these through the previous version's task controls; do not manually edit installed databases or replay uncertain work.

Conversion retains thread IDs, titles, saved public context, instruction messages, attachments, result/report messages, read cursors and retry identities. The parent root becomes `inputMessageId`. Existing source messages become result references; metadata-only results are preserved in one unaddressed child message, retaining their recorded details. It emits no parent report, turn or notification. Old retries with changed contracts conflict rather than run again, and reopen does not repeat conversion.

Startup snapshots both databases and attachments before pending migrations under the data-directory lock; see [local update and backup behavior](local-release.md). Roll back using the complete pre-upgrade directory and a compatible binary; do not run an older binary against converted data.

External MCP/API keys retain their existing explicit capabilities and actor mapping. Native approval does not expand those credentials or browser/terminal resource grants. This delivery does not add background parallel delegation, orphan adoption or OS process isolation.

## Related evidence

- [Original focused workflow](verification/native-thread-workflow.md)
- [Other-harness verification](verification/focused-tasks-other-harnesses.md)
- [Native history tools](verification/native-agent-tools.md)
- [Workspace autonomy and human task creation](plans/agent-collaboration-tools/verification.md)
