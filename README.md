# MinuCrew

MinuCrew is a local-first collaboration app where humans and coding agents work together in shared Conversations.

It runs on one computer, stores product data locally, and uses [MinuRuntime](https://github.com/minuscule-labs/runtime) to execute isolated agent sessions through Pi.

> [!IMPORTANT]
> The desktop release is a single-user, loopback-only alpha for macOS and Linux. Keep its ports private.
>
> The separate [hosted pilot](docs/plans/crew-single-server/operator.md) uses dedicated state and team accounts. See [ways to connect](docs/plans/crew-install-https/access.md) for local testing, private access, tunnels and native HTTPS. Deployed-host acceptance is still pending.

## What it includes

- Persistent Workspaces, Conversations, messages, and membership
- Flat Workspace folders for organizing Conversations, with Unfiled navigation and remembered collapse state
- Message-based threads with isolated agent sessions and a fixed creation-time public-context snapshot
- Reusable Conversation presets with roles, model/effort defaults, and collaboration guidance
- Reusable human, agent, and service identities
- Live updates, mentions, Markdown, Mermaid diagrams, syntax highlighting, and code-copy controls
- Image attachments with picker/paste/drop, durable local storage, and capability-gated vision for owned Pi agents
- Per-agent instructions, Skills, harness, provider, model, and reasoning settings
- Compact **Agent**, **New session**, and **Inspect** menus with explicit Start, full Stop, resume-first Restart with Conversation recovery, context replacement and read-only diagnostics
- Durable native Pi session journals and retained resume metadata; failed resumes never silently create a replacement session
- Conversation **Snooze**, **Archive**, and explicit **Reopen** lifecycle controls
- Explicit permanent Conversation deletion with confirmation and owned managed-session cleanup
- Workspace and Conversation administration with native folder selection
- Product-isolated local storage, recovery, locking, and checksum-verified updates
- A self-contained release package with the web app, migrations, and pinned Runtime

See [Product boundary](docs/product-boundary.md) for what belongs to the MVP and what remains future work. See the [web bundle performance backlog](docs/web-performance.md) for the deferred client-load optimization plan.

Product branding is MinuCrew; existing `minu-channels` commands, package/artifact names, local data paths, service identities, and API/MCP contracts remain unchanged.

## Install a release

Requirements:

- macOS or Linux
- Node.js 22.13+ recommended; foreground operation on 22.5–22.12 requires `NODE_OPTIONS=--experimental-sqlite`
- Pi installed, authenticated, and available as `pi` on `PATH`

Download the `.tgz` and `SHA256SUMS` from the approved [GitHub Release](https://github.com/minuscule-labs/channels/releases), verify the checksum, then install:

```bash
npm install -g ./minu-channels-0.0.28.tgz

# macOS background service
minu-channels start
minu-channels open

# Linux or explicit foreground operation
minu-channels run
```

On macOS, `start`, `stop`, `restart`, `status`, and `open` manage a user-owned background service. `restart` refuses while an agent turn is active; `restart --when-idle` stops admitting new turns, lets already-active work finish, and leaves queued Conversation work durable for recovery after restart. A checksum-verified global npm `update` safely coordinates the selected service and restarts it only when it was previously running; foreground or unrelated service instances block executable replacement. Login startup remains off until `minu-channels enable-login`; `disable-login` reverses it, and `remove-service` unregisters the service without deleting product data. `minu-channels run` is the explicit foreground command, while bare `minu-channels` remains its compatibility alias.

The authenticated browser opens first-run onboarding. Choose a local source folder and name to create your first Workspace and its empty **General** Conversation; the source path remains private.

Useful commands:

```bash
minu-channels --version
minu-channels paths
minu-channels doctor
minu-channels status
minu-channels update --check
```

For installation, upgrades, backup, restore, reset, and uninstall instructions, see [Installing a local alpha release](docs/local-release.md).

## Run from source

For an isolated, authenticated local container installation with persistent Docker storage and installed Codex/Pi tooling, see [Local Docker/Compose preview](docs/plans/crew-docker-preview/operator.md). It publishes only on this computer's loopback interface; it is a separate preview from the native alpha above.

This repository expects the [`runtime`](https://github.com/minuscule-labs/runtime) repository beside it:

```text
minuscule-labs/
├── conversations/
└── runtime/
```

Install dependencies in both repositories, then start a persistent local Workspace:

```bash
pnpm install
pnpm local
```

Normal launch opens browser onboarding when no Workspace exists. Passing a path remains a non-interactive shortcut that creates the initial Workspace and Builder agent. Use `.` for the current directory, `--workspace-name` to override the inferred name, `--no-open` to print the one-time browser URL, or `--data-dir` for an independent installation.

For UI review against a copy of your current conversations, without stopping or upgrading production:

```bash
pnpm dev:snapshot
pnpm dev:preview
```

This uses separate data and ports, live UI refresh, and disables all agent execution. See [local development alongside production](docs/local-development.md) for setup, refreshing the copy and isolation details.

For a persistent development app rooted in this checkout:

```bash
pnpm dev
```

Development state is isolated at `~/.minu/channels-dev` and survives restarts. Clear it explicitly while the development app is stopped:

```bash
pnpm dev:reset
```

For a disposable seeded review environment, use `pnpm dev:review`. For the disposable review flow with genuine Pi execution:

```bash
pnpm dev:live -- --cwd /absolute/path/to/workspace
```

## Local data and security

The default data directory is:

```text
~/.minu/channels/
```

Override precedence is `--data-dir`, `MINU_CHANNELS_HOME`, `$MINU_HOME/channels`, then the default. Collaboration data and private execution configuration are stored separately inside this product directory with owner-only permissions.

The production app binds its sockets to `127.0.0.1` and advertises `http://minu-channels.localhost:47412/`. The reserved `.localhost` name stays on this computer and gives Conversations its own browser-cookie namespace. Internal Conversations and control ports default to `47410` and `47411`. All three ports remain configurable.

A one-time browser bootstrap enforces Host and Origin policy and protects direct collaboration traffic with a private service credential. Agent instructions, source paths, Runtime sessions, and credentials are not exposed through public collaboration metadata.

## Local MCP

The local stdio adapter exposes status inspection, scoped message retrieval/search and delegated-human message-thread creation using keys managed in Workspace Settings → Integrations. **Read messages** is an independent opt-in permission; existing inspection keys gain no content access. **Create threads** is a separate opt-in permission requiring the key owner’s active parent participation. The tools use the same loopback API. Separate, default-off routine permissions allow listing routines and runs, scheduling prompts, or managing and running them as the human owner in selected Conversations. See [private client setup and source usage](docs/local-mcp.md). Inspection works with the v0.0.48 API; content and thread tools require the updated source API. The installed release is unchanged until a packaged update.

## Architecture

```text
Browser ⇄ Conversations HTTP/SSE ⇄ agent host ⇄ MinuRuntime ⇄ Pi
```

The public Conversations core remains communication-only. The product composes it with private agent configuration, Relay delivery, local control, and the independently reusable MinuRuntime execution layer.

Workspace agents can participate in multiple Conversations. Each Conversation binding owns an isolated Runtime session and transcript. Addressed messages wake agents; ordinary messages in a two-participant human-agent Conversation implicitly address the sole agent.

Relay delivery uses one absolute per-trigger retry budget across Runtime and Conversation operations. Transient network, timeout, `408`, `425`, `429`, and `5xx` failures retry within that budget; other authenticated `4xx` responses are permanent. If a generic public terminal outcome cannot be committed, the private Relay store atomically records a sanitized dead letter and advances the durable cursor so poison delivery cannot block later work.

## Packages

- `core` — Conversation model, storage interface, HTTP/SSE service, and client
- `storage-drizzle` — durable Drizzle/libSQL collaboration storage
- `relay` — ordered agent wake-up, context, recovery, and response delivery
- `relay-storage-drizzle` — private agent configuration and Runtime bindings
- `control` — local supervision, authenticated browser gateway, and updater
- `web` — React product client

These are internal boundaries of one product, not separate services users must coordinate.

## Documentation

- [Local release installation and operations](docs/local-release.md)
- [Release process](docs/releasing.md)
- [Distribution model](docs/distribution.md)
- [Product boundary and architecture](docs/product-boundary.md)
- [Execution configuration](docs/execution-configuration.md)
- [Conversation presets](docs/conversation-presets.md)
- [Participant recovery and diagnostics](docs/participant-recovery.md)
- [Conversation folders and organization](docs/conversation-folders.md)
- [Conversation lifecycle and archive behavior](docs/conversation-lifecycle.md)
- [Permanent conversation deletion](docs/conversation-deletion.md)
- [Conversation threads and context](docs/conversation-threads.md)
- [Skills](docs/skills.md)
- [Web client MVP](docs/web-client-mvp.md)
- [Control API and development details](packages/control/README.md)

## Development checks

While developing, run affected files rather than every suite:

```bash
# Backend: compile the affected package, then run its relevant test file.
pnpm exec tsc -b packages/control
node --test packages/control/dist/test/agent-actions.test.js

# Web unit test filename filter; add -t "test title" to narrow further.
pnpm web:test agent-actions

# One browser spec, optionally narrowed by title.
pnpm web:test:browser participant-sidebar.spec.ts --grep "uncertain participants"
```

Follow the [development verification guidance](AGENTS.md) for focused local checks. Draft PRs skip CI runners. Ready PRs run Linux backend, web, browser and package checks. Browser CI uses three isolated, single-worker shards. Each shard builds the production web assets once and reuses them across its fixtures. CI uploads timing reports as `browser-results-1`, `browser-results-2` and `browser-results-3`. New PR pushes cancel superseded runs.

On `main`, **Check PR results** links to the passing run if the merged files match the tested PR. Otherwise the full Linux suite runs. See [release verification](docs/releasing.md) for the matching rules.

For macOS backend, terminal and sandboxed browser checks, select **Actions → CI → Run workflow** and choose the branch, or run `gh workflow run ci.yml --ref <branch>`. This manual run is independent of PR and release checks.

The unfiltered commands below remain available for integration checks, not as a per-edit checklist:

```bash
pnpm check
pnpm test
pnpm web:test
pnpm web:test:browser
```

Release maintainers should follow [Releasing MinuCrew](docs/releasing.md).

## License

MinuCrew is licensed under the [Apache License 2.0](LICENSE).
