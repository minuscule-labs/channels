# Native agent conversation tools

Owned Pi, Codex and Claude Code sessions receive Conversation tools at new-session
creation. Agents authenticate through their private, active Runtime/host callback;
no human API key, browser cookie or credential copied into a prompt is required.
This document describes the source change, not an installed-service upgrade.

| Tool | Input and behavior |
| --- | --- |
| `channels_list_conversations` | Discover permitted top-level Conversations in the invoking Workspace. Optional `query` matches names with ASCII-insensitive substring matching. Follow `nextCursor` using `cursor`. |
| `channels_search_messages` | Required literal `query`; reuse the product's Unicode-folded message index. All terms must match the same persisted message. Optional top-level `conversationId` includes its threads; `participantId` filters author; `since` is inclusive and `until` exclusive ISO time. Follow `nextCursor`. |
| `channels_read_messages` | Required Conversation or thread ID. Results are chronological. Default is recent history; use either exclusive `beforeSequence` or `afterSequence`, never both. Follow `continuation` while `moreHistory` is true. |
| `channels_list_threads` | Required top-level Conversation ID. Return bounded public child references and task state without captured context or root-body previews. Follow `nextCursor`. |
| `channels_inspect_conversation` | Public participants and safe availability through the existing bounded status projector. Unknown/failed probes remain uncertain. No private execution data. |
| `channels_delegate_task` | Existing main-session focused delegation, with Workspace approval (or the legacy Allowed policy), quota, retry identity and native timing limits. Thread/focused sessions receive reads and collaboration tools; nested delegation remains unavailable. |

All native `conversationId` selectors accept canonical IDs such as
`conversation_01a24404d65474868ebcadd2a8a01f38` and the compact browser-URL
segment `01a24404d65474868ebcadd2a8a01f38`, including thread IDs. Pass the ID
segment, not a full URL. The host reuses the browser decoder before existing Core
validation, authorization and write-idempotency checks; returned IDs remain
canonical. Legacy `channel_…` and other opaque IDs remain unchanged. As in browser
URLs, `~<32 lowercase hex digits>` explicitly selects a literal bare UUID ID
rather than its `conversation_` counterpart. Message IDs, message sequence
references, participant IDs, request IDs and API paths are not rewritten.

Discovery, search and full reads accept `limit` 1–20. Native content results have a
48 KiB serialized ceiling, below Runtime's 64 KiB wire ceiling. Large pages shorten
without skipping items; a first item that cannot fit fails explicitly. Search
excerpts carry source links; use full reads for the original text. Attachment IDs
are metadata, not attachment byte access.

## Trusted agent autonomy

On the agent's Workspace page, a human owner/admin can enable **Allow this agent to manage Channels in this Workspace**. This is one revocable approval, default off. It enables Workspace-wide public history review without joining target conversations, plus posting, ordinary thread creation, explicit thread reports and same-agent focused tasks. It does not grant cross-Workspace access, human impersonation, permission administration or message deletion/editing.

| Additional tool | Behavior |
| --- | --- |
| `channels_post_message` | Post as this agent in the Workspace; required stable `requestId`, bounded `body`, target `conversationId`, optional explicit `to`/`replyTo`. Default unaddressed. |
| `channels_create_thread` | Create/reopen the ordinary thread for a parent `conversationId` and `rootMessageId`; starts no worker. |
| `channels_report_thread` | Explicitly report a thread to its parent, optionally citing a `sourceMessageId`. Uses a stable `requestId`; focused results already report automatically. |

Current approval is checked when a write commits, including idempotent replay. Retry the exact request and payload after an uncertain failure. A failed receipt does not prove that no write happened. Write declarations revalidate so a retained Runtime result cannot bypass revoked approval. Mutation capacity is separate from reads and waiting tasks: four per pool, twelve total including parsing, one per binding.

Approved agents need no conversation delegation flag. Unapproved agents retain existing participant reads and legacy Allowed-task behavior; migration grants nobody new access. Human task creation is available through **Start focused task…** in a parent message's menu, choosing an active participating agent and optional title. It uses that message and its captured public context, the existing task backend and a stable retry identity.

## Agent authority

The host derives Workspace, agent identity, session owner, binding generation and
actual operation ID from the trusted callback. These are not model arguments.
The invoking identity/configuration/Workspace must be active, its membership and
parent participation current, and the binding connected with a valid owned lease.
Stop, replacement, removal, disablement, expired leases and retired turns reject
new releases. Read authority does not depend on delegation being Allowed.

Target discovery, search and reads are limited to the invoking Workspace and
Conversations in which this agent actively participates, or all public Conversations in the invoking Workspace when a human administrator has approved `manageChannels`. Threads inherit current
parent authority. Mere Workspace membership does not grant every transcript.
Query predicates apply before ordering, lookahead and pagination in both storage
adapters. Canceled messages and private steering are excluded. Parent/root text
and saved thread-context snapshots are not projected into discovery/search.

Every returned content fragment retains its private exact revision until atomic
source admission checks current actor/target access and seals those revisions.
Admission does not acknowledge human reads or advance Relay cursors. After the
host's private caller checks, the complete bounded returned target set receives a
final atomic source authorization check. Cancellation, scope identity and lease
expiry are fenced again before release.

Read declarations use Runtime `replayPolicy: "revalidate"`: a settled repeated
native call invokes the host afresh. Matching pending duplicates reject; changed
arguments reject. Existing delegation replay/idempotency behavior is retained.
Already delivered model context cannot be recalled after revocation.

Transport capacity is bounded independently to four waiting task calls, four
read calls and four write calls, with one call per binding and twelve total including parsing. Waiting
parents therefore leave capacity for child reads. Parsing has a five-second
deadline; reads ten seconds. Admitted task execution retains Workspace/native
deadlines. Focused children acquire/renew their own binding lease for callbacks
and revoke their task-operation capability at execution settlement.

## Existing sessions and other operations

The saved catalogue generation is version 4, using the existing activation field
`nativeTaskToolVersion`. New sessions get the full catalogue; ordinary resume or
callback reconnection preserves the saved declarations. Use the existing human
**New session with context** action to adopt it. No live session is replaced
automatically. Diagnostics expose recorded `nativeTools` as `current` or
`requires_new_session`; this is not proof that tools ran or permission remains.

The external API/MCP catalogue and human-owned keys keep their existing grants.
External-key discussion-thread creation and credential/browser/terminal grants remain unchanged. Native discussion threads and reports use the approved agent’s own identity. Agent administration and lifecycle mutations remain under their existing human authority. Existing browser/terminal agent
APIs retain explicit `browser.control`/`terminal.control` credential grants and
resource leases. This change does not invent equivalent native grants or silently
expand them. Image delivery retains its existing capability-gated path.

The core native read/authorization HTTP routes are private service-token transport
operations, reject browser actor authentication, and accept only strict bounded
envelopes. The model sees only the declared tools and sanitized results, never the
service token or callback capability. The existing local agent process has broad
native access; these product checks are not OS process isolation.

## Evidence

See [verification](verification/native-agent-tools.md) and the
[approved implementation plan](plans/native-agent-tools/plan.md). Genuine model
acceptance runs with disposable data through:

```sh
MINU_RUNTIME_ROOT=/exact/built/runtime node scripts/smoke-native-agent-tools.mjs pi
MINU_RUNTIME_ROOT=/exact/built/runtime node scripts/smoke-native-agent-tools.mjs codex
MINU_RUNTIME_ROOT=/exact/built/runtime node scripts/smoke-native-agent-tools.mjs claude-code
```

The script makes real model calls using existing harness authentication. It
records actual native call receipts, exact answer/message links, continuation,
denied-history canaries, per-call non-effects and confirmed test-worker cleanup.
Real main-session evidence is separate from deterministic thread/focused wiring,
revocation, cancellation and adoption tests. CI/release/installation remain their
normal separate gates.

The genuine collaboration acceptance script exercises approved review of a non-participating channel, all nine native tools, attributed writes and one focused child without a task-policy flag:

```sh
MINU_RUNTIME_ROOT=/exact/built/runtime node scripts/smoke-native-collaboration-tools.mjs pi
# Repeat with codex or claude-code.
```

See [implementation evidence](plans/agent-collaboration-tools/verification.md).
