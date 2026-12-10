# MC-31 — First installation and HTTPS

This guide follows the accepted [EC2 foundation](../crew-ec2-foundation/operator.md). It prepares one explicit Crew installation with its existing Runtime pin, persistent local SQLite/attachments and server-side harnesses. The installer does not provision AWS, change DNS, obtain certificates, start services or authenticate a provider. See [deliberate upgrades and restore-based rollback](../crew-safe-upgrades/operator.md) for compatible maintenance-contract hosts; MC32 owns broader operations/upgrades; MC10 owns backup scheduling/policy; MC33 owns deployed multiplayer/reconnect acceptance.

## Prepare a reviewable local bundle

From `infra/crew-ec2`, choose an exact accepted Crew source commit and read its `runtime-source.json`. The renderer requires the existing Runtime pin of the checkout containing the renderer; it does not silently upgrade it. For example, this base's Runtime is `65815a2a28526dc53378b12c13c89c3c598b0062`. Supply the intended public origin before the first startup; Crew binds its hosted profile to that origin.

```sh
crew_commit=REPLACE_WITH_ACCEPTED_40_HEX_COMMIT
runtime_commit=65815a2a28526dc53378b12c13c89c3c598b0062
pnpm install:render \
  --origin https://crew.example.com \
  --crew-commit "$crew_commit" \
  --runtime-commit "$runtime_commit" \
  --project demo \
  --agent builder=codex \
  --node-path /usr/local/bin/node \
  --pnpm-path /usr/local/bin/pnpm \
  --output install-rendered
```

The placeholders must be replaced with actual reviewed values. The new output directory contains private-mode configuration and installation templates, with no credentials or provider keys. Existing output is refused. Keep it ignored/private and review its origin, pins, relative project path, executable paths and unique supported agent slots. Repeat `--agent reviewer=claude-code` or `--agent helper=pi` only for intended server harnesses. Agent slots do not install the harnesses.

Local source checks are `pnpm check:shell`, `pnpm check:install`, and `node --test test/install.test.mjs test/install-data.test.mjs`. Existing infrastructure type checks require the foundation's frozen dependency/provider initialization. Linux CI additionally verifies the actual units in a temporary systemd root and validates the rendered Caddyfile with an extracted binary, without installing/starting services.

## Approved host prerequisites

Actual installation waits for the approved MC30 host, account/region/size, hostname/DNS and intended harness choices. Connect through the chosen SSM operator session. Keep the reviewed bundle under a root-controlled path such as `/root/crew-install-bundle`, not a world-writable `/tmp` ancestry, and make its files root-owned. Do not paste setup/recovery links or private logs into shared output.

The host needs an explicitly installed **Node 22.17.1 or newer within Node 22**, pnpm **8.15.5**, Git, tar, `runuser`, `useradd`, Python/build tooling needed by native dependencies, Caddy and logrotate. Use reviewed packages/binaries and record their versions. Node and pnpm paths and their resolved targets must be root-controlled. The selected Node directory is placed first in the service/build PATH so `env node` harnesses use that installation. Avoid a user-writable nvm/pnpm binary for a root installation.

Package preparation itself can start distribution services; on the fresh approved host, keep `caddy.service` masked while installing its package and unmask it only when deliberately activating the reviewed configuration. This task does not perform those host operations. The installer writes a Caddy drop-in selecting `/etc/minucrew/Caddyfile`, preserving the distribution's original Caddyfile, and never restarts Caddy.

Complete MC30's explicit new-volume initialization or retained ext4 mount first. Before installing, verify the exact EBS ID and the existing private `state`, `home`, `projects` and `backups` directories. Retained UID/GID mismatches must be resolved explicitly; the installer/readiness guard never recursively changes existing data ownership. Clone the intended working project as `crew` into `/srv/minucrew/projects/demo` before the first launch. This working repository is separate from the immutable Crew/Runtime source releases.

## Exact source installation

Prepare **standalone root-owned clean clones** at paths such as `/root/crew-sources/crew` and `/root/crew-sources/runtime`, with HEADs at the exact reviewed commits. Sources, their ancestors and `.git/config` must be root-controlled; worktree `.git` indirection is refused. Use the operator's supported Git authentication without credentials embedded in clone URLs or command history. Only `git archive` of the exact commits enters the build, so `.git` credential/config data and ignored local files are not copied into releases.

The Crew source's Runtime pin must equal the exact Runtime checkout. Then, from the reviewed root-owned bundle:

```sh
sudo bash /root/crew-install-bundle/install.sh \
  --crew-source /root/crew-sources/crew \
  --runtime-source /root/crew-sources/runtime
```

This is a **first-install** operation. It refuses existing release/config/current entries, including dangling symlinks, and refuses an active Crew service. It acquires a host installation lock. Failures preserve staging/release/fence evidence for inspection rather than overwriting or automatically rolling back an uncertain partial installation.

The installer creates a separate `crew-build` identity. Dependency installation and builds run as that identity with a per-build staging HOME, explicit PATH and a clean environment containing no operator/provider/AWS credentials. `runuser --preserve-environment` preserves that explicit staging HOME. Frozen dependency installation allows necessary native lifecycle builds; it does not use root or the credential-bearing `crew` account. Build output goes only to the private operator terminal.

It compiles Runtime's Pi, Codex and Claude Code adapters and their dependencies, compiles Crew Control/dependencies and builds web assets. All three adapters are required by the current hosted loader even if only one slot is configured. Before publication, it checks required migration/web/module assets, the Runtime pin, compiled hosted CLI `--help`, and imports all three Runtime modules. These checks do not run a provider or model.

Publication copies build results into a root-controlled tree with root-owned read-only code, no external/dangling symlinks and an installation receipt. It selects the immutable release only after installing configuration/helpers/units/private output paths. The final layout is:

| Location | Purpose |
| --- | --- |
| `/opt/minucrew/releases/<crew-commit>/{crew,runtime}` | Root-owned immutable installed source and dependencies |
| `/opt/minucrew/releases/<crew-commit>/release.json` | Crew/Runtime/Node/pnpm receipt |
| `/opt/minucrew/current` | Root-controlled release selector |
| `/etc/minucrew/app.json` | Root-owned, crew-readable origin/pins/project/slots |
| `/usr/local/lib/minucrew` | Root-controlled launcher and data guard |
| `/srv/minucrew` | Retained EBS state, harness HOME, projects and backup workspace |
| `/var/log/minucrew/private.log` | Root-private raw application/setup output |

The installer does not enable or start anything. This installer is for first publication. Use the [maintenance entrypoint](../crew-safe-upgrades/operator.md) only on a compatible maintenance-contract host; older layouts require reviewed migration. Do not change `current`, the origin, receipt or installed pins as an improvised update. Keep failed staging evidence private and inspect before any cleanup/retry.

## Harness setup and explicit activation

Install only the intended, explicitly chosen harness versions under the service account, for example binaries under `/srv/minucrew/home/.local/bin`. Use that account's normal supported provider login/configuration flow, with HOME `/srv/minucrew/home` and PATH beginning with the reviewed Node directory. Crew collects no provider password in its browser. Server harnesses have the `crew` OS user's file/command permissions; the project directory is not a sandbox. Do not place unrelated credentials/repositories under that account.

After DNS points the intended hostname at the approved EIP and the reviewed binaries/project/harnesses are ready, activate explicitly:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now minucrew-data.service
sudo systemctl enable --now minucrew.service
sudo systemctl unmask caddy.service
sudo systemctl enable --now caddy.service
```

The boot data service waits at most 30 seconds for the exact EBS by-id device, uses only MC30's **existing-volume** mount operation, and verifies an already-mounted disk instead of trying to initialize it again. It never formats storage. The app unit depends on this service and runs a fast read-only check before startup; the launcher independently checks readiness too. Missing/wrong/read-only storage, symlinks, serial/source/type mismatches or retained ownership problems block startup rather than creating state on the root filesystem. Readiness uses unprivileged `lsblk`/`findmnt` information, not raw device opens or disk-group membership for `crew`.

Caddy forwards only the approved hostname to loopback `127.0.0.1:47415`. It preserves the Host, Origin, cookies and response cookies and flushes SSE immediately. No access log is enabled; HTTP request-error logging is excluded so invitation URLs do not spill into ordinary proxy logs. Actual DNS, certificate issuance and HTTPS-cookie behavior still require target acceptance.

## First owner, teammates and recovery

The existing hosted CLI prints its short-lived first-owner setup link into the root-private application log. In the private operator session:

```sh
sudo tail -n 30 /var/log/minucrew/private.log
```

Open the printed approved-origin link, create the owner account/workspace, then use ordinary Team login and explicit shareable invitation acceptance. No SMTP/email delivery is needed. This follows the Notes pattern of previewing an invitation, signing in when required, then explicitly accepting; Crew does not inherit Notes' invited-email restriction.

Account recovery remains the accepted [offline operator procedure](../../crew-account-recovery.md): stop Crew, run `recover-account` as its OS user against the existing hosted state, and handle the returned proof privately. Database backup/restore remains the accepted [Crew data procedure](../../crew-data-recovery.md), not copying live SQLite files. Those are distinct account/access and data-recovery paths.

Raw app/harness output can include access proofs and sensitive content. It stays in a root-owned mode-0700 directory with a mode-0600 file and a local logrotate rule (daily/maxsize 10 MiB, three rotations, copytruncate). This bounds retained rotations, not instantaneous output between logrotate invocations; ensure the host's logrotate schedule is enabled. Copytruncate can lose lines at rotation. There is no central collector or complete diagnostics policy in MC31.

## Stop/restart and remaining target proof

Before maintenance, stop/drain agent work in Crew and confirm no active tasks. The launcher forwards SIGTERM/SIGINT to the hosted CLI. Systemd allows 120 seconds for shutdown, then its mixed kill policy terminates lingering service-cgroup workers. Detached harness processes remain in that cgroup. A crash/forced stop may interrupt work; do not promise in-flight execution survives an arbitrary restart or blindly repeat uncertain actions. Existing Runtime recovery and operator reconciliation still apply.

Actual host acceptance must prove login/invite/cookies/SSE behind the approved certificate, one intended harness turn, reboot mount and service ownership, browser-closure behavior and private setup output. Independent local static units/proxy/readiness proofs are source evidence only. MC10's off-server restore/policy and MC33's multiplayer/reconnect/read-state acceptance remain separate before go-live.
