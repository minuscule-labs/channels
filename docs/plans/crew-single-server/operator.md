# Single-server foreground preview

For the focused SST/EC2 infrastructure foundation, see [MC30 operator setup](../crew-ec2-foundation/operator.md). It prepares the host/storage only; application installation, HTTPS and target acceptance remain separate gates.

The [MC31 installation guide](../crew-install-https/operator.md) adds exact source builds, guarded boot mounting, systemd and HTTPS configuration. Source validation does not replace the pending approved-host acceptance.

This guide covers the foreground MC-09 preview. The reviewed UI slice serves the existing Conversation app after Team login, with shared history, search, images, live selected conversations and configured-agent Start/Stop. Both backend and UI have passed required integration CI; genuine native proofs and remaining external-host/recovery gates are recorded separately. No installed local service needs to be stopped or migrated.

## State and execution

Use a dedicated service OS account and a new explicit data directory. The app refuses local/preview profiles and unmarked existing databases. It persists public conversation data, private accounts/session ownership, attachments, a hosted profile and a private authentication key. The current data-directory lock prevents two processes opening the same profile.

Configured workspace agents run installed harnesses with the service OS user's full file and command permissions. A working directory is not a sandbox. Install only the repositories, tools and provider credentials intended for the trusted small-team preview under this account. Provider login remains the harness's normal operator flow; Crew does not collect provider passwords in the browser.

## Source-checkout launch

Use the repository's pinned Runtime revision from `runtime-source.json`, built in a separate checkout. Do not rebuild or move unrelated development/native sessions. Build the affected Control packages and existing web assets before launch:

```sh
pnpm exec tsc -b packages/control
pnpm web:build
```

Launch a foreground process, substituting a dedicated data directory, existing intended source folder and built pinned Runtime directory:

```sh
MINU_RUNTIME_ROOT=/path/to/pinned/runtime node packages/control/dist/src/hosted-cli.js \
  --data-dir /path/to/dedicated/crew-state \
  --origin https://crew.example.com \
  --cwd /path/to/intended/project \
  --port 47415
```

With no agent flags, a fresh workspace starts empty. After saving the recovery code, the first owner can create an agent or skip this step. Owners and admins can add agents later in **Workspace settings → Workspace agents**. Install and sign in to Codex, Claude Code or Pi as the service user. Crew checks the service PATH and asks Codex and Claude Code for their login status when the form opens or refreshes. Pi requires a provider-specific check. The browser receives status labels only. The server controls the project directory and keeps credentials private.

To preconfigure an agent, pass `--agent builder=codex`. Repeat the flag for other agents, such as `--agent reviewer=claude-code` or `--agent helper=pi`. A workspace with only device slots stays device-only. To allow server agents there, add a server slot explicitly.

Agent keys are stable. Browser-created names become lowercase keys with spaces replaced by hyphens. Removing a flag leaves saved agents in place, including any builder from an earlier release. Choose a new key to change harnesses. Restart preserves disabled agents and their settings. Creating an agent leaves it stopped until a participant chooses **Start agent**.

The listener defaults to `127.0.0.1`. Use `--host` and `--port` to control the bind address and port. Choose the public URL before first launch because the hosted profile pins it. See [ways to connect](../crew-install-https/access.md) for a disposable loopback preview, a tunnel, native `--tls-cert` and `--tls-key` flags, or a reverse proxy. Use HTTPS for every remote browser.

The CLI prints a private first-owner setup link when setup is incomplete. It stays valid until used or replaced on restart. Open it from the operator terminal, create the owner account and workspace, then use the normal Team login/invitation flow. Keep startup logs containing the link private. Invitations are shareable links, with no email delivery dependency.

## Operation and restart

Browser closure does not own the foreground service process. Keep the process running while agents work. Ctrl-C/SIGTERM invokes app shutdown; a future reviewed service-manager installation can own the process independently. This task does not install or restart any service.

Start and Stop use existing process-local request-ID receipts. Retries within the same process reconcile the original action. After service restart a missing receipt means unknown, not permission to blindly repeat a launch. Refresh actual agent state and decide explicitly. Disabled availability blocks new use; Stop remains available for an existing agent. Normal idle session ownership is preserved and revalidated when restored.

For the manual stopped-service capture, validated new-directory restore, account recovery and explicit fresh-agent procedure, see [data backup and restore](../../crew-data-recovery.md).

Routine restart is not a consistent backup/restore proof. MC-10 must establish backup, restore and uncertain native-execution recovery before go-live, using the owner's additional requirements. Keep this preview on disposable state until those gates and genuine target acceptance pass.


## Browser operation

After signing in, owners and admins can create conversations and choose teammates and agents. Participants can send messages and start or stop agents. Owners and admins manage availability in **Workspace agents**. Native source folders, provider configuration, terminals, account libraries, new workspace creation and destructive deletion remain operator/deferred functions in this V1.

Open Conversations stream updates immediately; inbox and background navigation refresh every30seconds and on focus. Browser caches/drafts are isolated by service/account, and switching/signing out clears the active page. For an uncertain action, inspect the existing receipt/current state instead of issuing an automatic replacement. The service process owns accepted work independently of the browser.
