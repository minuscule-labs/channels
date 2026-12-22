# Crew single-server operational diagnostics

This first MC-32 slice adds a read-only diagnostic command and optional monitoring timer for a native MC-31 installation. It does not switch releases, start/stop agents, restart Crew, clean disks, send alerts or configure CloudWatch. The companion [deliberate upgrade/restore workflow](../crew-safe-upgrades/operator.md) supplies release selection on compatible hosts; diagnostics itself never selects code. Existing account/database recovery remains available independently.

First installation renders/publishes `diagnostics.mjs`, `minucrew-health.service` and `minucrew-health.timer` as root-controlled files, using exclusive writes. It starts/enables none of them. Existing installations require a separately reviewed helper/unit migration; do not rerun the first installer or copy files blindly over installed helpers.

## Run and interpret a probe

Run the installed helper as root using the reviewed Node path selected at installation:

```bash
sudo /path/to/reviewed/node /usr/local/lib/minucrew/diagnostics.mjs
```

The command accepts no flags/environment configuration. It reads the fixed installation `/etc/minucrew/app.json`, immutable release selector/receipt/assets, existing data-readiness guard and private log metadata. It executes only `/usr/local/lib/minucrew/check-data.sh` without mount/initialization flags and two fixed `/usr/bin/systemctl is-active --quiet` commands. Before invoking a fixed command, the probe verifies root control of its path/ancestors and any allowed symlink target, and requires a regular executable target. A failed ownership/permissions check refuses execution and reports the existing safe failure code; systemctl is verified once per probe. Each command has a three-second timeout, 8 KiB capture limit, clean fixed environment and cwd `/`. The current Node executable must match the reviewed installation and receipt. `buildPnpmVersion` comes from the validated immutable build receipt; monitoring never invokes pnpm/Corepack or any harness/package-manager/provider.

The helper checks `/team/api/status` on loopback with the approved Host. Tunnel and proxy installs use HTTP on 47415. Native HTTPS uses 8443 with TLS verification against the public hostname and Node’s trusted roots. The request sends no credentials, follows no redirects and has a two-second deadline and an 8 KiB body limit. The probe accepts only a boolean setup flag and null session and discards the body. Verify public DNS, tunnel or proxy delivery, browser login and agent execution separately.

One JSON record uses schema 1:

| Field | Meaning |
| --- | --- |
| `status` | `healthy`, `degraded` for only low disk warnings, or `unhealthy` for any other check failure. Exit 0 only when healthy; warning/failure exits 1. |
| `checks.configuration` / `checks.installation` | Validated root-controlled config and immutable Crew/Runtime/Node/build receipt/assets; failures use fixed codes. |
| `checks.data`, `checks.service`, `checks.proxy`, `checks.http` | EBS readiness, Crew service status and local app readiness. Only installations using the bundled Caddy configuration report `checks.proxy`. Failures do not trigger repair. |
| `checks.privateLogs` | Root-owned0700 log directory and root-owned 0600 regular single-link private files. No contents are read. |
| `checks.rootDisk` / `checks.dataDisk` | `ok`, `root_disk_low` / `data_disk_low`, or fixed unavailable/not-checked codes. Data space is unchecked when the EBS guard fails, preventing root-filesystem fallback. Root space is still checked. |
| `disks.root` / `disks.data` | Finite `totalBytes`, `availableBytes` and `availablePercent`. Available space excludes blocks reserved from ordinary service users. Warning below 1 GiB **or**5%. |
| `inventory` | Only validated exact Crew/Runtime commit IDs, Node version, build pnpm version and private-log file count. Invalid installation omits version inventory. |

Config/disk/proxy/service failures still produce a report where possible. No raw exceptions, command output, HTTP bodies, origin, project/agent/account names, paths, login/reset links, provider credentials or raw logs are emitted. Invalid invocation/root access or an unexpected probe failure produces only `probe-failed`. Treat a missing report or failed unit as unavailable monitoring, not healthy service.

## Optional local monitoring

After reviewed installation on the target:

```bash
sudo systemctl daemon-reload
# One explicit probe; no persistent schedule:
sudo systemctl start minucrew-health.service
sudo journalctl -u minucrew-health.service --output=cat --since today
# Opt in to periodic local records:
sudo systemctl enable --now minucrew-health.timer
sudo systemctl list-timers minucrew-health.timer
# Stop the optional schedule:
sudo systemctl disable --now minucrew-health.timer
```

The timer starts after two minutes and runs every 60 seconds with up to 5 seconds coalescing. The root oneshot has a 20 second systemd bound, `ProtectSystem=full`, home protection and no application dependency/activation hook. `full` protects OS/config paths while preserving the data mount's actual rw visibility for the existing readiness guard. The helper performs no data writes; this is not a kernel-enforced read-only data mount. Installed namespace/readiness behavior still needs the real host drill. Failed/degraded probes produce allowlisted JSON to their own journal unit. Raw stderr is discarded. No email, WebPush, remote alert delivery or collector is installed; timer activity is not an alert-delivery test. Set journal storage/retention and any later curated forwarding policy explicitly before relying on long-term history. CloudWatch activation, alert destinations and retention remain pending target decisions.

## Curated health versus private diagnostics

Crew's existing stdout/stderr stays in `/var/log/minucrew/private.log`, root-private 0600 under a 0700 directory. It can contain setup/recovery/provider content; inspect it only from a trusted operator terminal and never forward/paste it as ordinary health telemetry. Existing rotation keeps three numbered copies, daily or over 10 MiB, using `copytruncate`; explicit `nocompress`/`nodateext` prevents inherited machine-wide naming options from breaking bounded metadata checks. `copytruncate` can lose a small amount of output during rotation and is not a strict instantaneous disk-size cap. Unknown/unsafe old log entries make diagnostics fail closed; review retained archives manually during an existing-install migration instead of deleting them automatically.

The health journal contains only the allowlisted operational report. Private log retention and health-journal retention are separate. Neither is backup protection. A full root disk can prevent logs/builds even when data EBS has room, so both disks are reported; no cleanup runs automatically.

## Manual maintenance and recovery boundary

Before maintenance, stop/drain agents in Crew and confirm no active work. Record the validated current receipt and run diagnostics. Make a stopped-service Crew data backup using the existing approved recovery CLI and a new private destination; verify success before any explicit restart. Preserve sources and failed/partial destinations. If backup fails or native effects are uncertain, leave the service stopped for investigation—there is no automatic restart here.

Database restore stages a new private data directory, invalidates account sessions/access and leaves agents disabled for explicit fresh starts. Account reset is a separate offline owner operation. Project files, harness HOME/provider credentials and native history need separate backup coverage. Complete the off-server target restore drill/policy before go-live; same-machine bundles do not protect against host/disk loss. See [native install/HTTPS operations](../crew-install-https/operator.md), [database recovery](../../crew-data-recovery.md) and [account recovery](../../crew-account-recovery.md).

This slice deliberately provides no upgrade/symlink switch/rollback command. Keep one active Crew process, the current release and original data isolated. Do not point an older binary at a database migrated by newer code; a safe rollback requires a compatible, tested stopped-service restore and explicit release/data selection. Use the companion [maintenance procedure](../crew-safe-upgrades/operator.md) for deliberate upgrades and interrupted-selection recovery; actual host rehearsal remains a separate acceptance gate. Real target health-failure/low-space monitoring drills, remote alert delivery and CloudWatch/backup retention choices remain pending.
