# Installing a Local Alpha Release

**Status:** The package artifact, checksum-verified updater, and tag-triggered GitHub Release workflow are implemented. A release is not complete until its published artifact passes clean-account validation.

## Requirements

- macOS or Linux;
- Node.js 22.13+ for normal/background-service operation, or 22.5–22.12 with `NODE_OPTIONS=--experimental-sqlite` for foreground operation;
- npm or pnpm; and
- the Pi executable installed, authenticated, and available as `pi` on `PATH` for live agent execution.

MinuCrew is a single-user, loopback-only local alpha. Do not expose its ports to another machine or an untrusted local user.

## Install

Download and install the immutable `.tgz` attached to the approved GitHub Release:

```bash
npm install -g <github-release-tarball-url>

# macOS background service
minu-channels start
minu-channels open

# Linux or explicit foreground operation
minu-channels run
```

The background lifecycle is currently supported on macOS. `start` installs or refreshes a data-directory-scoped user LaunchAgent when the service is stopped and starts it without enabling login startup. `start` and `open` reuse an already-running service and its saved launch environment, even when the calling shell has a different `PATH`; a stopped-service start refreshes that definition. `open` starts the service if needed and obtains a fresh authenticated browser launch through owner-private state. Use `stop`, `restart`, and `status` for normal lifecycle. An ordinary `restart` refuses while an agent turn is active; `restart --when-idle` stops admitting new turns, waits for turns already active at the boundary, and leaves queued or newly arriving Conversation work durable for processing after restart. It never silently stops or replaces Runtime sessions. Opt into login startup with `enable-login`, reverse it with `disable-login`, and unregister it with `remove-service`. Service removal preserves all product data. Use `minu-channels run` for explicit foreground operation; bare `minu-channels` remains a compatibility alias and Linux remains foreground-capable.

Choose the first Workspace source folder in browser onboarding. Passing an absolute Workspace path remains available as a non-interactive shortcut. Use `--no-open` to print the one-time browser URL instead of opening it automatically. The product advertises `http://minu-channels.localhost:47412/` while binding only to `127.0.0.1`; internal Conversations and control ports default to `47410` and `47411`. Use the printed bootstrap URL for the first browser login; afterward the web URL works while the browser cookie remains valid. Use `--data-dir` to create an independent installation.

Installing from a release tarball is supported. Installing directly from a Git branch or repository checkout is not a release installation because it may require source build tools and sibling repositories.

## API access and service environment

For an authorized API workflow, Skills can guide HTTP requests through the agent's existing shell tools. Required credentials must be available to the actual MinuCrew service process; selecting a Skill does not provide credentials, and terminal exports do not automatically reach the background service. Do not store credentials in repository files or public configuration.

Pi workers use Pi's own configured extensions and MCP servers, including its normal built-in integrations. Configure these in Pi rather than MinuCrew; enable codemode through Pi's settings when wanted. The former `pi-runtime.json` configuration and `--pi-config` override remain unsupported; existing files are not read or deleted. Skills selection and inherited environment handling remain unchanged.

Configured extensions execute trusted code with the host's permissions and must support headless RPC; MCP servers may start processes or connect to external services. Runtime launches Pi with `--approve`, so project-local configuration in the worker's working folder is trusted as well. Capability discovery can also load these integrations. Disposable live review follows Pi's configuration too; use an isolated Pi configuration when reviewing an untrusted setup. This is not an integration sandbox or a credential grant.

The actual service process must have the required integration credentials. Installing an update or restarting MinuCrew does not reload already-live Runtime workers; start a new agent session, or suspend/resume an idle managed worker under the updated Runtime, to load the new configuration.

## Inspect the installation

```bash
minu-channels --version
minu-channels paths
minu-channels doctor
minu-channels status
minu-channels update --check
```

`paths` and `doctor` accept `--data-dir` and `--json`. The doctor checks the Node version, supported platform, and private data-directory permissions.

## Upgrade to 0.0.6 and start the macOS service

Version 0.0.6 keeps source and review-mode ports separate from the installed product. Stop any older foreground MinuChannels process, download `minu-channels-0.0.6.tgz` and `SHA256SUMS` from the GitHub Release, verify the checksum, then install and start it:

```bash
npm install -g ./minu-channels-0.0.6.tgz
minu-channels --version        # must print 0.0.6
minu-channels doctor
minu-channels start            # install/refresh and start the user LaunchAgent
minu-channels status
minu-channels open             # authenticate the browser once (or after 30 days away)
```

`start` does **not** enable launch at login. Opt in only when wanted:

```bash
minu-channels enable-login
```

With login enabled the service starts on sign-in and stays available after sleep/wake. The persistent browser cookie survives ordinary service restarts and renews with use; you do not need to rerun `open` every few hours. It expires after 30 days without use, or if browser cookies or the owner-only `browser-session.key` in the data directory are removed. `open` is the recovery command in those cases.

The service uses the existing default data at `~/.minu/channels`; passing `--data-dir` selects an independent instance. Do not run foreground `minu-channels run` against the same data directory while the service is active. Use `minu-channels stop` before returning to foreground operation.

## Later upgrades

The built-in updater supports writable global npm installations. It downloads the release tarball and `SHA256SUMS` with bounded requests, verifies the exact artifact checksum, installs with lifecycle scripts disabled, and verifies the installed version. A selected running macOS service is quiesced only after verification, stopped without terminating Runtime workers, and restarted only after the installed version is verified. A selected service that was already stopped remains stopped. Foreground processes, other data-directory services, legacy or unverified live markers, source checkouts, unsupported package-manager layouts, and concurrent updates are refused. Interrupted update locks are recovered only after their owner process is confirmed dead.

When an update has pending database migrations, MinuCrew snapshots both its public collaboration database and private Relay database before applying them. The Conversation lifecycle migration adds lifecycle records without rewriting existing messages, sequences, rosters, or Runtime bindings; Conversations with no record remain Active. Do not run migrations manually against `~/.minu/channels`. See [Conversation lifecycle](conversation-lifecycle.md) for lifecycle behavior and archive guarantees.

1. Stop any foreground MinuCrew process; a running selected macOS service may remain running.
2. Back up the data directory.
3. Run the updater and confirm installation.
4. If the selected service was running, require the updater to report that it restarted successfully.
5. Verify Conversations, messages, agents, and configuration before removing the backup.

```bash
minu-channels update
# MinuCrew will verify the release and safely coordinate any running background service.
# Install this update? [y/N]

# Open a restarted macOS service
minu-channels open

# Linux/foreground alternative after update
minu-channels run

# Manual fallback:
npm install -g <new-github-release-tarball-url>
```

The confirmation defaults to **No**. Use `minu-channels update --yes` for intentional non-interactive automation; `--json` installation also requires `--yes`. Confirmation never bypasses installation-instance protection. If installation succeeds but service restart fails, the command reports the installed version and directs you to `minu-channels start`. Automatic rollback is not claimed; restore a compatible backup if a database migration makes downgrade unsafe.

Emergency recovery builds such as `0.0.27-recovery.0` may reject their own prerelease version before checking for updates. To leave such a build, use the manual fallback with a checksum-verified release tarball: let active work settle, stop the app, back up the existing product data, install the verified tarball, then start the app and verify Conversations and agents. Preserve the existing data directory and Runtime resume material; do not reset them or edit the installed bundles in place.

Database migrations run during startup. Before applying any pending local database migration, MinuCrew stops writers under its data-directory lock and creates owner-private, SQLite-consistent snapshots of every existing product database in `backups/before-migration-*/`. Migration backups also copy local image files from `attachments/` with owner-private permissions. These automatic snapshots supplement—not replace—the recommended complete stopped data-directory backup, which preserves the local profile, `attachments/`, and other product state. Restore that complete directory together so attachment metadata and bytes stay aligned. Downgrading an already-migrated data directory is unsupported; restore the pre-upgrade backup instead.

### Message-based delegation update

For the message-based delegation update, finish legacy delegated tasks before installing. Startup refuses conversion of unfinished tasks or broken message references; it does not replay them. Existing parent Runtime sessions retain their native tool declarations and need an explicit **New session with context** before using the simplified delegation tool. See [delegation upgrade behavior](native-thread-workflow.md#upgrade-existing-installations).

### Channel-to-Conversation update

The Conversation update renames the public and private SQLite schema in place while retaining the established `~/.minu/channels` directory and the `channels.db` filename. It preserves all existing opaque `channel_` IDs as Conversation IDs, so saved browser links redirect from `/channels/...` to `/conversations/...`; newly created records use `conversation_` IDs. The update also moves public collaboration and local-control endpoint paths to `/conversations/...` and `/local/conversations/...`. Stop any older foreground process before updating, keep the automatic backup until you have verified conversations, messages, agent bindings, and working folders, and restore the complete pre-update data directory rather than attempting a downgrade.

## Back up and restore

The default data directory is product-isolated from other Minu applications:

```text
~/.minu/channels/
```

Conversations never writes shared state directly beneath `~/.minu/`. Resolution order is `--data-dir`, `MINU_CHANNELS_HOME`, `$MINU_HOME/channels`, then the default above. The directory and its `run/` directory use owner-only permissions. A private `run/instance-lock.sqlite` holds a SQLite writer transaction for the full product lifetime, including recovery and removal of the compatibility `run/instance.lock/` owner marker. The OS releases the SQLite lock if the process exits or crashes. The lock database remains in place between launches; do not delete, replace or restore it while a process may still hold it. Live legacy markers and recent unfinished legacy markers remain protected. Stop older installations before upgrading: old versions do not participate in the SQLite lock, so simultaneous mixed-version launches are not supported. Use a distinct `--data-dir` for an independent concurrent installation.

Stop MinuCrew before copying it so the collaboration and private execution databases represent one consistent checkpoint.

```bash
cp -a ~/.minu/channels ~/.minu/channels.backup
```

To restore, stop MinuCrew, move the current directory aside, and copy the complete backup into its original location. Do not restore only one database: collaboration data, private agent-host state, and the local profile belong together.

## Reset

Stop MinuCrew and move the data directory rather than deleting it immediately:

```bash
mv ~/.minu/channels ~/.minu/channels.previous
minu-channels
```

The next launch creates a fresh local identity and opens browser Workspace onboarding. Remove the previous directory only after confirming it is no longer needed.

## Uninstall

Stop and unregister the background service (or stop the foreground process), then remove the global package:

```bash
# macOS service, when installed
minu-channels stop
minu-channels remove-service

npm uninstall -g @minu/channels
```

Uninstalling the package does not delete `~/.minu/channels`. Remove that directory separately only when its Conversations, messages, agent configuration, and bindings are no longer needed.

## Verification

Service shutdown has a focused source check:

```bash
pnpm exec tsc -b packages/control
node --test packages/control/dist/test/service-shutdown.test.js packages/control/dist/test/service-lifecycle.test.js
```

The shutdown check starts the actual service CLI with disposable data and offline adapters. It requires update-stop and supervised restart to retire unfinished control HTTP connections, exit with the expected status, remove readiness and installation markers, and release the data lock. Retained consumer connections must not keep the host alive after cleanup; their independent peer stays running. Gated cleanup checks require a concurrent SIGTERM to await the original cleanup and preserve the explicit stop's successful exit even during a supervised restart. These controlled checks run in backend CI on macOS and Linux; they do not exercise launchd itself, use a genuine model, or establish exact-artifact acceptance.

The release producer must provide a `SHA256SUMS` file beside the tarball. Verify the downloaded artifact before installation using the platform's SHA-256 utility. The tag workflow prepares a draft release; keep it non-public/non-latest until its exact uploaded artifact passes acceptance. The release is not complete until the installed artifact has been tested from a clean account, reopened against its own persisted data, and used to receive a genuine Pi response. After recording that evidence and confirming all PR, post-merge and tag-workflow checks passed, publish the draft as the latest release. Never move an existing tag or replace its assets to incorporate a fix.
