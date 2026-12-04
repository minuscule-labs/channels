# Managed work surfaces: setup and private API

This is an execution-host feature. A terminal runs real shell commands. A managed browser is a real sandboxed Chromium page with a private profile for the authenticated human owner, Workspace and Conversation. Human input, agent actions, screenshots and snapshots use the **same host session/page ID**. It is separate from the existing iframe App preview. No personal browser or Crew cookies/profile are imported.

## Host setup

The control dependency pins `playwright-core` to `1.62.1`; provision its matching Chromium binary for the account running the host. From this source checkout the explicit provisioning command is `pnpm --filter @minu/channels-control exec playwright-core install chromium`. This command is documentation, not something this implementation automatically executes. CLI/control startup remains usable if Playwright or the binary is missing; browser creation returns a sanitized unavailable response. The browser uses pipe transport, `chromiumSandbox: true`, no exposed CDP listener, no fallback to an unsandboxed browser, and no personal profile. Linux sandbox execution requires a sandbox-compatible non-root account/user namespaces/seccomp configuration; see [Playwright Docker guidance](https://playwright.dev/docs/docker). Required adapter-positive CI uses the existing non-root macOS verify job with explicit pinned Chromium/tmux provisioning; root browser shards exclude only the managed spec. Linux/exact-artifact sandbox acceptance remains open; sandboxing is never disabled to pass tests.

Persistent terminals are opt-in when native PTY support **and** tmux are available. The default tmux binary is `/opt/homebrew/bin/tmux` on macOS or `/usr/bin/tmux` on Linux; an administrator may configure `MINU_TMUX_PATH` at host startup. No global provisioning, ambient tmux attach, custom daemon or auto-install occurs. Descriptors live under the private host state directory (0700 directory/0600 JSON), and a short owner-private hashed directory under `/tmp` holds this state root's dedicated tmux socket. Long state/worktree paths do not become Unix socket paths. Explicit Stop targets only an app-owned exact session and verified ordinary process groups; host shutdown detaches persistent attachments while ordinary PTYs stop. Persistence means a continuing tmux shell across **Crew control-host** recreation, with the same ID and a new screen/output epoch, not reboot survival, daemon containment or an indefinite transcript.

Release manifests keep native PTY, Playwright and WebSocket packages external; updater `--ignore-scripts` remains intact. No Chromium binary is bundled or downloaded by update/startup. Linux/exact artifact/clean install and sandbox provisioning acceptance remain separate gates.

## Permissions and control

API keys have independent default-off `terminal.control` and `browser.control` grants. Inspect/read/message/thread keys gain neither execution nor private surface reads. Keys retain Workspace/Conversation/thread scope, expiry, generation, current active human owner/admin and active resource participation checks. Terminal control exposes private output and host commands. Browser control exposes page text/screenshots and signed-in sites in the shared managed profile. Grant only the required targets.

Read the actual bound URLs from the authenticated control capabilities response (`agentApi.terminalControlUrl` / `browserControlUrl`) or the Connection UI. An agent uses its bearer key directly at that loopback control listener; human cookies/service credentials are **not** agent authority. All routes enforce existing Host/Origin policy. Do not publish resource output, URLs, screenshots, keys or commands through public Conversation messages.

Each resource has a 30-second renewable control lease. Claim returns `{epoch,token,actor,expiresAt}`; include the lease in each mutation. Agent key ID/generation attributes agent control; human WebSocket leases additionally bind the exact attachment. Human **Take control** invalidates stale queued agent actions immediately. Mutations serialize per resource and recheck current key/principal/scope and the lease at dispatch; sensitive asynchronous responses recheck authority again. Already dispatched input/navigation is not reversible. Release control explicitly when finished; abandoned agent control expires. Passive resize/viewers cannot steal control.

## Agent request shape

Both endpoints accept JSON POST. Use a secret from an environment/secret source, not a command-line argument or URL. Example application code (substitute the advertised bound URL):

```js
const endpoint = process.env.CREW_BROWSER_CONTROL_URL;
const key = process.env.CREW_AGENT_KEY;
async function call(input) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ conversationId: process.env.CREW_CONVERSATION_ID, ...input }),
  });
  if (!response.ok) throw new Error(`Private work surface request ${response.status}`);
  return response.json();
}
const { sessions } = await call({ operation: 'list' });
const sessionId = sessions[0].id;
const { lease } = await call({ operation: 'claim', sessionId });
const snapshot = await call({ operation: 'snapshot', sessionId });
await call({ operation: 'action', sessionId, lease,
  input: { action: 'click', x: 80, y: 35, frameEpoch: snapshot.session.inputEpoch } });
await call({ operation: 'release', sessionId, lease });
```

Operations: `list`, `create` (terminal may specify `persistent:true`), `snapshot`, `claim`, `release`, `action`. Returned IDs are host-authoritative and scoped server-side; clients cannot select a profile path. Terminal actions: `{action:'input',data}`, `{action:'resize',cols,rows}`, `{action:'stop'}`. Terminal snapshots contain bounded output, replay cursor/output epoch, metadata and control state. Input has a bounded per-request and lifetime budget.

Browser actions: `navigate` with an HTTP(S) URL without userinfo, `back`, `forward`, `reload`, `viewport` (320–1920 × 240–1200), `click` with viewport x/y, `wheel` with bounded x/y deltas, `key` with a supported key combination, `paste` with bounded explicit text, and `close`. Coordinate/key/text actions require the current `frameEpoch` from the rendered frame or snapshot; stale navigation/viewport input is rejected. Agent snapshots contain bounded DOM text/ARIA and a JPEG for that same page. No arbitrary JavaScript, selector auto-wait action, filesystem/profile-path input or raw browser-protocol endpoint is exposed. Target selection is by current screenshot coordinates; refresh after navigation/viewport changes. Browser snapshots may return a retryable error if the page changes mid-capture.

Popups, downloads, uploads and copy/cut are unsupported in this bounded slice. Local paste/composition sends explicit bounded text to the focused managed page; it never invokes the execution host's clipboard. Browser normal-origin cookies/storage persist according to Chromium's own expiration rules; session-only cookies need not survive context shutdown. Profiles are per owner/Workspace/Conversation, not per page. Resource slots are reclaimed after ordinary close/open.

## Human attachment and bounds

The SPA uses authenticated same-origin WebSockets at `/local/conversations/:conversationId/{terminals|browsers}/:sessionId/socket`. Host/Origin/cookie/resource and terminal cursor/epoch are checked before 101 and current resource authority is checked again before release/input. Closing/hiding a tab detaches, not Stop/Close. Running resources can be reopened from +. Managed Browser has authoritative address/history/viewport state; existing App preview retains iframe restrictions and its cached-HTTP-auth limitation.

Terminal frames carry output epoch + sequence. xterm's **write completion** returns ACK credit. The controlling attachment has a bounded 128 KiB send window; high/low watermarks pause/resume the PTY. Replay remains 256 KiB. A stalled observer disconnects/replays rather than freezing the controller; an unresponsive controlling attachment loses its pause within two seconds. Queues/frames and attachment counts are bounded; reconnect never resends user input automatically. Host restart/recovery explicitly resets screen epoch.

Browser viewers receive latest JPEG replacement frames (at most 1 MiB each), not remote HTML. Captures are shared/coalesced, slow viewers drop frames, and geometry/input epochs prevent stale coordinates. The host bounds contexts (8), live pages (16 total/4 per Conversation), WebSockets (32) and pending mutations (32 per resource). Private JSON responses are capped at 2 MiB; HTTP requests at 96 KiB. Browser action/navigation/capture timeouts are bounded. These limits are not OS-level containment of arbitrary hostile sites or shell processes.

Resource authorization does not require a source folder. Canonical working-directory checks apply to new terminal creation; existing owned terminal read/reattach/Stop and browser access survive source-folder removal. A persistent resource recovered without a working native attachment remains listed as attachment-unavailable and stoppable; it never pretends input is working. tmux starts without loading the user’s ambient configuration.


Conversation deletion requires explicit terminal Stop and browser page Close. Managed browser profile data is removed by validated private scope/hash after close, including profiles from an earlier host process. Persistent-terminal deletion fails closed when the dedicated tmux server cannot verify state, even when the binary responds to `-V`, or when the recovery catalog exceeds its safe complete-scan limit. Recovery descriptors are retained until confirmed Stop/authoritative absence; an incomplete restore prefix is never treated as a complete deletion inventory. Unknown state can require restoring the private server or inspecting the recovery catalog before deletion proceeds.
