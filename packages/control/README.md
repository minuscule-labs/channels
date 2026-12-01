# @minu/channels-control

**Status:** Transitional internal MinuCrew agent-host package; not planned as an independently published product in the MVP.

Authenticated, loopback-only, presentation-safe boundary used by the current MinuCrew local composition. Product review established that normal work should follow `UI ⇄ Conversations ⇄ agent host ⇄ Runtime`; this package is limited to browser-session bootstrap, private product setup, safe local presentation status, diagnostics, and composition support. Its Relay/control/private-storage responsibilities will be consolidated behind an internal agent-host boundary during the live-agent vertical slice.

The current API keeps normal work out of control while supporting private product setup:

```http
GET   /local/session
GET   /local/health
GET   /local/capabilities
GET   /local/conversations/:conversationId/agents
GET   /local/conversations/:conversationId/working-folders
PUT   /local/conversations/:conversationId/working-folders
POST  /local/conversations/:conversationId/agents/:identityId/start
POST  /local/conversations/:conversationId/agents/:identityId/replace
POST  /local/conversations/:conversationId/agents/:identityId/stop
POST  /local/conversations/:conversationId/agents/:identityId/open-diagnostic
GET   /local/workspaces/:workspaceId/config
PATCH /local/workspaces/:workspaceId/config
PATCH /local/workspaces/:workspaceId/agents/:identityId/config
GET   /local/workspaces/:workspaceId/runtime-options?adapter=:adapterId
GET   /local/workspaces/:workspaceId/agents/:identityId/runtime-options
PUT   /local/workspaces/:workspaceId/agents/:identityId/runtime-options
```

It combines the public Conversation roster with private binding and Runtime reachability internally, then returns only UI-safe state:

- stable Workspace, Conversation, and identity IDs;
- `unbound`, `idle`, `running`, `disconnected`, `offline`, `stopped`, `disabled`, or `uncertain` state;
- wake policy;
- start for unbound or stopped agents, replace for eligible idle/offline/legacy-disabled bindings, and stop for active bindings when managed execution is available;
- disabled steering flags plus capability-gated interruption and existing-session reconnect;
- last verification timestamp when available.

Workspace configuration list responses return only `configured` booleans, status, the Runtime adapter display label, and bound-Conversation counts. Root URI and notes-folder routing remain write-only. Protocol v5 added an authenticated agent-specific Runtime-options endpoint that discovers currently available model labels and reasoning choices from the configured adapter. Protocol v6 adds a persisted Workspace model allowlist scoped to that adapter, filters agent selectors, and rejects newly configured or launched models that have been disabled. Protocol v7 adds sanitized harness skill discovery and per-agent selected skill ids; native skill paths and contents remain inside Runtime, and changes apply only to newly started sessions and **New session** replacements. Protocol v12 distinguishes a confirmed offline worker from a reachable-but-detached binding and uncertain status verification. Protocol v13 marks whether the bounded Relay queue count is exact, allowing clients to distinguish exact counts from a still-scanning backlog. Protocol v14 adds a versioned live-session capability projection with only **Available**, **Unavailable**, or **Not verified** states. Control queries the reachable Runtime session with the existing bounded status timeout; absent, failed, timed-out, or malformed queries remain Not verified rather than being mislabeled unsupported. Protocol v15 adds an explicit owner/admin-only local diagnostic action, bounded by live capability verification and returning only a fixed completion state. Protocol v16 adds a no-store, owner/admin-authorized single-agent detail read so the local agent page can display saved inline instructions and Runtime/model/reasoning/skill launch selections. Protocol v17 adds owner/admin-authorized Conversation working-folder read/replace endpoints. They return Workspace-relative paths only; folders guide new agent sessions and are explicitly advisory, not a filesystem sandbox. Protocol v18 adds the UI-safe stopped state and resumable explicit Start semantics, while persisting `with_context` versus `fresh` session policy and applying a sequence boundary to Fresh sessions. Context mode and all Runtime session references remain private. Runtime option discovery also carries sanitized effective model and reasoning defaults. When available, Conversations preselects its preferred `openai-codex` / `gpt-5.6-sol` / `medium` launch profile for unset selectors; otherwise it falls back to the discovered effective values instead of showing an opaque fallback choice. Managed instruction references remain opaque. Public Conversation APIs, list responses, audit events, diagnostics, and errors never return these private values; Runtime session IDs, leases, credentials, local roots, tool/provider internals, and private database paths remain private.

## Authored instructions and playbooks

Owner/admin-authenticated private draft, publish, archive, history, and effective-context APIs are documented in [Authored content](../../docs/authored-content.md). Workspace/Conversation Settings provide management UI. New agent sessions receive pinned published standing instructions; existing workers retain their launch manifest, and private inspection distinguishes Applied/Pending/legacy state. Authenticated own-request publication observations are available through a read-only GET receipt; they grant no send/retry authority. Explicit publication POST is implemented behind a default-off private service option; no CLI opt-in was added. T5/T6 bounded engineering and I1 startup wiring are independently accepted. `LocalProductAppOptions` and `LocalControlDaemonOptions` forward `authoredSkillPublicationEnabled`; only explicit true enables the existing gate, omitted/false remains disabled. A separate member-authorized `GET /local/conversations/:id/authored-skill-catalog` projects published Conversation/Workspace metadata, skill-only pinned-session hints and sanitized configured Harness IDs; `availability: "not_checked"` remains discovery, not execution authority. The gated `/skills` picker/selection/recipient-validation/submission/original-receipt flow is independently accepted, including F5/F6 recipient-preservation corrections. `features.authoredSkillPublication` reports the existing gate without enabling it. Default hosts cannot publish authored requests without trusted explicit startup opt-in. No CLI/environment/persisted toggle or actual installation activation was added. T7's four bounded authorized genuine-agent/Notes positive outcomes are independently verified (see the canonical title-input observation); remaining denial/CI/owner-usability/release gates are unwaived. Harness invocation remains unsupported and existing native selection/autonomy is unchanged.

## Exports and executable

- `@minu/channels-control/contracts` — browser-safe DTOs.
- `@minu/channels-control/client` — browser-safe HTTP client.
- `@minu/channels-control/server` — Node loopback service, HTTP server, and session primitives.
- `@minu/channels-control/daemon` — real local composition over Conversations HTTP and Relay storage.
- `@minu/channels-control/review` — disposable seeded review backend.
- `minu-channels` — persistent foreground product launcher with production web serving.
- `minu-channels-control` — local control launcher executable.
- `minu-channels-review` — coordinated developer review launcher.

The daemon opens the private Relay database, connects to the public Conversations endpoint, accepts structural status-only or managed Runtime adapters, restores reachable bindings under leases, and always enables browser-session authentication. Transient startup verification failures retry with capped backoff. If system sleep lets a lease expire, the host retires stale routing and generation-safely reacquires and reattaches the same reachable Runtime session without starting or stopping a worker. Confirmed dead workers remain offline. Production launchers emit only typed, allowlisted restore and lease outcomes; raw Runtime errors, session identifiers, endpoints, tokens, and transcript paths are excluded. Managed adapters may start one isolated session per `(Workspace, Conversation, agent)` and are connected to normal Conversation delivery by the internal agent host. Browser bundles continue to import only `client` and `contracts`.

## Browser-session launch

The launcher creates a 256-bit, one-time launch code with a 60-second default lifetime. Redeeming it at the loopback bootstrap endpoint:

1. consumes the code exactly once;
2. issues a separate random browser session bound to the configured stable human identity in an `HttpOnly`, `SameSite=Strict` cookie;
3. redirects to the clean configured web URL with `Referrer-Policy: no-referrer`.

`GET /local/session` returns only the bound public identity id. The composer verifies that it is an active human participant and uses it automatically; arbitrary `Send as` selection is unavailable. The browser session credential is never placed in a URL. In the persistent local product, a signed `HttpOnly` cookie survives service restarts using an owner-only `browser-session.key` in the data directory. It expires after 30 days of inactivity and renews on authenticated API requests once halfway through that window. Deleting the key and restarting the service revokes existing sessions (a new key is created at startup); protect it like other local credentials. Disposable review/control daemons without a persistent key continue to use eight-hour in-memory sessions. The product advertises the reserved `minu-channels.localhost` hostname on both bootstrap and web URLs so its cookies are isolated from unrelated local development apps. Explicit `localhost`, `127.0.0.1`, and `[::1]` configurations remain accepted, but cookies do not cross those hostname aliases.

Session lifecycle events are emitted through a sanitized audit hook. Events record action, outcome, timestamp, and a bounded rejection reason—never launch codes, cookies, Runtime identifiers, or private configuration.

## Develop and review the current app

From the repository root:

```bash
pnpm dev
```

This builds the sibling Runtime and MinuCrew workspace, starts the persistent local app with Vite, and uses the current checkout as its Workspace root. Development state is isolated at `~/.minu/channels-dev`, survives restarts, and never shares the production `~/.minu/channels` directory. Runtime sessions still start only through an explicit browser action. Use `pnpm dev -- --no-open` for a manual one-time URL, and pass custom ports after `--` if defaults are occupied. Stop the app before explicitly clearing only its development state with `pnpm dev:reset`; reset refuses an active instance or redirected/symlinked development directory.

Use `pnpm dev:review` or its explicit alias `pnpm app:review` for the disposable seeded simulation. Review mode coordinates temporary Conversations and Relay storage, authenticated local control, a real `ConversationRuntimeRelay`, and Vite. It seeds `@you`, `@builder`, and `@reviewer`, sample messages, a simulated builder binding, and an unbound reviewer. The `review-mode` Runtime response is deterministic—not live model execution—and Ctrl-C removes its temporary data. `pnpm web:dev` remains frontend-only.

For fresh persistent local use with genuine Pi from source:

```bash
pnpm local
```

The packaged macOS CLI also supports `minu-channels start`, `stop`, `restart`, `status`, `open`, `enable-login`, `disable-login`, and `remove-service`. Run `minu-channels enable-login` once to keep the background service available after logging in or reopening your laptop; an existing authenticated tab no longer needs `minu-channels open` after an ordinary restart. Background registration is scoped to the resolved data directory, never enables login startup implicitly, uses argument-only `launchctl` calls, and keeps bounded owner-only service output beneath that data directory. `open` exchanges its short-lived browser bootstrap URL through owner-private files rather than process arguments or service metadata. Removing the service preserves product data. Linux service supervision remains a separately gated adapter; foreground operation continues to support macOS and Linux.

The source command uses the dedicated `minu-channels` foreground entry point with owner-only persistent state under `~/.minu/channels`. First launch creates the stable local human identity and opens browser onboarding; selecting a private source folder provisions the first Workspace and empty **General** Conversation. Passing `--cwd /absolute/path/to/workspace` remains a non-interactive shortcut that also seeds the configured but stopped `@builder` agent. It stores a versioned local profile, collaboration in `channels.db`, and restricted agent-host state in `relay.db`. Later launches validate and reopen the same records rather than reseeding them. `--data-dir` selects an independent installation. The process serves the production web build, proxies collaboration/control/SSE traffic through one loopback URL, and retains browser bootstrap, audit output, live Pi integration, and coordinated Ctrl-C shutdown. `minu-channels run` is the explicit packaged foreground form; bare `minu-channels` remains a compatibility alias. On macOS, ordinary background `restart` refuses while agent work is active; `restart --when-idle` uses an owner-private filesystem broker to quiesce Relay admission, finish only turns already active at the boundary, and preserve queued work and existing Runtime sessions for post-restart recovery. Broker responses contain aggregate counts only. The checksum-verified global npm updater may coordinate that selected service after artifact verification, but it refuses foreground or unrelated service instances, restarts only a previously running service, and does not claim automatic rollback. Vite remains review/development-only.

No hosted database is required for local MVP use. Collaboration database adapters are independent of the private agent-host store; PostgreSQL and other adapters remain documented future work.

For the disposable genuine Pi vertical slice:

```bash
pnpm dev:live -- --cwd /absolute/path/to/workspace
```

The persistent `pnpm dev` command and disposable `pnpm dev:live` command build the sibling MinuRuntime repository, load `PiAgentRuntime`, and seed private root, instructions, and `pi` adapter configuration without creating a session. Workspace settings discover Pi models and persist optional provider/model plus reasoning selections as the reusable agent's launch profile. The owner explicitly clicks **Start** for `@builder`; the agent host then starts Pi with the configured directory, `appendSystemPrompt`, model, and reasoning level; persists and leases the private binding; advances the new binding past historical Conversation messages; and starts Relay. A later `@builder` message produces a genuine response through Conversations. **New session with context** and **Fresh session** create distinct sessions from current private configuration only when Conversation agent work is idle, capture the activation boundary before Runtime launch, generation-fence the previous binding, rebuild Relay, and best-effort retire the prior Runtime. Fresh excludes messages through that boundary from future prompts; later messages remain eligible. **Stop agent** interrupts active work and pauses Relay at a recorded boundary without destroying the current managed Runtime session; later messages wait for explicit **Start agent** to resume the same session. **Reconnect** remains distinct and reattaches only a detached existing session. Confirmations warn that external tool or filesystem effects cannot be rolled back. `pnpm app:live` is the explicit alias. Disposable live shutdown stops sessions created by that composition.

## Run services individually

Build first, start Conversations and the web client, then launch control:

```bash
pnpm build
export MINU_CHANNELS_SERVICE_TOKEN="$(openssl rand -hex 32)"
pnpm serve --service-token "$MINU_CHANNELS_SERVICE_TOKEN"
pnpm web:dev
pnpm control --human-identity-id <stable-human-id> \
  --conversations-service-token "$MINU_CHANNELS_SERVICE_TOKEN"
```

The default composition uses:

```text
Conversations: http://127.0.0.1:47410
Web:      http://minu-channels.localhost:47412/
Control:  http://127.0.0.1:47411
Relay DB: ~/.minu/channels/relay.db
```

Use `--no-open` to print the short-lived one-time launch URL instead of invoking the platform browser opener.

Runtime integrations stay optional and structural:

```bash
pnpm control --human-identity-id <stable-human-id> --runtime-adapter \
  'pi=/absolute/path/to/runtime/packages/pi/dist/src/index.js#PiAgentRuntime'
```

A loaded export may be a constructible class or an object with `status(sessionId)`. A module may instead expose `localControlRuntime`, a default runtime object, or `createLocalControlRuntime()`. Status-only adapters support projections; adapters also exposing `start`, `send`, and `messages` support explicit session start and Relay execution. Adapter modules are trusted local code and are loaded only when explicitly configured.

## Local hardening

- Binds only to `127.0.0.1` or `::1`.
- Rejects non-loopback `Host` headers.
- Rejects browser origins unless explicitly allowlisted.
- Requires a private bearer credential on the direct collaboration listener.
- Requires an authenticated browser session at the production web gateway and binds the browser actor identity server-side.
- Limits writes to bounded JSON private-configuration endpoints authorized for the bound active Workspace owner/admin.
- Uses bounded Runtime/client waits, no-store responses, and sanitized errors.
- Stores private Relay state only in a local file URL.

Loopback plus a bound browser session is still not hosted-user authentication. It prevents accidental UI impersonation and authorizes machine-local private configuration plus explicit Runtime start/replace/stop; it cannot authorize direct public Conversations API requests. The local owner/admin creation flow inside Manage Conversation participants uses existing public Conversations identity/member APIs and therefore remains advisory until hosted authentication exists; only its inline Runtime/persona step crosses authenticated private control, and identity creation is not added to that control plane. Lifecycle operations emit secret-free accepted/rejected audit events and are restricted to active owner/admin browser sessions, active Conversation agents, local directories, and registered managed adapters. The user-facing **New session with context** and **Fresh session** actions use generation compare-and-swap replacement and refuse active Conversation work. Stop interrupts/fences the current session but retains its Runtime metadata and generation for explicit resume; failure to verify Stop remains fail-closed and does not auto-resume. Reconnect remains available only for one detached, still-reachable existing Runtime session and preserves its binding generation, transcript, and Conversation cursor; intentionally stopped sessions use **Start agent**, while unreachable or irrecoverable sessions require an explicit new-session action. Steering and interactive takeover remain disabled until adapter-provided authenticated capabilities exist. Do not expand this package into a parallel browser work API; normal work and safe operational results belong in Conversations.
