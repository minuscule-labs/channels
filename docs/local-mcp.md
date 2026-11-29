# Local MCP inspection

This delivery adds a local stdio adapter to the status API shipped in v0.0.48. It works independently of hosted account/Workspace design. Exactly one tool, `conversation_inspect`, maps to the existing `conversation.inspect` operation. It does not return messages, search history, create threads or run agents.

## Setup

Start Channels normally. In **Workspace Settings → Integrations**, create a key with **Inspect status** and explicit Conversation/thread targets. Copy the one-time value into your MCP client's private credential/environment configuration. Existing keys work unchanged; the API checks current owner/admin entitlement, grants, thread inclusion, expiry, rotation and revocation on every call.

The MCP client starts `minu-channels mcp`. Supply `CHANNELS_API_KEY` privately. `CHANNELS_API_URL` is the numeric-loopback control origin, defaulting to `http://127.0.0.1:47411`. For a custom port, use the origin of the inspection URL shown in the Integrations Connection section. Do not use the web UI port, internal Conversations port or full inspection path. This first adapter accepts HTTP on literal `127.0.0.1` or `[::1]` only; it refuses remote origins, DNS names, userinfo, paths, queries, fragments and redirects.

`minu-channels mcp --help` prints setup help. The stdio command prints protocol records only to stdout; diagnostics go to stderr. It does not start Channels, open a browser or read credentials from product databases. Closing stdin or terminating the adapter cancels its outstanding HTTP work without stopping Channels.

The v0.0.48 installed executable does not contain this new command. Until the next release includes it, build this checkout with:

```sh
pnpm install --frozen-lockfile
pnpm exec tsc -b packages/control
```

Configure an absolute Node executable with arguments `/absolute/path/to/channels/packages/control/dist/src/local-cli.js`, `mcp`. This source adapter can call an already running v0.0.48 API; no server upgrade or data migration is needed.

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
      "description": "Inspect status in explicitly permitted Channels Conversations and threads",
      "exposure": "direct"
    }
  }
}
```

Have the launcher supply `CHANNELS_API_KEY` privately. Before this adapter is released, replace `command` and `args` with the source command above. Run `pi mcp list` to check connection/discovery; this does not prove that a particular target is authorized. Ask the agent to inspect a known permitted Conversation/thread ID. Pi calls `mcp__channels__conversation_inspect` with:

```json
{ "conversationId": "<permitted Conversation or thread ID>" }
```

There is no target listing in this delivery. Obtain the ID from the existing Conversation URL or authorized application context. The strict tool schema accepts only `conversationId`; it cannot substitute a URL, key, principal, role or Runtime binding. Human-session key administration is not exposed as an MCP tool.

Direct exposure makes the first call straightforward. Pi users may choose its existing code-mode exposure/discovery instead. No server-side code sandbox or search/execute facade is needed for one operation.

## Results and troubleshooting

Success preserves the API's v1 snapshot: Conversation ID, sampling time, public participant information and safe Runtime states. It never includes transcript content, local roots, Runtime session IDs or provider configuration. The adapter bounds response bytes to the API's 128 KiB maximum, validates the wire shape, refuses a mismatched Conversation ID and keeps at most eight HTTP calls active. Its 6.5-second deadline allows the API's five-second budget plus transport overhead; MCP cancellation and shutdown abort actual HTTP reads. There is no status/authorization cache or automatic HTTP retry.

| Tool error | Next action |
| --- | --- |
| `unauthenticated` | Check expiry/revocation/rotation. Update the client's private key and restart/reconnect its stdio process. |
| `target_unavailable` | Missing, out-of-scope and no-longer-authorized targets are intentionally indistinguishable. Review grants and current principal authority. |
| `invalid_request` | The API rejected the request. The MCP schema also rejects extra fields or unsafe IDs. |
| `inspection_unavailable` | Check whether Channels is running, the origin/port, overload and the operation deadline. Invalid upstream responses also fail closed. |

Treat the MCP result's `isError` flag as failure. Upstream error bodies and raw network exceptions are never forwarded. Rotation/revocation during an inspection is enforced by the existing final server-side authority check. A successful snapshot reflects authority when the API released it; later revocation cannot recall delivered data.

## Next bounded work

After inspection passes real-agent acceptance, prioritize message retrieval/search through the same generic API and authorization. Define pagination, content access, resource visibility and limits before adding capabilities. Agent-created threads follow separately after settling authorship, parent/thread authority and the outstanding thread rules. Hosted access and a large tool catalog remain separate tracks.
