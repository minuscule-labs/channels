# Deliberate native upgrades and restore-based rollback

**Pilot compatibility.** Earlier preview databases with private migration `0032_account_principals` require their matching source and backup tools. Current main uses that slot for session lifecycle markers. Preserve the old database and backup separately. Do not apply this release over that preview, edit its migration history or point this release at its Docker volume.

Use this workflow only on a first installation that includes host maintenance contract 1, its installed helper/unit fingerprint and the matching supported application CLI. Older MC-31 hosts, unsupported releases and experimental migration ledgers require a separate reviewed migration. Do not rerun the first installer or copy new helpers/units over an existing host. Maintenance commands do not provision AWS, update host tooling, authenticate a harness, stop/start Crew or resume agents. The guide includes separate explicit operator stop/start commands.

## Prepare an immutable application candidate

Use a root-owned clean standalone Crew clone, exact commits and the reviewed Node/pnpm already installed. Full Crew history must prove the current commit is an ancestor of the distinct target. Shallow or missing history fails without fetching. The Runtime commit must match that Crew source's pin.

On hosts installed with the package-aware helpers, use the [same verified archive and checksum procedure as first install](../crew-install-https/operator.md#install-a-prebuilt-package). The application package can follow either a source or packaged release. Older helpers require an explicit host migration before they can accept this option.

```bash
sudo /usr/local/lib/minucrew/maintenance.sh prepare \
  --expected-current "$current_commit" \
  --crew-commit "$candidate_commit" \
  --runtime-commit "$runtime_commit" \
  --crew-source /root/reviewed-crew-source \
  --package /root/crew-sources/crew.tgz \
  --package-sha256 "$approved_sha256"
```

For a source build, supply a second clean, standalone, root-owned Runtime clone in place of the two package options.

```bash
sudo /usr/local/lib/minucrew/maintenance.sh prepare \
  --expected-current <current-crew-40hex> \
  --crew-commit <candidate-crew-40hex> \
  --runtime-commit <candidate-runtime-40hex> \
  --crew-source /root/reviewed-crew-source \
  --runtime-source /root/reviewed-runtime-source
```

Preparation archives the exact Git objects and runs package extraction or source compilation under a separate unprivileged `crew-build` identity with private HOME/store and frozen dependencies. All adapters, web/migrations and compiled CLI capabilities are checked. It copies and freezes the published tree, avoiding writable-store hard links. Preparation leaves the active config/selector, state, helpers and units unchanged. Keep build output in a trusted private terminal.

The candidate's rendered host helper/unit bytes must exactly match the installed host fingerprint. Node, origin, project, agents, helper/units and tooling changes are migrations, not application upgrades. A CLI capability response alone is insufficient. Missing supported CLI commands, changed host bytes, shallow/nonancestor source, existing candidate directories or dirty/pin-mismatched sources refuse. Partial build/publication artifacts remain for diagnosis.

The immutable receipt binds `upgradeFrom` to the current Crew commit. Apply refuses a candidate prepared for a different base; it cannot be used as a binary downgrade. After rollback, an existing candidate can be reused only if that exact expected current/base and host contract still match. Otherwise prepare a new approved descendant; never rewrite receipts to bypass the binding. The current receipt/diagnostic inventory and `/opt/minucrew/current` identify the selected code.

## Drain, stop and deliberately apply

Finish owner setup before upgrades so there is completed hosted state to back up. Drain and fully Stop agents in Crew, confirm no active work, then explicitly stop the application yourself:

```bash
sudo systemctl stop minucrew.service
sudo /usr/local/lib/minucrew/maintenance.sh apply \
  --expected-current <current-crew-40hex> \
  --crew-commit <prepared-candidate-crew-40hex> \
  --runtime-commit <prepared-candidate-runtime-40hex>
```

Only `maintenance.sh` is the operational entrypoint; it shares `/run/minucrew-install.lock` with `install.sh`. Do not call the `.mjs` directly or run two maintenance tools. No command stops/restarts the service automatically.

Apply installs a root-private maintenance fence before service/data checks. It requires an inactive/failed unit with no main/control PID and an empty owned cgroup, checks the actual EBS mount, then acquires the existing lifetime writer lock as `crew`. An inactive main process alone is insufficient: native workers can outlive it. The matching previous application captures a unique stopped-service backup under `/srv/minucrew/backups/maintenance_<id>` while keeping that lock held. The same previous code verifies schema, completion, digests and service identity. The root receipt records only approved metadata and the verified manifest digest; root never reads service-owned backup/profile bytes to build summaries.

With that lease and fence still in place, apply rechecks stopped ownership, validates the expected config/current choice and writes/fsyncs config and selector through temporary entries/atomic renames. Completion is durable before the exact owned fence is removed. Normal output is bounded operation/status/code/state metadata; child diagnostics stay in root-private files under `/etc/minucrew/operations`. An error leaves the fence, sources, backups and partial destinations preserved, with no restart.

After success, inspect the returned operation identity, run the read-only diagnostics, then explicitly start Crew when ready:

```bash
# Choose the reviewed Node path selected at installation.
sudo /path/to/reviewed/node /usr/local/lib/minucrew/diagnostics.mjs
sudo systemctl start minucrew.service
```

A stopped service makes diagnostics unhealthy even after a successful selection; interpret that intentional state before starting. Apply does not promise in-flight native execution survives. Keep the original receipt and prior release for restore-based recovery.

## Recover an interrupted paired selection

Startup checks installation/maintenance fences before opening application data. If interruption leaves config/current different, the service remains blocked. Keep the receipt/fence; never delete one manually to force a start. Use the operation ID from the failed command/private fence and the currently selected symlink's commit:

```bash
sudo /usr/local/lib/minucrew/maintenance.sh reconcile \
  --expected-current <currently-selected-symlink-40hex> \
  --operation maintenance_<32hex> --choice finish
```

Reconcile accepts only the receipt-bound from/to configurations and releases, unchanged host contract and owned fence. It reacquires the current state's schema-free lifetime lease and revalidates the old backup. Unique per-attempt selector temporaries allow finishing after interruption before rename; abandoned entries remain preserved. It does not guess about foreign fences, changed state identity, lost leases, ambiguous choices, invalid backups or unsupported code.

If selection is still exactly unchanged, explicit `--choice abort` may finish that unchanged operation without selecting code. It cannot abort a partial pair back to an old binary. A backup that never completed/became receipt-bound cannot be selected through `finish`; preserve it, abort only the unchanged pair after draining/stopping, and use a new operation. Failed/incomplete restored directories remain preserved; they are not reused by blind retry or adopted as foreign state.

## Roll back by restoring, never by switching old code onto newer data

Stop/drain the currently selected service first. Select the completed immediate upgrade operation whose pre-upgrade backup you intend to recover:

```bash
sudo /usr/local/lib/minucrew/maintenance.sh rollback \
  --expected-current <current-newer-crew-40hex> \
  --operation <completed-immediate-apply-operation>
```

The current state is locked using only existing private directory/profile/key/completion checks, without opening or validating its SQL schema. This permits recovery after a newer/partial SQL migration. It still refuses invalid/missing identity/private metadata; it is not a force-repair command.

The matching previous release verifies its old backup and restores into an absent child of a unique root-created, crew-owned private staging parent. `/srv/minucrew` stays root-controlled; Crew is not granted sibling-creation permission. Receipts bind staging/promoted directory identities. A staged completion/service/project digest is checked as crew, the staged lease is released, root promotes that child to a bounded fresh `state-restored-<32hex>` sibling, then reacquires a fresh lease before selection. There is no claim of a continuous staged-inode lease across rename. The original newer-opened state is retained and never selected by older code. Visible Crew data returns to the pre-upgrade backup cutoff: post-upgrade messages, accounts and settings remain only in that retained newer state and are not automatically merged into the restore.

Only after the fresh restored state and old code are paired durably does the exact fence clear. Reconcile can finish a receipt-bound interrupted restore/promotion; unknown preexisting or unsafe paths refuse. Failed staging, the original state, project files, HOME and old backups remain intact.

Restoration invalidates account access/sessions, rotates the key and leaves agents disabled. Issue offline account-reset links explicitly against the **new selected state** using matching old code, then start Crew and set passwords. The example uses a restored **source** release. If the selected `/opt/minucrew/current/release.json` records `packageSha256`, use `/opt/minucrew/current/crew/packages/hosted-app/package/dist/bin/minu-crew-hosted.js` instead.

```bash
cd /
sudo /usr/sbin/runuser -u crew -- /usr/bin/env -i \
  HOME=/srv/minucrew/home PATH=/path/to/reviewed/node-directory:/usr/local/bin:/usr/bin:/bin \
  /path/to/reviewed/node /opt/minucrew/current/crew/packages/control/dist/src/hosted-cli.js \
  recover-account --data-dir /srv/minucrew/state-restored-<32hex> --account <exact-account-name>
```

Keep Crew stopped until the offline reset-link command succeeds. Its private link is shown only in your trusted terminal. Treat reset links as secrets. Enable agents and Start fresh only after review. Native history, provider credentials and project files are not restored by this Crew bundle. Never resume an old native session merely because the previous binary is selected.

## Retained limits and go-live gates

No host migration, provider login, automatic rollback/restart/cleanup, backup schedule, off-server upload or alert/CloudWatch policy is installed. See [database recovery](../../crew-data-recovery.md), [account recovery](../../crew-account-recovery.md) and [native diagnostics](../crew-operations/operator.md). A same-host bundle is not disaster protection; off-server storage/policy and restore drill remain required before go-live.

Source tests exercise real files, command pipes, SQLite writer locks and disposable Crew data, with root/systemd/EBS and distinct release binaries explicitly simulated. The controlled drill mutates the original current DB to an unsupported schema and proves restoration into a separate state; this is not an actual paired-version/installed root/systemd rehearsal. Real target acceptance must verify full-source builds, service/cgroup ownership, namespace/mount behavior, runuser descendant/process-group cleanup on failure, power/interruption durability, account recovery and off-server restore. Lease readiness and captured output are bounded; operation-specific process-group termination/EOF cleanup never sends global kills or stops the Crew service. Root death leaves the fence; any in-flight capture can finish before its EOF-released lock closes.
