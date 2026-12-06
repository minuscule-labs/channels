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
  --port 47415 \
  --agent builder=codex
```

Repeat `--agent reviewer=claude-code` or use `pi` only after installing/logging into the corresponding harness. Agent keys are stable operator slots. Removing a flag does not silently delete or disable a persisted slot. Changing the adapter of an existing slot requires an explicit new slot; ordinary agent settings remain a separate supported configuration flow. Existing disabled identity, workspace membership, configuration or availability is not reset by startup.

For a disposable loopback preview, use `--origin http://127.0.0.1:47415` and a temporary data directory. The public origin is pinned to the hosted profile; do not change it casually for existing data. The listener is loopback-only. A remote browser needs an approved HTTPS reverse proxy forwarding the original Host/Origin, cookies, request bodies and unbuffered long-lived SSE responses. Concrete target/proxy/TLS acceptance remains to be recorded; loopback success does not establish it.

The CLI prints a short-lived first-owner setup link when setup is incomplete. Open it from the operator terminal, create the owner account and workspace, then use the normal Team login/invitation flow. Treat the setup link as a one-time access proof; do not paste startup logs containing it into shared conversations. Invitations are shareable links, with no email delivery dependency.

## Operation and restart

Browser closure does not own the foreground service process. Keep the process running while agents work. Ctrl-C/SIGTERM invokes app shutdown; a future reviewed service-manager installation can own the process independently. This task does not install or restart any service.

Start and Stop use existing process-local request-ID receipts. Retries within the same process reconcile the original action. After service restart a missing receipt means unknown, not permission to blindly repeat a launch. Refresh actual agent state and decide explicitly. Disabled availability blocks new use; Stop remains available for an existing agent. Normal idle session ownership is preserved and revalidated when restored.

For the manual stopped-service capture, validated new-directory restore, account recovery and explicit fresh-agent procedure, see [data backup and restore](../../crew-data-recovery.md).

Routine restart is not a consistent backup/restore proof. MC-10 must establish backup, restore and uncertain native-execution recovery before go-live, using the owner's additional requirements. Keep this preview on disposable state until those gates and genuine target acceptance pass.


## Browser operation

After signing in through Team, choose **Open Conversations**. Owners/admins create Conversations and choose workspace teammates/configured agents; active participants can send messages and use Start/Stop. Workspace agents default enabled; admins manage Enable/Disable in Team. Native source folders, provider configuration, terminals, account libraries, new workspace creation and destructive deletion remain operator/deferred functions in this V1.

Open Conversations stream updates immediately; inbox and background navigation refresh every30seconds and on focus. Browser caches/drafts are isolated by service/account, and switching/signing out clears the active page. For an uncertain action, inspect the existing receipt/current state instead of issuing an automatic replacement. The service process owns accepted work independently of the browser.
