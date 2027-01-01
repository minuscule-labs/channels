# MC-31 — First installation and HTTPS

This guide follows the accepted [EC2 foundation](../crew-ec2-foundation/operator.md). It prepares one explicit Crew installation with its existing Runtime pin, persistent local SQLite/attachments and server-side harnesses. The installer does not provision AWS, change DNS, obtain certificates, start services or authenticate a provider. See [deliberate upgrades and restore-based rollback](../crew-safe-upgrades/operator.md) for compatible maintenance-contract hosts; MC32 owns broader operations/upgrades; MC10 owns backup scheduling/policy; MC33 owns deployed multiplayer/reconnect acceptance.

## Choose access before installation

Follow the [connection guide](access.md) to choose the origin, installation mode and firewall rules together. New bundles default to `--ingress external`, which listens only on loopback for an operator-managed tunnel or proxy. Choose `native` for direct HTTPS on 8443 or `caddy` for the optional Caddy configuration. Older installed layouts remain pinned to their reviewed files. Changing those files or switching modes requires a planned host migration.

## Prepare a reviewable local bundle

From `infra/crew-ec2`, choose an exact accepted Crew source commit and read its `runtime-source.json`. The renderer requires the existing Runtime pin of the checkout containing the renderer; it does not silently upgrade it. For example, this base's Runtime is `71f3db32c0b1d9ee8534ebd0278d31d3b56521f9`. Supply the intended public origin before the first startup; Crew binds its hosted profile to that origin.

```sh
crew_commit=REPLACE_WITH_ACCEPTED_40_HEX_COMMIT
runtime_commit=71f3db32c0b1d9ee8534ebd0278d31d3b56521f9
pnpm install:render \
  --ingress external \
  --origin https://crew.example.com \
  --crew-commit "$crew_commit" \
  --runtime-commit "$runtime_commit" \
  --project demo \
  --node-path /usr/local/bin/node \
  --pnpm-path /usr/local/bin/pnpm \
  --output install-rendered
```

The placeholders must be replaced with actual reviewed values. The new output directory contains private-mode configuration and installation templates, with no credentials or provider keys. Existing output is refused. Keep it ignored/private and review its origin, pins, relative project path, executable paths and unique supported agent slots. By default the first owner can add an agent in the browser or skip setup. For an unattended installation, optionally repeat `--agent` with values such as `builder=codex`, `reviewer=claude-code` or `helper=pi`. The operator still installs the tools and signs in as the service user.

Local source checks are `pnpm check:shell`, `pnpm check:install`, and `node --test test/install.test.mjs test/install-data.test.mjs`. Existing infrastructure type checks require the foundation's frozen dependency/provider initialization. Linux CI additionally verifies the actual units in a temporary systemd root and validates the rendered Caddyfile with an extracted binary, without installing/starting services.

## Approved host prerequisites

Actual installation waits for the approved MC30 host, account/region/size, hostname/DNS and intended harness choices. Connect through the chosen SSM operator session. Keep the reviewed bundle under a root-controlled path such as `/root/crew-install-bundle`, not a world-writable `/tmp` ancestry, and make its files root-owned. Do not paste setup/recovery links or private logs into shared output.

The host needs an explicitly installed **Node 22.17.1 or newer within Node 22**, pnpm **8.15.5**, Git, tar, `runuser`, `useradd` and logrotate. Source builds can also need Python and native build tooling. Use reviewed packages/binaries and record their versions. Node and pnpm paths and their resolved targets must be root-controlled. The selected Node directory is placed first in the service/build PATH so `env node` harnesses use that installation. Avoid a user-writable nvm/pnpm binary for a root installation.

Only the optional Caddy mode needs the Caddy package. Follow the [Caddy steps](access.md#caddy) before installing it.

Complete MC30's explicit new-volume initialization or retained ext4 mount first. Before installing, verify the exact EBS ID and the existing private `state`, `home`, `projects` and `backups` directories. Retained UID/GID mismatches must be resolved explicitly; the installer/readiness guard never recursively changes existing data ownership. Clone the intended working project as `crew` into `/srv/minucrew/projects/demo` before the first launch. This working repository is separate from the immutable Crew/Runtime source releases.

## Install a prebuilt package

For a small host, use the standard `minu-channels-<version>.tgz` from the [release process](../../releasing.md). For a private rehearsal, run `pnpm release:pack` on a separate build machine with clean, pinned Crew and Runtime checkouts and their frozen dependencies. It replaces `release/artifacts/`. Use the exact Crew commit from the build for the bundle and the host checkout. A version number alone cannot identify a build.

Keep a clean, standalone, root-owned Crew clone at `/root/crew-sources/crew`. The installer uses Git to verify the host helpers and Runtime pin and to obtain frozen dependency metadata. Future upgrades also need full Crew history. The package includes the Runtime adapters. No Runtime checkout, TypeScript compilation or web build is needed on this host.

Copy the reviewed archive to a root-owned regular file under `/root`. Obtain its lowercase SHA-256 from the matching trusted release's `SHA256SUMS` or your reviewed build record. Verify the release source independently. A checksum computed solely from the uploaded file cannot establish its provenance.

```sh
sudo bash /root/crew-install-bundle/install.sh \
  --crew-source /root/crew-sources/crew \
  --package /root/crew-sources/crew.tgz \
  --package-sha256 "$approved_sha256"
```

The installer checks a private copy of the archive before extraction as `crew-build`. Both sets of package commit metadata must match the configured pins. The host still needs registry access for a frozen, production-only pnpm install. Lifecycle scripts are disabled, so native terminals require compatible prebuilt binaries. Install harnesses separately. Package failures stop installation without attempting a source build.

## Alternative source installation

Prepare **standalone root-owned clean clones** at paths such as `/root/crew-sources/crew` and `/root/crew-sources/runtime`, with HEADs at the exact reviewed commits. Sources, their ancestors and `.git/config` must be root-controlled; worktree `.git` indirection is refused. Use the operator's supported Git authentication without credentials embedded in clone URLs or command history. Only `git archive` of the exact commits enters the build, so `.git` credential/config data and ignored local files are not copied into releases.

The Crew source's Runtime pin must equal the exact Runtime checkout. Then, from the reviewed root-owned bundle:

```sh
sudo bash /root/crew-install-bundle/install.sh \
  --crew-source /root/crew-sources/crew \
  --runtime-source /root/crew-sources/runtime
```

## Publication checks for both modes

Both commands are **first-install** operations. The installer refuses existing release/config/current entries, including dangling symlinks, and refuses an active Crew service. It acquires a host installation lock. Failures preserve staging/release/fence evidence for inspection.

The installer creates a separate `crew-build` identity. Dependency installation and builds run as that identity with a per-build staging HOME, explicit PATH and a clean environment containing no operator/provider/AWS credentials. `runuser --preserve-environment` preserves that explicit staging HOME. Only source builds allow dependency lifecycle scripts. Build output goes only to the private operator terminal.

The source path compiles Runtime's Pi, Codex and Claude Code adapters, Crew Control and web assets. Both paths need all three adapters even if only one slot is configured. Before publication, the installer checks required migration/web/module assets, the Runtime pin, hosted CLI `--help`, the maintenance contract and imports of all three adapters. These checks do not run a provider or model.

Publication copies build results into a root-controlled tree with root-owned read-only code, no external/dangling symlinks and an installation receipt. It selects the immutable release only after installing configuration/helpers/units/private output paths. The final layout is:

| Location | Purpose |
| --- | --- |
| `/opt/minucrew/releases/<crew-commit>/crew/packages/hosted-app/package` | Prebuilt CLI, adapters, migrations and web assets |
| `/opt/minucrew/releases/<crew-commit>/{crew,runtime}` | Source mode only, installed source and dependencies |
| `/opt/minucrew/releases/<crew-commit>/release.json` | Crew/Runtime/Node/pnpm receipt, plus `packageSha256` for packaged releases |
| `/opt/minucrew/current` | Root-controlled release selector |
| `/etc/minucrew/app.json` | Root-owned, crew-readable origin/pins/project/slots |
| `/usr/local/lib/minucrew` | Root-controlled launcher and data guard |
| `/srv/minucrew` | Retained EBS state, harness HOME, projects and backup workspace |
| `/var/log/minucrew/private.log` | Root-private raw application/setup output |

The installer does not enable or start anything. This installer is for first publication. Use the [maintenance entrypoint](../crew-safe-upgrades/operator.md) only on a compatible maintenance-contract host; older layouts require reviewed migration. Do not change `current`, the origin, receipt or installed pins as an improvised update. Keep failed staging evidence private and inspect before any cleanup/retry.

## Harness setup and explicit activation

Install only the intended, explicitly chosen harness versions under the service account, for example binaries under `/srv/minucrew/home/.local/bin`. Use that account's normal supported provider login/configuration flow, with HOME `/srv/minucrew/home` and PATH beginning with the reviewed Node directory. Crew collects no provider password in its browser. Server harnesses have the `crew` OS user's file/command permissions; the project directory is not a sandbox. Do not place unrelated credentials/repositories under that account.

When the project, binaries, harnesses and any required certificate files are ready, start Crew. Complete the [chosen connection steps](access.md) before sharing the URL.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now minucrew-data.service
sudo systemctl enable --now minucrew.service
```

The boot data service waits at most 30 seconds for the exact EBS by-id device, uses only MC30's **existing-volume** mount operation, and verifies an already-mounted disk instead of trying to initialize it again. It never formats storage. The app unit depends on this service and runs a fast read-only check before startup; the launcher independently checks readiness too. Missing/wrong/read-only storage, symlinks, serial/source/type mismatches or retained ownership problems block startup rather than creating state on the root filesystem. Readiness uses unprivileged `lsblk`/`findmnt` information, not raw device opens or disk-group membership for `crew`.

Run the [end-to-end checks](access.md#verify-access) through the intended browser URL. Local health checks cover the application and only the components managed by the installation.

## First owner, teammates and recovery

The hosted CLI prints the first-owner setup link in the root-private application log. It stays valid until used or replaced on restart. Read the newest link in a private operator session.

```sh
sudo tail -n 30 /var/log/minucrew/private.log
```

Open the printed approved-origin link, create the owner account/workspace, then use ordinary Team login and explicit shareable invitation acceptance. No SMTP/email delivery is needed. This follows the Notes pattern of previewing an invitation, signing in when required, then explicitly accepting; Crew does not inherit Notes' invited-email restriction.

Account recovery remains the accepted [offline operator procedure](../../crew-account-recovery.md): stop Crew, run `recover-account` as its OS user against the existing hosted state, and handle the returned proof privately. Database backup/restore remains the accepted [Crew data procedure](../../crew-data-recovery.md), not copying live SQLite files. Those are distinct account/access and data-recovery paths.

Raw app/harness output can include access proofs and sensitive content. It stays in a root-owned mode-0700 directory with a mode-0600 file and a local logrotate rule (daily/maxsize 10 MiB, three rotations, copytruncate). This bounds retained rotations, not instantaneous output between logrotate invocations; ensure the host's logrotate schedule is enabled. Copytruncate can lose lines at rotation. There is no central collector or complete diagnostics policy in MC31.

## Stop/restart and remaining target proof

Before maintenance, stop/drain agent work in Crew and confirm no active tasks. The launcher forwards SIGTERM/SIGINT to the hosted CLI. Systemd allows 120 seconds for shutdown, then its mixed kill policy terminates lingering service-cgroup workers. Detached harness processes remain in that cgroup. A crash/forced stop may interrupt work; do not promise in-flight execution survives an arbitrary restart or blindly repeat uncertain actions. Existing Runtime recovery and operator reconciliation still apply.

Actual host acceptance must prove login/invite/cookies/SSE behind the approved certificate, one intended harness turn, reboot mount and service ownership, browser-closure behavior and private setup output. Independent local static units/proxy/readiness proofs are source evidence only. MC10's off-server restore/policy and MC33's multiplayer/reconnect/read-state acceptance remain separate before go-live.
