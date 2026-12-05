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
| `channels_delegate_task` | Existing main-session focused delegation, with its separate Allowed policy, quota, retry identity and native timing limits. Thread/focused sessions receive read tools only. |

Discovery, search and full reads accept `limit` 1–20. Native content results have a
48 KiB serialized ceiling, below Runtime's 64 KiB wire ceiling. Large pages shorten
without skipping items; a first item that cannot fit fails explicitly. Search
excerpts carry source links; use full reads for the original text. Attachment IDs
are metadata, not attachment byte access.

## Agent authority

The host derives Workspace, agent identity, session owner, binding generation and
actual operation ID from the trusted callback. These are not model arguments.
The invoking identity/configuration/Workspace must be active, its membership and
parent participation current, and the binding connected with a valid owned lease.
Stop, replacement, removal, disablement, expired leases and retired turns reject
new releases. Read authority does not depend on delegation being Allowed.

Target discovery, search and reads are limited to the invoking Workspace and
Conversations in which this agent actively participates. Threads inherit current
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

Transport capacity is bounded independently to four waiting task calls and four
read calls, with one call per binding and eight total including parsing. Waiting
parents therefore leave capacity for child reads. Parsing has a five-second
deadline; reads ten seconds. Admitted task execution retains Workspace/native
deadlines. Focused children acquire/renew their own binding lease for callbacks
and revoke their task-operation capability at execution settlement.

## Existing sessions and other operations

The saved catalogue generation is version 3, using the existing activation field
`nativeTaskToolVersion`. New sessions get the full catalogue; ordinary resume or
callback reconnection preserves the saved declarations. Use the existing human
**New session with context** action to adopt it. No live session is replaced
automatically. Diagnostics expose recorded `nativeTools` as `current` or
`requires_new_session`; this is not proof that tools ran or permission remains.

The external API/MCP catalogue and human-owned keys keep their existing grants.
External discussion-thread creation, manual thread reports, credential management,
agent administration and lifecycle mutations retain their existing actor policies;
they are not exposed by borrowing human authority. Existing browser/terminal agent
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
