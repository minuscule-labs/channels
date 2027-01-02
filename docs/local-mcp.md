# Local MCP

This delivery adds a local stdio adapter to the status API shipped in v0.0.48. It works independently of hosted account/Workspace design. The small tool set maps to the same generic API: `conversation_inspect` uses `conversation.inspect`; `conversation_messages` and `conversation_search` require explicit `conversation.read`. `conversation_thread_create` independently requires `conversation.thread.create` and creates/reopens a message thread under the external-agent identity with the key owner’s authorization. Separate [routine tools](#routines) can schedule private checks and publish reports as the selected agent.

## Setup

Start MinuCrew normally. In **Workspace Settings → Integrations**, create a key with **Inspect status**, **Read messages**, **Create threads**, routine permissions, or a combination, and explicit Conversation/thread targets. Read messages and Create threads are unchecked by default; existing keys gain no content access automatically. Copy the one-time value into your MCP client's private credential/environment configuration. Existing keys work unchanged; the API checks current owner/admin entitlement, grants, thread inclusion, expiry, rotation and revocation on every call.

The MCP client starts `minu-channels mcp`. Supply `CHANNELS_API_KEY` privately. `CHANNELS_API_URL` is the numeric-loopback control origin, defaulting to `http://127.0.0.1:47411`. For a custom port, use the origin of the inspection URL shown in the Integrations Connection section. Do not use the web UI port, internal Conversations port or full inspection path. This first adapter accepts HTTP on literal `127.0.0.1` or `[::1]` only; it refuses remote origins, DNS names, userinfo, paths, queries, fragments and redirects.

`minu-channels mcp --help` prints setup help. The stdio command prints protocol records only to stdout; diagnostics go to stderr. It does not start MinuCrew, open a browser or read credentials from product databases. Closing stdin or terminating the adapter cancels its outstanding HTTP work without stopping MinuCrew.

The packaged command and message/thread endpoints are included in v0.0.49. Upgrade both the application and adapter from v0.0.48 before using message or thread tools. Permissions use the existing private key definition; existing keys gain no content or write access automatically. Additive Conversation migration 0015 records creator/source for newly created discussion threads; legacy attribution stays unknown.

## Pi example

Merge this entry into your **private user-level** `mcp.json`, retaining existing servers. Pi supports environment-variable interpolation; other clients may use their own secret settings. Keep actual keys out of repository files, CLI arguments, screenshots and messages.

```json
{
  "mcpServers": {
    "channels": {
      "command": "minu-channels",
      "args": ["mcp"],
      "env": {
        "CHANNELS_API_URL": "http://127.0.0.1:47411",
        "CHANNELS_API_KEY": "${CHANNELS_API_KEY}"
      },
      "description": "Use explicitly permitted MinuCrew status, context and message threads",
      "exposure": "direct"
    }
  }
}
```

Have the launcher supply `CHANNELS_API_KEY` privately. Run `pi mcp list` to check connection/discovery; this does not prove that a particular target is authorized. Ask the agent to inspect a known permitted Conversation/thread ID. Pi calls `mcp__channels__conversation_inspect` with:

```json
{ "conversationId": "<permitted Conversation or thread ID>" }
```

There is no target listing in this delivery. Obtain the ID from the existing Conversation URL or authorized application context. Inspection accepts only `conversationId`; the message tools additionally accept bounded pagination/query fields, and thread creation requires rootMessageId. No tool accepts a URL, key, principal, role or Runtime binding. Human-session key administration is not exposed as an MCP tool.

Direct exposure makes the first call straightforward. Pi users may choose its existing code-mode exposure/discovery instead. No server-side code sandbox or search/execute facade is needed for this small tool set.

## Results and troubleshooting

Inspection preserves the API's v1 snapshot: Conversation ID, sampling time, public participant information and safe Runtime states. It never includes transcript content, local roots, Runtime session IDs or provider configuration. The adapter bounds response bytes to the operation's byte maximum (128 KiB inspection; 512 KiB message context; 2 KiB thread reference), validates the wire shape, refuses a mismatched Conversation ID and keeps at most eight HTTP calls active. Its 6.5-second deadline allows the API's five-second budget plus transport overhead; MCP cancellation and shutdown abort actual HTTP reads. There is no status/authorization cache or automatic HTTP retry.

| Tool error | Next action |
| --- | --- |
| `unauthenticated` | Check expiry/revocation/rotation. Update the client's private key and restart/reconnect its stdio process. |
| `target_unavailable` | Missing, out-of-scope and no-longer-authorized targets are intentionally indistinguishable. Review grants and current principal authority. |
| `invalid_request` | The API rejected the request. The MCP schema also rejects extra fields or unsafe IDs. |
| `thread_create_unavailable` | Outcome may be unknown; retry the same parent/root once connectivity and authority are restored. |
| `inspection_unavailable` / `messages_unavailable` | Check whether MinuCrew is running, the origin/port, overload and the operation deadline. Invalid upstream responses also fail closed. |

Treat the MCP result's `isError` flag as failure. Upstream error bodies and raw network exceptions are never forwarded. Rotation/revocation during an inspection is enforced by the existing final server-side authority check. A successful snapshot reflects authority when the API released it; later revocation cannot recall delivered data.

## Message context

Ask `conversation_messages` for recent history using `{ "conversationId": "...", "limit": 20 }`. Results are chronological. The exclusive `beforeSequence` cursor traverses older history; `afterSequence` traverses newer history. Use at most one cursor. A result's `continuation` contains the fields to send next, or null when exhausted. Page size is 1–20; byte limits may shorten a page while keeping each returned message complete.

`conversation_search` additionally requires `query`: nonempty literal text, at most 256 characters. Matching lowercases query and body with JavaScript's locale-independent Unicode lowercase; it is substring matching, not regex or token search. Each call examines at most 50 source messages. **Follow continuation even after an empty matching page.** `moreHistory` means unexamined history remains, not that more matches are guaranteed. This gives bounded, progressively complete search in one permitted Conversation/thread without silently claiming a truncated scan covered all history.

A `conversation.read` key may read content without inspecting Runtime status. Context contains message/author IDs, addressing, full body, reply reference, creation time and attachment IDs. It grants no attachment byte delivery, read acknowledgments, posting or private execution data. Parent grants include threads only when explicitly selected; a direct thread grant does not expose parent messages.

## Message-thread creation

Enable **Create threads** explicitly, then call `conversation_thread_create` with:

```json
{ "conversationId": "<permitted parent Conversation ID>", "rootMessageId": "<message in that parent>" }
```

The key owner must currently be a human Workspace owner/admin and an active parent
participant. A parent grant authorizes this operation even when thread inclusion
is off; reading a returned thread separately requires Read messages and an
appropriate direct/inherited thread grant. A direct thread target cannot create
nested threads. The result is only `{version: 1, conversationId, threadId}`.

This uses the existing message-thread model: one thread per parent/root,
normal bounded public background captured at first creation, inherited
membership/lifecycle, no initial child post and no automatic worker start. The
five-open-child limit applies only to native agent-created focused tasks.

**A failed write may have committed.** Retry the exact same parent/root to recover
its reference. `thread_create_unavailable`, network loss, timeout and cancellation
do not prove absence of a thread. There are no automatic HTTP retries. Credential
revocation before admission blocks creation; an already admitted write may finish
later. Core storage rechecks current resource/principal authority and the expiring
admission inside the atomic create/replay transaction.

## Routines

Use an updated daemon and adapter. `routine_list` and `routine_runs` need `routine.read`. `routine_create` needs `routine.create`; `routine_change` needs `routine.manage` for editing, turning off/on, deleting or running now. Each requires an explicitly granted top-level Conversation where the human key owner participates. No native session gains tools or permissions.

To monitor a goal, call `routine_create` with a participating agent, `kind: "prompt"` and a specific completion condition. Save the returned routine ID and revision. Crew starts the configured agent on the first run if it has no session, then reuses the session. The instructions stay out of chat. Routine tools cannot add participants or override Stop or mute. The agent can end the schedule with a verified completion report.

If you coordinate the work and verify the goal independently, use `routine_change` with `action: "turn_off"` to stop checks and preserve history. Use `action: "delete"` only when asked to remove the routine and its history. Both actions require the current `expectedRevision`. After a conflict, read the current definition and verify it still describes the same goal before acting. Use write grants only on explicit request. After an uncertain write, check current state and history before taking further action. See the [request examples, expiry and revocation rules](agent-api-credentials.md#delegated-routines).

## Native delegation and hosted access

Native owned Pi, Codex and Claude Code sessions have a separate
[Conversation tool catalogue](native-agent-tools.md): discovery, indexed search,
message reads, thread listing, safe status inspection and eligible main-session
`channels_delegate_task`. Native reads use the agent's current permissions and
turn/binding capability rather than an external human-owned key. Existing sessions
need explicit new-session adoption. This does not expand this external MCP
catalogue or upgrade API keys. See [native tasks](native-thread-workflow.md).
Hosted access remains a separate track.

## External-agent attribution

Credentials have a separate public **Agent name** for new external actions.
New threads identify the external agent and retain the human key owner as the
authorizing principal. Rotation preserves the external identity, and historical
threads are not rewritten. See [external-agent attribution](external-agent-attribution.md).
