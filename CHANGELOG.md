# Changelog

## Unreleased

## 0.0.75

See [Private routine checks and conversation activity](docs/releases/v0.0.75.md).

- Run new and existing routines privately in the selected agent’s session. Keep earlier messages and run history.
- Start configured agents on the first eligible check. Confirm when adding an agent to a conversation.
- Find routines in the sidebar, expand quiet or skipped checks and open published reports from run history.

## 0.0.74

See [Shared terminals for local conversations](docs/releases/v0.0.74.md).

- Ask a local conversation agent to open a new terminal, run commands and read results after you approve access.
- Take control to answer a prompt, then release control so the agent can continue in the same shell. Stop sharing to end agent access while keeping the terminal running.
- Limit sharing to the approved agent session and human conversation turns. Background checks, routine messages, threads and focused tasks cannot use the shared terminal tool.

## 0.0.73

See [Background routines and last-run status](docs/releases/v0.0.73.md).

- Monitor a goal in the agent’s existing session. Keep routine prompts out of chat and pause the schedule after the agent posts a verified completion report.
- Show the last attempt and outcome on each routine card, and show model and effort when choosing an agent.
- Default new routines to a 10-minute interval. Preserve existing message schedules and history.
- Support background mode through the Agent API and MCP using existing routine permissions.
- Simplify conversation actions and improve keyboard focus in the routine editor.

## 0.0.72

See [Native tool IDs, routines and agent recovery](docs/releases/v0.0.72.md). Includes the improvements prepared for the unpublished 0.0.70 and 0.0.71 drafts; their existing tags and assets are unchanged.

- Accept compact conversation and thread IDs copied from browser URLs in native agent tools, alongside canonical IDs. Preserve existing permission checks, cross-workspace isolation and write-retry safeguards.
- Open Routines directly below Activity in local Crew. Both stay visible as you scroll through conversations.
- Choose **Create routine…** from a conversation’s menu, then search by conversation or folder name and select a destination with the keyboard. Saving keeps you in the current view.
- Reconnect queued work after disconnection or sleep without replacing its session or replaying accepted turns. Preserve intentional Stop and require positive confirmation before automatic Claude idle wake.
- Show safe Claude Code, Codex and Pi sign-in guidance without automatically resending failed requests. Correct Pi terminal failure reporting and image guidance, and avoid stale Claude authentication classification after native retries.
- Keep bounded Claude startup preparation and intentional harness skill selections without enabling unselected plugins.

## 0.0.71

See [Routines, agent recovery and sign-in guidance](docs/releases/v0.0.71.md). Includes the improvements prepared for the unpublished 0.0.70 draft.

- Open Routines directly below Activity in local Crew. Both stay visible as you scroll through conversations.
- Choose **Create routine…** from a conversation’s menu to start with that conversation selected. Saving keeps you in the current view.
- Search by conversation or folder name, choose a result with the keyboard, or select **New conversation**.
- Reconnect queued work after disconnection or sleep without replacing its session or replaying accepted turns. Preserve intentional Stop and require positive confirmation before automatic Claude idle wake.
- Show safe Claude Code, Codex and Pi sign-in guidance without automatically resending failed requests. Correct Pi terminal failure reporting and image guidance, and avoid stale Claude authentication classification after native retries.
- Keep bounded Claude startup preparation and intentional harness skill selections without enabling unselected plugins.

## 0.0.70

See [Agent recovery and sign-in guidance](docs/releases/v0.0.70.md).

- Reconnect queued work after disconnection, agent idle sleep or computer sleep while retaining the existing session. Preserve intentional Stop and never replay an accepted turn automatically.
- Show safe Claude Code, Codex and Pi sign-in guidance for confirmed provider authentication failures. Keep failed requests retained; signing in does not silently resend them.
- Correct Pi failure reporting after intermediate tool output, preserve authentication guidance for image requests and avoid stale Claude authentication classification after native retries.
- Bound Claude startup preparation separately from normal turn execution, and require positive confirmation before automatically waking an intentionally idle-suspended Claude session.
- Preserve harness defaults, explicit skill selections and unavailable saved skill IDs without enabling unselected plugins.

## 0.0.69

See [Routine expiry and integration access](docs/releases/v0.0.69.md).

- Set an optional end time for a routine. After it ends, Crew keeps its history and blocks scheduled, catch-up and manual sends.
- Grant trusted integrations separate access to read, create or manage routines through the local Agent API and MCP. Existing keys gain no permissions.
- Prompts sent through an integration show its public name. Crew checks the integration’s permission again before delivery.

## 0.0.68

See [Conversation layouts](docs/releases/v0.0.68.md).

- Select a conversation in the sidebar to resume its own tabs, split and focused view. Switching conversations keeps drafts, reading positions and running tools in place.
- Cmd-click on Mac or Ctrl-click on Windows or Linux to open another conversation in the current layout. You can also choose **Open in new tab** from the conversation menu.
- Pin a thread to keep it available across conversations in the same workspace.

## 0.0.67

See [Scheduled routines](docs/releases/v0.0.67.md).

- Schedule recurring prompts for an agent from **Workspace Settings → Routines** in local Crew. Reuse a conversation or let Crew create one for the routine.
- Turn a schedule on or off, or choose **Run now** for a single attempt without changing the schedule.
- Open **Runs** to see recent deliveries and skipped attempts. Filter by routine and follow the link to the conversation for the agent’s reply.

## 0.0.66

See [Split panes and workspace navigation](docs/releases/v0.0.66.md).

- Give each pane its own tabs. Drag a tab to split the workspace, move it between panes or reorder it. Open a thread beside its parent when space allows.
- Minimize the sidebar, open participants from the avatar stack and manage agents from the conversation or thread toolbar.
- See the destination of each draft, start threads directly from messages and scan more results in Activity and Search.

## 0.0.65

See [Workspace tabs and hosted updates](docs/releases/v0.0.65.md).

- Open conversations and threads in their own Workspace tabs. Use **Split view** to read two side by side, resize the panes, and switch tabs without losing drafts or reading positions.
- Jump from a thread to its parent in one click. The tab menu lists recently used tabs first.
- Run the hosted pilot with separate team accounts and dedicated storage. Compatible hosts can now install or stage the verified release package without compiling Crew on the server.

## 0.0.64

See [Restore harness skill defaults](docs/releases/v0.0.64.md).

- Restore Claude Code or Codex defaults directly from a missing-skills warning, or select the current Pi skills. Only the harness selection is saved.
- Review assigned Conversations after restoring skills. Failed starts can offer a separate, confirmed new session with context. Saving a profile never starts or replaces a session.

## 0.0.63

See [Claude Code skill selection and session recovery](docs/releases/v0.0.63.md).

- Let new Claude Code agents use native skill defaults without saving a fixed list. Existing selections stay unchanged unless you edit them.
- Distinguish missing selected skills from failed discovery in startup and first-turn diagnostics.

## 0.0.62

See [Desktop notification fixes and message previews](docs/releases/v0.0.62.md).

- Keep open Conversations and threads subscribed past five minutes in hidden tabs when desktop notifications are enabled and permitted. Visible panes retain priority.
- Show the sender, activity type, Workspace and Conversation in banners when available. Include the parent Conversation for thread replies.
- Add **Show message previews** for up to 140 characters of message text. Previews are off by default.
- Add **Test notification** to check banner delivery without sending a message.

## 0.0.61

Release overview: [Session controls, lifecycle updates and desktop notifications](docs/releases/v0.0.61.md).

- Add **Fresh sessions** and **New sessions with context** to Participants. Preview affected agents, confirm once and retry individual failures in the original mode.
- Show expandable **Session update** notes for explicit lifecycle actions in Conversations and threads. Group bulk results without adding messages or unread counts.
- Distinguish confirmed **Sleeping** and **Waking…** states on participant cards and in Details. Keep existing sleep and wake policies.
- Use one **Accepted by Runtime** status for successful steering. Preserve failure and recovery feedback.
- Add private Relay migration `0032_session_lifecycle_markers`. The public schema and Runtime pin are unchanged from 0.0.60.
- Add opt-in desktop notification banners in Workspace Settings, independently of sound. Coordinate delivery across browser tabs, suppress messages in the active reading pane, and open the exact Conversation or thread reply when clicked. Banners hide message text and require MinuCrew to remain open with a live subscription.

## 0.0.60

Release overview: [Reliable service lifecycle and optional agent autonomy](docs/releases/v0.0.60.md).

- Keep `open` and `start` from reloading an already running service when the calling shell has a different PATH. Preserve the service PID and launch definition; adopt definition changes on an explicit restart or after stopping.
- Exit the service host after its awaited cleanup even when adapter consumers retain referenced connections. Preserve independent managed workers and successful explicit stop when SIGINT/SIGTERM arrives during a supervised restart.
- Add retained-consumer and concurrent-restart regressions alongside the existing real CLI shutdown, marker cleanup and data-lock checks.
- Include the merged trusted agent autonomy update: human owners/admins can approve a Workspace agent to review public Workspace conversations and post, create/report threads and run focused tasks as itself. Existing agents are unapproved by default; existing participant reads and legacy delegation remain compatible.
- Add **Start focused task…** on messages and public migration `0023_agent_autonomy`, which adds the default-false approval field. Pin Runtime `65815a2a28526dc53378b12c13c89c3c598b0062`. Existing sessions retain their saved tool catalogue; use explicit New session with context to adopt the expanded tools after approval.

## 0.0.59

Release overview: [Orderly service shutdown](docs/releases/v0.0.59.md).

- Close unfinished control HTTP connections during shutdown so a quiesced service can release its data directory and exit before an update or supervised restart.
- Make concurrent signal and update shutdown requests await the same cleanup before exiting. Preserve successful update-stop and supervised-restart exit statuses.
- Add real CLI regressions for blocked control requests, concurrent SIGTERM, physical process exit, readiness/installation marker cleanup and data-lock reacquisition. Document their scope separately from exact-artifact acceptance.
- Keep Runtime pinned to `d5a2e10df0670e89622b033f2cfe48711bddd569` and database schemas unchanged from 0.0.58. Existing Runtime sessions retain their history and configuration.

## 0.0.58

Release overview: [Native conversation tools and clearer activity](docs/releases/v0.0.58.md).

- Give newly created owned Pi, Codex and Claude Code sessions permission-scoped Conversation discovery, message search, chronological history, thread listing and safe status inspection. Reads require current participation in the invoking Workspace, revalidate access on repeated calls and preserve delegation's separate policy.
- Preserve existing sessions and their saved tool declarations. Use explicit New session with context to adopt the new native tools; updating does not replace live sessions automatically or expand external API/MCP key grants.
- Show a working indicator beside sidebar Conversations, including work in their threads. Refresh one Workspace summary every five seconds without starting agents or probing Runtime; retain accessible Conversation link names and respect reduced motion.
- Use the system font stack, lighter pane titles and author names, roomier message line spacing and compact sidebar labels while preserving unread emphasis and row click targets.
- Pin Runtime `d5a2e10df0670e89622b033f2cfe48711bddd569` for the bounded native tool catalogue and permission-sensitive read replay. Database schemas are unchanged from 0.0.57.

## 0.0.57

Release overview: [Harness history and verification](docs/releases/v0.0.57.md).

- Include the Codex MCP sleep/resume checkpoint repair from the unpublished 0.0.56 candidate. Keep that tag and its assets unchanged.
- Preserve native Codex dynamic-tool `inputText` in public and resumed history while omitting image payloads.
- Require Pi to confirm the requested model/provider and reasoning level in native state before readiness; reject ignored or missing selections and clean up the owned process.
- Add shared tool-history, retry/conflict and live-reconnect contracts across Pi, Codex and Claude, plus future-harness admission rules and a verification guide.
- Keep database schemas unchanged from 0.0.55. Existing workers require an explicit Runtime restart to adopt the update; uncertain recovery may create a fresh session from public context while retaining old history and avoiding replay.

## 0.0.56

Release overview: [Codex sleep and resume after MCP tool results](docs/releases/v0.0.56.md).

- Fix Codex sessions becoming uncertain during idle sleep when native persistence wraps or truncates MCP results differently from live notifications. Match native tool identities and ordering, keep other output and user/assistant text exact, and preserve full saved-checkpoint verification before resume.
- Existing uncertain sessions still require owner-scoped Runtime recovery. Recovery retains old history and may create a fresh session from public Conversation context when the original cannot safely resume; no previous actions are replayed.
- Keep database schemas unchanged from 0.0.55.

## 0.0.55

Release overview: [Claude follow-ups, compact replies and orderly browser shutdown](docs/releases/v0.0.55.md).

- Include the Claude working-directory follow-up/resume fix and compact reply links from the unpublished 0.0.54 candidate, plus the shared work-tab, layout and search changes prepared for 0.0.53.
- Keep Crew in control of SIGINT/SIGTERM shutdown after managed Chromium is launched, so browser cleanup cannot exit the host before its terminal, database and installation cleanup completes.
- Preserve Runtime pin `25bfec20eec1a27b512925b2ace5de674936a4a5` and unchanged database schemas from 0.0.52. The 0.0.53 and 0.0.54 tags/assets remain unchanged as unpublished, superseded candidates.

## 0.0.54

Release overview: [Shared work tabs, compact replies and Claude follow-up turns](docs/releases/v0.0.54.md).

- Fix Claude Code agents failing on the next turn after changing their working directory, such as entering `notes/` during a UI task. Retain the original session/workspace binding while accepting native directory changes.
- Accept those directory changes in native transcripts so clean stop/resume can reopen the same session. Preserve session identity, permission, engine, model, transcript-chain and completion checks.
- Pin Runtime `25bfec20eec1a27b512925b2ace5de674936a4a5` with the fix. Database schemas are unchanged from 0.0.53. Already-failed uncertain sessions still require explicit New session with context; the update does not replay failed work.
- Restore message-level thread links to an icon and reply count (`1 reply`, `2 replies`), retaining unread badges, accessible thread names and a title tooltip. Thread titles remain available in the Threads menu and header.
- Include the browser/terminal/thread-tab, pane-layout and unified-search improvements prepared in 0.0.53. That tagged draft was superseded before public release to include this reply-link refinement.

## 0.0.53

Release overview: [Shared browser and terminal sessions, thread tabs and unified search](docs/releases/v0.0.53.md).

- Add managed Chromium tabs with private owner/Workspace/Conversation profiles, streamed pages and shared human/agent interaction. Retain App preview separately. Missing browser support reports unavailable without blocking ordinary app use.
- Add bidirectional terminal streaming, bounded replay/backpressure and explicit human/agent input ownership. Optional private tmux sessions preserve running terminals across Crew control-host recreation; closing a tab detaches and explicit Stop ends its owned session.
- Make threads peers of browser, terminal and preview tabs. Add browser-local thread pins, preserve drafts/scroll across tab switches and retain independent parent/thread read ownership.
- Add pointer/keyboard pane resizing, usable pane minima and narrow overlays. Align header heights, simplify titles/action menus and delivery metadata, and shrink the empty composer while retaining draft growth.
- Unify conversation-title and message search in one modal. Add title-only/message-only matching and advanced conversation sorting/grouping across all result pages, with existing scope/author/date filters and Back/refresh state.
- Move Add Workspace to Account settings and label the sidebar section Conversations. Display plain conversation titles without a decorative hash prefix.
- Keep database schemas and Runtime pin `713ad793c811d21df7e98a1eee1db35656065d8d` unchanged from 0.0.52. Chromium and tmux are separately provisioned optional host capabilities; no browser binary is bundled or downloaded by startup/update.

## 0.0.52

Release overview: [Discoverable threads and message-based delegation](docs/releases/v0.0.52.md).

- Add a persistent Threads menu for ordinary and delegated threads, with reply totals, unread badges, starting-message previews and jump links. Keep a separate link for every thread beneath its starting message.
- Use optional thread titles with starting-message previews as the default. Hide per-message sequence labels beside the author and timestamp while retaining reply totals and navigation identifiers.
- Add Activity → Unread for accessible incoming parent messages and thread replies. Preserve the existing mention/participation filters in All and Threads and independent parent/thread read state.
- Replace structured task briefs and mandatory JSON results with selected instruction messages, attachments, artifact links and ordinary result messages. Retain retry protection, permission checks, quotas, timeouts, Stop and reliable result reporting. Execution completion does not assert that checks passed.
- Add public migration `0022_message_task_contract` and private Relay migration `0031_native_task_tool_version`. Preserve terminal legacy task history and retry identities; refuse unfinished tasks or broken references before conversion. Older callers are unsupported. Existing parent sessions need explicit New session with context to adopt the changed tool schema; reconnect never silently replaces them.
- Correct upgrade-test schema rewind fixtures and browser expectations for restored reply totals. Keep Runtime pinned to `713ad793c811d21df7e98a1eee1db35656065d8d`.

## 0.0.51

Release overview: [MinuCrew work tabs, delegation and reliability](docs/releases/v0.0.51.md).

- Rename product labels to MinuCrew and Conversations; use compact browser links while retaining existing stored IDs and legacy bookmarks. Package, CLI and data-directory names remain compatible.
- Add local terminal tabs and isolated loopback or remote HTTPS previews alongside a Conversation. Closing a terminal tab detaches; explicit Stop ends its owned processes. Missing native support reports unavailable without blocking the app.
- Enable native focused-task delegation for eligible new Codex and Claude Code sessions and fix Stop for running focused tasks. Extend reviewed exact-turn text steering to eligible owned Pi and Claude workers alongside Codex.
- Batch queued ordinary messages into bounded, recoverable turns with durable admission and uncertainty handling. Keep the active-turn phase clear when pending counts are unverified.
- Add owner/admin permanent Conversation deletion with exact-name confirmation, child-thread cleanup, durable recovery and conservative managed-session ownership checks. Require explicit terminal Stop before deletion.
- Improve workspace navigation ordering and Retry, unread synchronization feedback and parent/thread explanations, failure-notice grouping, visible-end read acknowledgements, optional browser storage and successful skill-send cleanup. Add backend bulk Fresh/context session operations; their new bulk-menu UI remains separate work.
- Add isolated copied-data local UI preview and stabilize service-readiness and browser fixtures under shared test load. The terminal browser flow waits for input delivery before probing its test app.
- Add public migration `0021_conversation_deletion` and private Relay migration `0030_pending_message_batches`. Pin Runtime `713ad793c811d21df7e98a1eee1db35656065d8d`. Hosted-account foundation PR #148 is excluded.

## 0.0.50

Release overview: [Search, steering and clearer agent context](docs/releases/v0.0.50.md).

- Add Workspace message search, Conversation-name lookup and In/From/When filters. Search includes thread replies, opens the exact matching message and retains filter state through Back and refresh. Backfill searchable text for existing messages on startup.
- Add explicit steering for verified active Codex turns, with reviewed turn targets, durable receipts and lookup after uncertain responses. Queue remains the default; unsupported adapters, images and authored-skill mutations remain unavailable for steering.
- Let authors edit or cancel eligible pending messages from the message menu, use Up from an empty composer to edit the latest pending message, and convert an eligible queued message through its Queued delivery popup. Seal revisions before any Runtime context admission and preserve drafts, loaded history and message identity across conflicts.
- Show observed model/effort separately from saved launch settings across agent settings, mentions and participant details. Preserve saved model choices when discovery fails, without starting a worker to inspect its profile.
- Attribute new external API/MCP threads to a stable public Agent name while retaining the authorizing human separately. Keep private key names private and existing credential permissions unchanged.
- Show aggregate thread unread counts and order Conversations by recent activity. Simplify human thread actions to discussion and copy workflows; focused task creation/reporting remains an agent workflow.
- Make focused tasks inherit the Workspace turn limit and add Indefinite turns while retaining bounded Runtime requests and cancellation. Isolate development browser-session cookies by port so installed and development apps can coexist.
- Add public migrations `0017_message_search_text` through `0020_steering_intents`, preserving existing messages and snapshots. Pin Runtime `8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340`. Stabilize the timeout-policy test with a controlled clock, accept the platform-specific steering shortcut and separate thread-pane browser checks from long-history setup.

## 0.0.49

Release overview: [Local MCP and focused task threads](docs/releases/v0.0.49.md).

- Add the local `minu-channels mcp` stdio adapter with Conversation inspection, bounded message retrieval/search and human-owned-key discussion-thread creation. Read and Create threads permissions are independent opt-ins; existing keys gain no new capabilities automatically.
- Add reviewed, human-authored Report to main from thread headers and messages, with source links and durable same-request retry after an uncertain response.
- Add native `channels_delegate_task` for newly started/replaced owned Pi main sessions, plus a human Focused task entry. Run a separate child session, retain a structured result, publish one linked report and continue the original native caller session.
- Give focused tasks the same immutable public parent context as normal threads, alongside their explicit brief. Preserve published instructions and exclude sibling/private Runtime history. Brief-only mode remains deferred with a code comment.
- Add owner/admin delegation policy, one child level, five open agent-created tasks per parent and human idle-only Close. Stop/revocation/archive/replacement retain undelivered results without silently restarting the parent or repeating uncertain work.
- Add public migrations `0015_thread_creator` and `0016_focused_tasks`, retaining existing conversation/message tables and snapshots. Pin Runtime `53893365fe482e1c44f6eb406c0d93fb4af51ebc` and include the owned-worker native extension in release bundles.
- Document workflows, code/system responsibilities, database changes and v1 rollout limits in the project-lead overview. Hosted access, background delegation, advanced recovery and automatic artifact transfer remain deferred.

## 0.0.48

Release overview: [Scoped API key management UI](docs/releases/v0.0.48.md).

- Add Workspace Settings → Integrations with a Notes-style key list and create/edit access dialog. Human owners/admins manage their own delegated status keys with explicit Conversation/thread grants, optional existing/future-thread inclusion, expiry, rotation and revocation.
- Show secrets once with copy feedback, retaining them only in transient component state. Require current-metadata review for conflicting or uncertain writes, including authentication denials after persistence; preserve concurrent access reductions when keeping edits and never automatically retry mutations.
- Load target choices on demand with bounded thread reads and retain unavailable existing grants for review. Show the actual loopback inspection URL using optional authenticated capability metadata derived from the bound listener.
- Preserve the status-only API, credential authorization, schemas, local-control protocol 25, dependency locks and Runtime pin `8239db90896b5ffdff1150bf781d4fb62e90fade`. Pending mutation intents remain live-page memory only; MCP and additional API capabilities are not included.

## 0.0.47

Release overview: [Scoped agent status API](docs/releases/v0.0.47.md).

- Add a loopback-only HTTP API for read-only Conversation and thread participant status. Scoped keys support explicit generic grants or one locked target, with optional existing/future-thread inclusion. API use needs no browser selection or active agent turn.
- Let authenticated human Workspace owners/admins manage their own delegated keys through separate administration endpoints. Store only secret digests; provide one-time secrets, revision-checked changes, 30-day default/90-day maximum expiry, immediate rotation and revocation, and current-authority checks before returning status.
- Bound inspection requests, complete rosters, Runtime probes and responses. Preserve uncertain states when a probe fails; do not return private Runtime data or change messages, agent lifecycle, recipients or read state.
- Document the seven inspection/administration operations in OpenAPI 3.1 and the provisioning guide. Integrations UI, MCP, hosted access, message retrieval and write/lifecycle operations remain outside this release.
- Add private Relay migration `0029_agent_credentials`; preserve public collaboration data, local-control protocol 25, dependency locks and Runtime pin `8239db90896b5ffdff1150bf781d4fb62e90fade`. Source development can select the clean pinned Runtime consistently through `MINU_RUNTIME_ROOT`.

## 0.0.46

Release overview: [Codex skill lists and macOS Pi stops](docs/releases/v0.0.46.md).

- Selecting every skill again on an existing Codex agent now removes its saved skill list, so Codex uses its own current skills, as for a new Codex agent. Agents saved earlier with every skill selected keep their list until a skill is unticked and ticked again. The local-control API accepts `skillIds: null` to remove a saved list.
- Pin Runtime `8239db9`: stopping or restarting an unresponsive Pi agent on macOS no longer fails with `kill EPERM` while its worker is exiting. Runtime keeps waiting until the exit is proven and never signals a worker it cannot inspect.
- Check every pull request, main build and release package by installing it and running the real pinned Pi executable against a local stand-in model: replies, selected skills, Stop and Start, restart and new Conversations with a deleted skill, reopening data and clean shutdown. No login or network model is used, and a genuine Pi response remains a release gate.

## 0.0.45

Release overview: [Unread badges in split view](docs/releases/v0.0.45.md).

- Let the parent Conversation acknowledge visible latest messages while a thread stays open when the human interacts with the parent pane. Keep the other pane's messages unread until it is activated, preserve visibility/focus/occlusion/end guards, and avoid acknowledging the parent merely by opening or navigating threads.

## 0.0.44

Release overview: [Agents keep working when skills change](docs/releases/v0.0.44.md).

- Save no skill list for a Codex agent that keeps every skill, when creating the agent or switching one to Codex. Codex then uses its own current skills, so a plugin update no longer stops that agent from starting, and skills turned off in Codex stay off. Choosing specific skills still saves exactly that list. Agents and sessions already saved with a list are unchanged.
- Start and resume Pi agents without a selected skill that has been deleted or renamed, instead of refusing. Nothing else is enabled in its place. Codex and Claude Code still refuse. Agent settings name saved skills that are not found and can remove them, Session & context lists earlier saved skills a verified running session lacks, and other settings can be saved while a skill is missing or the harness is unavailable.
- Keep chosen Codex plugin skills selected after a plugin update, where Codex reports which plugin a skill belongs to. A plugin skill saved by 0.0.43 or earlier may show as not found until it is selected again.
- Stop a Pi start from occasionally failing because its startup file was read while half-written. Pin Runtime `08e4e41aad6e6a7b064ac25a2bebd62f5e72007c`.

## 0.0.43

Release overview: [Codex setup and one access level for every harness](docs/releases/v0.0.43.md).

- Run every local agent harness with one shared full access level: new Codex sessions now use the `danger-full-access` sandbox with approvals off, matching Pi and Claude Code, so Codex can change anything the user's account can, without asking. Sessions created earlier keep the sandbox they were created with and are never widened on resume. Pin Runtime `ad45142dec82eb2b22e4052aef67fa53e58ff02a`, which also accepts plugin-qualified Codex skill names and an image in the first Codex message.
- Show fixed setup instructions in agent setup when Codex or Claude Code is not installed, Codex is not signed in, or the Claude Code version is unsupported, in addition to the existing Claude Code sign-in message. No other native error text is ever displayed.
- Show "Finished without a written reply." when an agent completes its work with an empty reply, instead of reporting the turn as failed and suggesting a retry.
- List every Codex skill in agent setup by waiting for Codex to finish loading plugin skills, and stop saying that no skills were discovered when discovery failed.

## 0.0.42

Release overview: [Workspace Activity, contextual threads and account libraries](docs/releases/v0.0.42.md).

- Add Workspace-scoped All, Mentions and Threads tabs to Activity. Group eligible replies across participants within each thread, before pagination, with a latest matching preview, author summary and unread-notification count. Keep distinct discussions separate, retain the full notification-count badge, and preserve tab/navigation state without changing read cursors or subscriptions.

- Open Activity thread notifications inside their parent Conversation, with an explicit thread/reply target, desktop panel or mobile full-screen view. Keep parent read state independent, close back to the root, and restore Activity's Workspace, loaded pages and position on Back, including after reload.
- Scope Activity and its navigation badge to the selected Workspace. Keep Workspace selection in the Activity URL/cache, filter before pagination, retain Activity when switching Workspaces, and redirect existing `/app/activity` bookmarks without changing read acknowledgement or live-connection behavior.
- Add private, human-owned account libraries for reusable agent templates, skills and Workspace presets, with immutable saved versions, explicit stale-write review and archival instead of deletion. This is not a new login or synchronization service.
- Add independent Workspace agents from account templates using an allowlisted configuration copy and a new basic membership. Do not copy credentials, elevated access, paths, conversation assignments, sessions or history; later template edits do not update existing agents.
- Select shared account skills or published Workspace skills for future session instruction snapshots, and explicitly make independent Workspace copies when customization is wanted. Preserve running/same-session snapshots and keep these procedures separate from native harness skills, tool permissions and composer invocations.
- Review and customize Workspace presets before creating fresh agents, conversation presets and defaults. Start with a human-only General Conversation and no agent sessions. Preserve a durable frozen request identity across uncertain outcomes/reload, with explicit inspection/retry and no silent duplicate creation or overwrite of later local edits.
- Add private Relay migrations `0025_account_library` through `0028_workspace_compositions`. Preserve public messages, read cursors, existing Runtime sessions, the local-control protocol version, dependency locks and Runtime pin `f111a7981b8788fc101df064e148221caca4f102`.
- Stabilize the diagnostics polling browser test by installing its clock before mount; production polling behavior is unchanged.

## 0.0.41

Release overview: [Activity inbox, durable unread state and per-agent harnesses](docs/releases/v0.0.41.md).

- Add one Activity list for incoming mentions, channel broadcasts and replies in already-participated threads, with contextual previews, exact-source links and a desktop/mobile badge counting all unread notifications rather than loaded rows or all unread messages.
- Calculate unread totals from persisted messages and store independent, monotonic human read cursors. Import valid browser read marks without rewinding server state; keep parent/thread scopes independent and exclude hidden, unfocused or covered timelines from acknowledgement.
- Restore background Activity/unread reconciliation through body-free inbox hints on the existing shared SSE connection, without subscribing to every Conversation or consuming extra slots in the 100-topic limit. Keep snapshot recovery after disconnect and polling fallback.
- Retry failed read acknowledgements after successful stream or polling reconciliation even when messages are unchanged. Keep parent Activity hashes out of nested thread views and clear the mobile navigation button from the Activity heading.
- Offer Codex through existing per-agent Runtime setup while retaining Pi as the default and preserving existing bindings. Bundle separate adapter worker resources and authenticate living Codex workers during controller restoration without silently starting or cold-resuming them.
- Start new Codex sessions with the `workspace-write` sandbox instead of read-only, allowing workspace edits and sandboxed commands. Unrestricted execution stays excluded and approvals stay off; existing sessions retain their original sandbox.
- Add Claude Code as a third per-agent harness, using the installed `claude` and its service-environment login with full native tools, harness-provided choices and image support. Bundle its adapter/worker without a native engine, report missing login, and support `--claude-code-runtime-module`. Channels does not read or store credentials.
- Fix the Pi resume/PID-publication race: wait for the controller to authorize the new worker within the existing five-second budget, retaining exact PID, owner and launch-state checks. This does not claim to resolve every Runtime recovery or native-database limitation.
- Fix Claude event-reader cancellation after garbage collection by directly cancelling the consumer's HTTP reader, without stopping its worker or increasing deadlines.
- Avoid a Codex post-start cleanup lock race that could prevent recovery from applying its fence. Actual cleanup still requires fresh locked authorization; existing process-identity and absence-proof checks remain unchanged.
- Wait through transient macOS `EPERM` after verified worker termination within the existing exit-proof budget. Require `ESRCH` to prove absence and refuse further escalation if the group remains uninspectable; keep identity checks and deadlines intact.
- Pin Runtime `f111a7981b8788fc101df064e148221caca4f102`, combining the current three-harness baseline with the Pi startup, Claude cancellation, Codex cleanup and process-group exit-proof fixes and regression tests. Add public migration `0014_human_read_cursors` and a chronological message index without rewriting messages or agent processing cursors; retain the existing local-control protocol and Runtime sleep/dispatch behavior.
- Prepare the pinned sibling Runtime in Linux/macOS CI and let both verification jobs finish independently, preserving all required checks and release gates.

## 0.0.40

Release overview: [Bounded live-update subscriptions](docs/releases/v0.0.40.md).

- Keep one shared browser SSE connection with at most 100 Conversation IDs across tabs, prioritizing viewed channels and open threads. Expire inactive subscriptions after five minutes and evict older inactive topics rather than retrying oversized subscriptions.
- Unsubscribe settled/snoozed Conversations and their threads, catch up on reopening, and notify peer tabs to refresh lifecycle state so stale exclusions cannot block Reopen. Bound long custom-snooze timers to prevent rapid polling.
- Observe background history without subscribing to every remembered Conversation. Inactive notification/unread updates may be delayed or missed; messages remain persisted and are reconciled when reopened.
- Preserve Runtime pin, database schemas, local-control protocol and dependencies. Agent sleep and message/read-cursor semantics are unchanged.

## 0.0.39

Release overview: [Shared playbooks as message attachments](docs/releases/v0.0.39.md).

- Show a Skill-name badge on new sent messages, without a visible revision suffix; retain exact source/document/revision metadata.
- Let shared playbooks use ordinary sticky/explicit recipients, human recipients, Channel-wide broadcasts and unaddressed-message wake policies. An empty recipient list is not expanded into all agents.
- Capture the selected publication at message acceptance so newly created or updated shared Skills work in existing supported sessions without resets. Historical accepted operations retain their original pinned behavior.
- Add two nullable metadata/routing columns while retaining private procedures, permission/archive checks, stable-turn fencing and duplicate-send recovery. Unsupported native skills stay hidden from the picker; agent-scoped native invocation remains deferred.

## 0.0.38

Release overview: [Current-worker integration discovery](docs/releases/v0.0.38.md).

- Show bounded, current-worker integration and tool observations in existing session diagnostics: configuration source, connection state, attributed safe failure codes, callable/registered tools and exposure. Preserve unknown and unsupported evidence rather than claiming integrations are absent.
- Add optional, owner-scoped Runtime inspection without waking agents, invoking business tools, changing credentials or reconnecting integrations. Refresh remains read-only; reconnect and configuration reload are not included.
- Pin Runtime `42be4b7a89bf10f38bb453bb9b29bb5edd6eb6b9`. Supporting Pi workers expose the shared native `get_integrations` reader and agent-facing `inspect_integrations` tool; older workers remain usable and report inspection unsupported. The separately prepared local Pi patch is not bundled or installed by this release; full native discovery requires an explicitly selected supporting worker.
- Keep existing worker executable resolution, local-control protocol, database schemas and dependencies unchanged. Required CI and exact-artifact acceptance remain release gates.

## 0.0.37

Release overview: [Shared-playbook picker](docs/releases/v0.0.37.md).

- Show only Workspace and Channel playbooks in the send picker; hide native Harness skills until explicit invocation is supported. Native skill configuration and agent use remain unchanged.
- Remove Ready/Pending/Unavailable labels from picker options, retaining source and revision, keyboard selection and existing send safeguards.
- This UI-only patch does not add legacy-session compatibility, change message routing or implement agent-scoped slash commands.

## 0.0.36

Release overview: [Simpler Skill composer](docs/releases/v0.0.36.md).

- Remove the visible Ready/Pending/Unavailable Skill indicator from the composer, without changing the Skill chip, Send eligibility or backend validation.
- Preserve existing recipient selection, immutable session/revision pins and legacy-session behavior. This UI-only patch does not enable Skills for legacy sessions or add conversation-wide Skill routing.

## 0.0.35

Release overview: [Enable supported Skill sending](docs/releases/v0.0.35.md).

- Enable the existing authored Skill-send flow by default in normal product/control-daemon startup, retaining explicit disable and all permission, recipient, session-pin and retirement checks. The lower-level service remains fail-closed without host enablement; unsupported Harness invocation stays disabled.
- Verify normal product reopen and default-enabled publication, selected-only delivery, unchanged session pins, duplicate-publication acknowledgment without an extra turn, and unauthenticated/retired-request denial. No migration, Runtime pin, protocol or frontend behavior change is included.

## 0.0.34

Release overview: [Simpler Settings and Workspace-authored guidance](docs/releases/v0.0.34.md).

- Standardize desktop/mobile Workspace Settings navigation and move Agents, Instructions, Skills and Presets into dedicated content pages. Use compact Agents/Skills tables and separate Skill editors; hide People navigation without changing authorization.
- Save Instructions and Skills atomically with immutable internal snapshots, Preview, revision-checked conflicts and archive behavior. Recheck owner/admin authority after private reads, before writes and before returning private results.
- Keep Instructions/Skills authoring in Workspace Settings. Limit Conversation settings to name, normal participants and working folders; preserve legacy channel-authored guidance, saved non-timeout advanced settings and existing session behavior. Preset instructions remain copied at creation, not live-linked.
- Simplify reusable Presets to name, participants and instructions, with confirmed revision-checked removal. Migration `0022_minimal_presets` removes obsolete model/effort/timeout overrides, participant roles and unassigned role slots from saved presets without rewriting existing Conversation snapshots/settings.
- Remove per-Conversation timeout overrides through migration `0023_workspace_only_timeouts`, fencing stale edits while preserving immutable snapshots and explicitly saved Workspace policies. Offer Workspace turn limits of 30 minutes, 1 hour and 2 hours, defaulting to 1 hour; keep idle sleep and shorter internal safety waits separate.
- Add private authored documents, session manifests, pinned invocation/link records and the nullable public invocation correlation field through Relay migrations `0018`–`0021` and Core migration `0012`. Procedure bodies remain private; existing messages and IDs are preserved.
- Add the explicit `/skills` catalog/picker and guarded invocation infrastructure without enabling production publication. Supported sessions lacking a selected publication report Pending; a new session captures current publications, while reconnect/resume retains existing pins. Unsupported Harness invocation remains disabled.
- Keep local-control protocol v25, the existing Runtime pin and the single-user, loopback-only deployment model. Retain the known Runtime recovery/native-library caveats; exact-artifact clean-account/reopen/genuine-Pi acceptance and required CI remain release gates.

## 0.0.33

Release overview: [Bounded connection cleanup and content-page settings](docs/releases/v0.0.33.md).

- Release production-proxy connections when browser consumers disconnect, propagate premature upstream failure, and dispose of fully parsed but unread responses without breaking normal HTTP completion or socket reuse.
- Make both SSE routes release subscriptions and heartbeat timers across disconnect, asynchronous setup, response failure, and shutdown. Add real-HTTP regressions, including 100 disconnect cycles per route and backpressure cancellation.
- Handle deferred libSQL cleanup unlinking an optional diagnostic sidecar between open and descriptor validation. Accept only a genuinely absent private sidecar while retaining file-safety checks and rejecting replacements or an unlinked main database.
- Isolate optional diagnostic I/O in a child process so forced timeout/shutdown during native libSQL execution cannot abort the Channels host. Preserve bounded shutdown, journal formats, private projections and existing recovery coverage. This contains the reproduced worker-termination abort, not every possible native-library or Runtime failure.
- Move Workspace and Conversation settings, people/permissions, and preset editing into content pages. Persist current Conversation roles, model/effort overrides, guidance, and timeouts separately from immutable creation snapshots; validate and prepare creation working folders before publication.
- Generate new typed resource IDs with UUIDv7 while preserving the existing prefixed 32-hex shape and acceptance of existing IDs. Add the core `uuid` dependency; message sequences remain authoritative and UUID timestamps are public.
- Add private Relay migrations `0016_conversation_settings` and `0017_creation_folder_preparation`; advance local-control protocol to v25. Keep the public database schema and Runtime pin `f0ffbfcc5f24e75174bff1919aa5cd41ce22d732` unchanged from v0.0.32.
- Skip runner jobs for draft PRs and use bundled Playwright browsers in CI; ready-for-review PRs, main commits, and releases retain their verification gates.
- Retain the known Runtime resume/PID-publication and recovery/context-reconstruction limitations. Other native Neon abort mechanisms have not been ruled out; historical ENOBUFS causality and the 24–48-hour connection soak remain unverified.

## 0.0.32

Release overview: [Conversation folders and consistent action controls](docs/releases/v0.0.32.md).

- Add flat Workspace folders with create/rename, optional creation-time filing, Move/unfile, empty/Unfiled groups, remembered collapse preferences and collapsed unread/mention totals.
- Keep folder organization separate from permissions, agent context, private Presets, source/working scopes, lifecycle and thread/session identity. Fence stale background metadata responses without reopening stable subscriptions.
- Use compact folder navigation, quick-create plus vertical popup actions, matching text sizes and aligned borderless action controls. Highlight the active Conversation rather than its folder; keep the existing Workspace selector.
- Add public migration `0011_conversation_folders`; existing Conversations become Unfiled without rewriting messages or bindings. Keep the private Relay schema, local-control protocol v24, Runtime `f0ffbfcc5f24e75174bff1919aa5cd41ce22d732` and dependencies unchanged from v0.0.31.
- Retain the known Runtime resume/PID-publication race, recovery/context-reconstruction and intermittent native Neon database-abort limitations. This release does not claim to fix them or introduce shadcn/ui.

## 0.0.31

Release overview: [Reusable Conversation presets](docs/releases/v0.0.31.md).

- Add editable Workspace presets and Exploration, Feature delivery, and Incident/debug starting points. Assign existing agents to roles, review optional Conversation model/effort defaults and guidance, then create explicitly.
- Save independent creation snapshots so later preset edits or deletion do not change existing Conversations. Apply settings to initial and replacement sessions, including threads, without modifying Workspace agent configuration.
- Recover exact preset-save and Conversation-create retries, reject stale edits, and isolate late editor responses from the currently selected draft.
- Add private Relay migration `0015_conversation_presets` for presets and creation snapshots. Keep the public Conversation schema, local-control protocol v24, Runtime `f0ffbfcc5f24e75174bff1919aa5cd41ce22d732`, and dependencies unchanged from v0.0.30.
- Retain the documented recovery/context-reconstruction and intermittent native Neon database-abort limitations. Disabled-model readiness for existing agents remains separate lifecycle work.

## 0.0.30

Release overview: [Restore mention-based agent handoffs](docs/releases/v0.0.30.md).

- Restore intentional agent-response mentions as handoffs to eligible existing sessions in the same conversation or thread. No new messaging tool is required.
- Keep each human's browser-local sticky recipient independent: incoming agent handoffs and replies never change the destination of that human's follow-ups.
- Preserve recipient wake policies, permissions, archive/retirement fences and explicit Stop. Agent handoffs do not start unbound agents or resume stopped ones; unaddressed agent replies do not wake peers, including under `all_messages`.
- Keep supplied API `to` authoritative, including `[]`; exclude code, quotations and escaped mentions from implicit routing.
- Keep Runtime `f0ffbfcc5f24e75174bff1919aa5cd41ce22d732`, protocol v24, dependencies and database schemas unchanged from v0.0.29. Existing recovery/context-reconstruction and native Neon database-abort limitations remain.

## 0.0.29

Release overview: [Simpler composer and thread-only message menus](docs/releases/v0.0.29.md).

- Remove the composer recipient dropdown without a replacement indicator or helper text. Keep attachment on the left and Send on the right in main conversations and threads.
- Remove the separate Reply action. Message popups offer only Start/Open thread; thread messages no longer show an otherwise empty actions menu.
- Keep intentional mention selection, per-human/conversation sticky follow-ups, thread defaults and Send-triggered activation. Preserve saved retry metadata, backend reply support, permissions and independent thread sessions/frozen context.
- Keep Runtime `f0ffbfcc5f24e75174bff1919aa5cd41ce22d732`, protocol v24, dependencies and database schemas unchanged from v0.0.28. Browser-login/dev-instance isolation improvements and CI/CD changes remain separate work.
- Retain the recovery/context-reconstruction and intermittent native Neon database-abort limitations disclosed in v0.0.28; this UI patch does not claim to fix them.

## 0.0.28

Release overview: [Agent recovery without installation-wide transcript scans](docs/releases/v0.0.28.md).

- Recover and inspect exact owner-scoped sessions without scanning every saved transcript. Bound full-transcript validation to four readers per Runtime module and one per path, cancel queued/active read work safely, and keep guards occupied until physical settlement.
- Make explicit Restart resume the same transcript first, then permit controlled replacement in the same Conversation only after confirmed shutdown. Retain original transcripts/history and bounded public context; ordinary Start and background recovery never automatically replace existing sessions.
- Reserve recovery with a separate durable lease, reject competing lifecycle actions, and atomically commit replacement generation/history with its no-replay cursor boundary so cleanup failures cannot replay captured commands.
- Carry forward the emergency recovery build's cancellation and exact-manifest-version package verification. Document the manual, checksum-verified upgrade path from `0.0.27-recovery.0` without resetting product data or Runtime resume material.
- Pin Runtime `f0ffbfcc5f24e75174bff1919aa5cd41ce22d732`. Keep local-control protocol v24, dependencies and database schemas unchanged.
- Accept imperfect context reconstruction for now: repeated fallback replacements of a Fresh session can narrow recovered public context while the Conversation and retained transcripts remain intact. Do not claim a fix for the previously disclosed intermittent native Neon database abort.

## 0.0.27

Release overview: [Select once and start agents on Send](docs/releases/v0.0.27.md).

- Unify per-person, browser-local recipient selection across main conversations and threads, with a visible recipient control, intentional mention switching, Reply and sticky follow-ups. Incoming messages and generated replies cannot redirect selection.
- Start eligible never-bound addressed agents on Send, including later Sends and explicit multiple recipients. Preserve saved questions, retry identity, pending work, permissions, archive restrictions and explicit Stop; never implicitly resume or replace an existing binding.
- Keep broadcasts and multiple-recipient overrides message-only without replacing the sticky selection. Broadcasts do not start idle or resume stopped agents; unclear recipients do not start the roster.
- Add the borderless message-actions menu with separate Reply and Start/Open thread actions, and remember open threads per person/channel. Opening, restoring and drafting start nobody; thread sessions and frozen context remain separate.
- Fix manual-Start/Send ordering, omitted-recipient retry inference and retained Reply intents crossing authenticated identity changes, while preserving cancellation and retirement fences.
- Make supplied API `to` authoritative, including an empty list, rather than unioning body mentions. Generated agent text is not a routing command, and unaddressed messages no longer implicitly wake a sole agent. SDK clients should submit their effective targets explicitly; see the release overview.
- Keep protocol v24, Runtime `86bd35ea846740f55e83038b3ff823d9ddd67e34`, dependencies and database schemas unchanged from v0.0.26. Presets, Copy/link actions and automatic history synchronization remain outside this release.
- Retain the previously disclosed intermittent native Neon database-abort limitation; this release does not claim to fix it or waive required CI and artifact-acceptance gates.

## 0.0.26

Release overview: [Conversation threads with isolated agent sessions](docs/releases/v0.0.26.md).

- Add one durable side-panel thread per top-level message, live reply counts and thread-local message streams, drafts and retry keys.
- Give each agent a separate thread session seeded once with bounded public parent context through first thread creation, always retaining the root. Keep the snapshot frozen across reopen, delayed startup and restart; never clone private Runtime history or automatically sync later messages.
- Inherit current parent participants, lifecycle and working folders. Keep thread Start, Stop and session controls scoped while preserving parent permissions and archive safeguards.
- Fence retired thread work across recovery, cancellation and delayed delivery, including authoritative rejection of new obsolete responses while allowing already-committed responses to be retried.
- Return results to main manually: ask for a summary, copy it and post a new message. Copy-message, Share-to-conversation and reusable presets are not included.
- Add public Conversation migration 0010 for thread relationships and frozen context. Keep local-control protocol v24, the existing Runtime pin and dependencies unchanged. Back up the complete stopped data directory before upgrading; downgrading migrated data is unsupported.

## 0.0.25

Release overview: [Durable Pi sessions without destructive recovery fallbacks](docs/releases/v0.0.25.md).

- Fix resume rejection of valid native Pi journals containing context edits, usage records or additional tree roots. Remove stale entry/role allowlists while retaining ownership, private-file, identity, bounded-read and ancestry checks.
- Remove automatic replacement when an existing session cannot be resumed. Preserve managed identity, binding generation, context policy and pending-message cursor rather than silently starting over.
- Retire and suspend replaced sessions without discarding their resume manifests. Convert older queued automatic-destroy cleanup intents to non-destructive suspend attempts and retain visible failures instead of claiming successful cleanup of missing sessions.
- Record safe, bounded resume-failure reasons and stop recommending replacement as the ordinary recovery action. Keep worker-exit confirmation, delivery fencing and explicit-stop resume protection.
- Pin Runtime `86bd35ea846740f55e83038b3ff823d9ddd67e34`. Keep local-control protocol v24 and database schemas unchanged. Previously discarded manifests are not automatically reconstructed.
- Make development checks focused by default, fix web test-name filter forwarding, consolidate redundant browser coverage and split browser CI across three isolated single-worker runners. Superseded PR checks are cancelled; release gates are unchanged.

## 0.0.24

Release overview: [Clearer agent controls and reliable manual recovery](docs/releases/v0.0.24.md).

- Add explicit managed-worker Stop and same-transcript Restart even when session status is uncertain. Fence delivery, confirm exact-owner process exit and prevent delayed automatic wake after manual stop; unconfirmed shutdown never authorizes a replacement worker.
- Keep participant menus compact with Agent, New session and Inspect submenus, keyboard/touch navigation, collision-safe flyouts and red destructive actions. Stop agent now selects full worker shutdown; the legacy delivery-only action is labelled Pause agent and is not duplicated beside it.
- Move notification sound preferences from the sidebar into a dedicated Notifications section in Workspace Settings, preserving browser/identity scope and non-admin access. Make message links blue in light and dark themes without recoloring navigation.
- Pin Runtime `86f81102db9ddacade58009d040a95253188992b`, including bounded startup extension diagnostics and the stabilized startup-timeout test fixture. Advance local-control protocol to v24 without an authoritative database migration.

## 0.0.23

Release overview: [Inherit Pi integrations without extra controls](docs/releases/v0.0.23.md).

- Remove Runtime's blanket `--no-extensions` launch flag so capability discovery and newly launched/resumed Pi workers use Pi's configured extensions, built-in integrations and MCP servers.
- Keep integration configuration in Pi, including codemode activation; do not restore `pi-runtime.json`, `--pi-config` or per-agent integration controls. Skills selection and inherited service-environment behavior remain unchanged.
- Pin Runtime `7bd8a689dec0776d0b1fd5642d1a97353c9b251b`. Document trusted executable integrations, project-local configuration approval and worker replacement requirements. No database migration or local-control protocol change is added.

## 0.0.22

Release overview: [Simpler API workflows without extension configuration](docs/releases/v0.0.22.md).

- Remove explicit Pi extension loading, including `pi-runtime.json` and `--pi-config`. Existing extension configuration files are no longer read and are not deleted; removed CLI overrides are rejected.
- Pin Runtime's extension-removal commit `815f1fa3f9c73d573ce69d2c11142c70b3f40ffc`. Automatic extension discovery stays disabled; Skills, inherited environment handling, managed sessions, image input and diagnostics are preserved.
- Keep custom API workflows independent of native extensions. This does not provision service credentials, authorize automatic API fallback, add secret storage, or change database schemas/local-control protocol.

## 0.0.21

Release overview: [Stable text selection and quieter polling](docs/releases/v0.0.21.md).

- Preserve message Markdown DOM nodes through status refreshes and incoming messages so selected text stays selected and copyable; avoid reprocessing unchanged message bodies.
- Check active Runtime status every five seconds instead of every second. Check action receipts every fifteen seconds when idle, retaining one-second reconciliation while actions are pending; pause chat receipt polling in hidden tabs and refresh on return.
- Keep diagnostics authorization checks, live Conversation events, local-control protocol 23, database schemas and the pinned Runtime unchanged.

## 0.0.20

Release overview: [Explicit Pi integrations](docs/releases/v0.0.20.md).

- Add an installation-private, disabled-by-default Pi extension allowlist through `pi-runtime.json`, with explicit foreground/live-review overrides and consistent service/development startup behavior. Keep credentials, per-agent Skills, public contracts, and the UI independent.
- Validate owner-only configuration files with bounded reads and fail-closed errors. Keep disposable review from inheriting production integrations, and document host-wide scope, service credentials, and worker restart requirements.
- Pin the reviewed Runtime extension-loading implementation, including exact selected-skill verification after extension initialization and bounded private startup-hook diagnostics. No database migration or control-protocol change is added.

## 0.0.19

Release overview: [Reliable participant recovery and separate diagnostics](docs/releases/v0.0.19.md).

- Track participant lifecycle actions independently of browser deadlines and status reads, reconcile late completion without replaying uncertain mutations, and prevent duplicate or overlapping actions for the same participant.
- Keep other participants usable during individual actions, add per-participant read-only status refresh and dismissible action notices, and allow an explicit Stop retry against the same durably fenced session.
- Move privileged diagnostics to a separate, lazy-loaded page with optional new-tab opening; preserve access-loss clearing, scoped issue navigation, and read-only inspection. Advance local-control protocol to v23 without a database migration or Runtime dependency change.

## 0.0.18

Release overview: [Safe product locking and Conversation images](docs/releases/v0.0.18.md).

- Hold a private SQLite writer lock throughout product startup, execution and shutdown so concurrent stale-marker recovery cannot admit two owners of one data directory. Preserve live legacy markers, owner-only permissions, crash release and the stable lock-database inode across reopen.
- Require Node.js 22.5+ with SQLite enabled for the packaged foreground app; recommend 22.13+ for flag-free operation and the background service. Update `doctor` and packaged-install checks to verify SQLite availability and lock exclusion.

## 0.0.17

Release overview: [Conversation images and agent vision](docs/releases/v0.0.17.md).

- Share PNG, JPEG, GIF and WebP images as structured Conversation message attachments, including image-only messages, picker/paste/drop, durable local bytes and retry-safe sends. Keep external Markdown images blocked and mark any pixels not delivered to an agent as unavailable.
- Store image files in owner-private attachment directories, include them in migration backups and reclaim abandoned uploads without sweeping other standalone databases' message images.
- Deliver bounded image parts to image-capable owned Pi sessions through typed Runtime input and live model checks. Preserve text-only fallback, ordered-pixel retry identity, Fresh-session boundaries, cancellation and native transcript resume; no public URLs or filesystem paths are passed to agents.

## 0.0.16

Release overview: [message-delivery diagnostics](docs/releases/v0.0.16.md).

- Add collapsed, owner/admin-only message-delivery trails inside Details & diagnostics, without new chat notices or everyday UI. Record fixed-field Relay/Runtime/delivery milestones only; keep reused public-response acknowledgments and private cursor uncertainty distinct from new reply delivery.
- Retain trails for up to seven days or 1,000 completed trails installation-wide in a separate optional-journal collection, preserving lifecycle retention and write priority. Bound capture, clipping, authorization/fencing and disposable manual inspection; no prompts, tool output, raw errors, transcript access, report additions or Runtime wakeup.
- Upgrade only the private diagnostic companion journal to schema v2 and local-control protocol to v22. Public/authoritative Relay schemas, Runtime dependency and lifecycle semantics are unchanged.

## 0.0.15

Release overview: [safe recent Runtime events](docs/releases/v0.0.15.md).

- Add owner/admin-only **Recent Runtime events** in participant Details & diagnostics, alongside the existing Channels operation timeline. Inspect Runtime admission, dispatch, turn results, control acknowledgments and stop requests without exposing Pi/Codex logs or tool output.
- Bound each current-worker snapshot to 200 structured events and 32 KiB, with a two-second resource-read deadline, capture/window times and explicit eviction coverage. Older, suspended or unavailable workers remain unavailable rather than being started or resumed.
- Revalidate exact owner, binding and activation identity and fresh authorization before delivery. Keep event reads manual, cancel/fence late results and clear disposable browser state on close, navigation, access loss or observed replacement. Reports and clipboard actions do not include event content.
- Pin merged Runtime `e92176054206d70e120d4b6641bda2a3d037eb84` and advance local-control protocol to v21. No new database migration, raw export or lifecycle-semantic change is included.
- Preserve the outstanding real-Pi/clean-account acceptance and unresolved native database-panic caveats; automated, fake-RPC and packaged-integration evidence does not replace those gates.

## 0.0.14

- Publish the accumulated chat, agent-control and diagnostics improvements described in the [plain-English release overview](docs/releases/v0.0.14.md).
- Fix diagnostics shutdown returning before physical worker exit, which allowed journal reopening to race native database teardown. Keep the 500-ms flush budget and add a separate bounded 500-ms exit join; disclose incomplete shutdown rather than waiting indefinitely.
- Add regression coverage for delayed/failed worker exit, unresponsive exit, and immediate journal reopening after a real worker stops. This does not establish or claim to fix the earlier native Rust panic.

## 0.0.13

Tagged but not published: the release workflow stopped on a diagnostic journal `SQLITE_BUSY` test failure. Superseded by 0.0.14; the tag remains unchanged.

Release overview: [smoother chat, safer agent controls, and clearer diagnostics](docs/releases/v0.0.13.md).

- Add a private, bounded local timeline of agent operations, observed milestones, targeted failures and unknown outcomes, with owner/admin report preview and fresh-read Copy. Reports exclude raw logs, prompts, credentials, native session identifiers and private paths.
- Add read-only Session & context inspection that separates recorded context policy, observed running model/reasoning/skill-command availability, saved future launch settings and saved host context limits. Unsupported or older workers remain explicitly Not verified; no agent is started or resumed for inspection.
- Pin merged Runtime session-profile inspection and its managed-transcript compatibility fix. Revalidate owner, binding and generation before delivering inspection evidence; clear privileged browser state on access loss or navigation.
- Preserve the documented intermittent native database CI crash limitation: subsequent Linux/macOS, browser and packaging checks pass, but its root cause is unproven. Native backtraces are enabled without weakening test gates. Fresh real-Pi acceptance of the newest inspection feature remains outstanding.

- Share one multiplexed live-update connection across same-identity browser tabs so HTTP/1 stream limits cannot starve status/actions; reconcile on reconnect or suspended-tab overflow and use explicitly labeled snapshot polling when SharedWorker is unavailable.
- Keep participant inspection available during pending individual and bulk agent actions; allow busy confirmations to close or open diagnostics without canceling work, while retaining mutation guards and adding local request timing, status freshness, and read-only refresh.
- Use the short Bell fifth notification sound at its original pitch with increased gain; unlock saved sound preferences on trusted interaction after reload and notify when the browser window is unfocused while keeping a focused chat at its latest messages quiet.
- Persist a lease-clearing Stop intent before draining so crashes and uncertain pauses cannot auto-resume; preserve managed sessions for explicit Start, discard work through the stop boundary, and apply persisted per-session context modes including Fresh-session history exclusion.
- Place brief red turn-failure notices after their triggering messages in the Conversation timeline, with safe in-app diagnostics available to owners/admins from the notice and participant details; remove acknowledgment controls and avatar issue badges.

- Share complete-handle mention parsing between server and browser so trailing hyphens such as `@channel-` cannot be truncated into broadcast or another participant's handle.
- Scope broadcast recipient labels to the Conversation roster, while keeping broader Workspace identities for historical author/recipient attribution after removal.
- Make transient chat, participant, agent, and Workspace action errors dismissible without losing drafts, retry keys, or persisted diagnostics.
- Add collapse/dismiss controls to bulk-agent results and isolate chat feedback and late lifecycle responses across Conversation navigation.
- Keep individual session actions in each participant's popup without inline buttons. **Start agent** explicitly resumes a stopped session; **Reconnect** remains distinct. Offer **New session with context** and **Fresh session** for separate sessions, with Fresh excluding messages through its pre-launch Conversation boundary from future prompts.
- Restore `@channel` in broadcast suggestions and recipient labels, recognize it through the real message/response API, and retain the canonical `@conversation` target and older drafts. Reserve both broadcast handles against new assignment; preserve existing `channel` handles as direct mentions until renamed, with an unambiguous legacy broadcast fallback.
- Simplify Conversation participant dialogs to choosing existing agents, keep the current human automatic and existing non-agent roster members editable, and move identity creation out of the modal to the Workspace Agents page.
- Move channel settings from the header cog to the bottom of owner/admin sidebar popups, opening the existing name, participant, and working-folder modal without navigation or changes to its save behavior.
- Remove the redundant header Issues control in favor of participant Details & diagnostics. Keep participant avatars clickable with a bottom-right Runtime dot in expanded and minimized views, show turn-failure notices in the Conversation timeline, and avoid sidebar issue badges.
- Simplify participant rows to names, Runtime status dots, and live activity. Add a remembered desktop avatar rail and a Details & diagnostics modal for profiles, triggering messages, and safe failure details. Idle is blue, working green, uncertain/starting/retrying amber, and inactive gray; confirmed failures appear in the chat timeline without changing session health. Keep mobile drawers, lifecycle guards, diagnostic authorization, and Runtime session-ID redaction unchanged.
- Open Conversations at the latest message and keep the timeline anchored through live updates and content/composer resizing, while preserving the reader's position in older history.
- Streamline the composer with a two-row minimum input, borderless send-action footer, and accessible square icon-only send button; retain focus during and after Enter-to-send, including failed sends with preserved drafts.
- Lazily render a bounded Mermaid flowchart/basic-sequence profile with an expandable source disclosure, pointer-drag panning, and fixed zoom controls in the expanded view; preserve diagrams beside highlighted code and reject unsupported resource-capable syntax before rendering.

## 0.0.12

- Pin the Runtime managed-session release and add private, owner-scoped Conversation session history with durable activation, retirement, and cleanup reconciliation (`0011` Relay migration). Existing legacy references remain explicitly unmapped.
- Add opt-in idle suspend and lazy wake for owned Pi sessions. Preserve the logical session, transcript, Relay cursor, and binding generation; fail closed on uncertain work, lease, ownership, or lifecycle state (`0012` Relay migration).
- Add an owner/admin-only Workspace idle-sleep policy and settings control (`0013` Relay migration). Existing Workspaces and new deployments remain **Off** until explicitly configured; turning Off does not destroy a session already sleeping.
- Load browser routes and Markdown/syntax-highlighting features on demand to reduce the initial web bundle.

## 0.0.11

- Keep the local product browser session across service restarts with an owner-private signing key; renew it during use and require a new login only after 30 days of inactivity or credential removal.
- Leave disposable review/control sessions short-lived and in memory. Document macOS login-startup setup for an always-available background service.

## 0.0.10

- Add durable, owner/admin-only turn-failure diagnostics with short-lived, generation-fenced Runtime diagnostic actions; failures remain redacted from public Conversation history.
- Move owner/admin failure review into an Issues drawer, simplify Conversation lifecycle controls, and rename archived lifecycle presentation to Settled.
- Restore active managed agents on local startup: surviving sessions reconnect, while confirmed offline sessions receive fresh idle replacements without reviving explicitly stopped or disabled agents.
- Give replacement Pi sessions a temporary, public-Conversation-derived handoff; configure its 4K-token maximum plus 8K/50-message recent Conversation context per Workspace agent. Handoffs are not persisted as memory.
- Align healthy Relay turn deadlines with Pi while keeping short Runtime-operation timeouts and bounded retries.
- Add private Relay migration `0010_agent_session_context` for agent context-limit preferences.
- Document deferred web bundle optimization, idle-session sleep/wake, and Runtime session-history work.

## 0.0.9

- Restore compatibility with v0.0.5 local profiles that store the default Conversation id as `channelId`, without modifying owner data.

## 0.0.8

- Stabilize the pinned Runtime’s owned Pi turn completion test under CI load.
- Rename the canonical collaboration primitive from **Channel** to **Conversation** across the public database, private Relay database, HTTP/local-control APIs, browser routes, events, and TypeScript contracts. Existing `channel_` IDs and bookmarked `/channels/...` browser URLs remain valid; new conversations receive `conversation_` IDs.
- Before this migration runs, create owner-private, SQLite-consistent backups of `channels.db` and `relay.db` under `backups/before-migration-*`. The MinuChannels package, CLI, hostname, and `~/.minu/channels` data location remain unchanged.
- Add Channels-owned Conversation lifecycle state: configurable Snooze, Archive, explicit Reopen, idle-only managed-work coordination, and archived read-only roster/transcript preservation.

## 0.0.6

- Move source and review-mode default ports to `47510–47512`, keeping them separate from the installed product’s `47410–47412` ports.

## 0.0.5

- Add private, advisory Channel working folders with one primary session folder, optional additional folders, canonical descendant validation, owner/admin local configuration, and Workspace-root inheritance. Working folders guide new sessions only; they do not enforce filesystem access.

- Show saved agent instructions and Runtime launch selections on the authenticated local agent detail page, preselecting `openai-codex` / `gpt-5.6-sol` / `medium` when selections were previously omitted, while keeping list, public Channel, audit, and diagnostic responses redacted.
- Make `pnpm dev` use an isolated persistent development database, retain disposable review mode as `pnpm dev:review`, and add an active-instance-aware `pnpm dev:reset`.

## 0.0.4

- Add opt-in contextual notifications, richer safe agent activity, a wider autosizing composer, and structured participant lifecycle actions.
- Restore reachable Runtime sessions across Channels restarts and distinguish disconnected, uncertain, and confirmed-offline states without exposing Runtime internals.
- Bound activity recovery, large-history catch-up, retry deadlines, and delivery poison handling; preserve progress through private durable dead letters.
- Verify live session capabilities and offer owner-authorized opaque diagnostic opening without returning paths, logs, or Runtime identifiers.
- Add the macOS background-service lifecycle with explicit start, stop, status, open, login-startup, removal, and active-work-aware graceful restart commands.
- Coordinate checksum-verified global npm updates with the selected running service while refusing foreground and unrelated installation instances.

## 0.0.3

- Open first-run Workspace setup in the browser; keep an explicit source path as a non-interactive shortcut.
- Advertise the dedicated `minu-channels.localhost` browser origin while retaining loopback-only socket binding.
- Move the default Channels, control, and web ports to `47410–47412`.
- Preserve the authenticated browser session when the production web gateway proxies private control requests.

## 0.0.2

First installable local-alpha release.

- Fix the GitHub Release workflow so it checks out the configured pinned Runtime source.
- Validate the complete package and install/reopen smoke path on pull requests before tagging.
- Test the pinned Runtime before release packaging.
- Ask users to confirm MinuChannels is stopped before self-update while retaining mandatory active-instance checks.
- Use the canonical public Runtime repository and streamline release installation guidance.

## 0.0.1

Initial local-alpha release.

- Local-first Workspaces and Channels with persistent SQLite storage.
- Human, agent, and service identities with Workspace-local handles and revisioned rosters.
- Live messaging, mentions, streamed updates, Markdown rendering, syntax highlighting, and code copy controls.
- Private Pi Runtime configuration, model policies, discovered Skills, and explicit agent session lifecycle controls.
- Workspace and Channel administration, first-run onboarding, canonical private source paths, and native folder selection.
- Product-isolated data directories, owner-only permissions, one-writer locking, and typed resource IDs.
- Self-contained macOS/Linux release package with bundled Runtime and web assets.
- Version, paths, doctor, and checksum-verified update commands.
