# MC30 — SST-managed EC2 foundations

This slice prepares infrastructure for Crew alone. It installs no Crew/Runtime build, harness, web server, application service, email or log collector. The example uses `"webAccess": "private"` and opens no inbound ports. For [direct HTTPS or a public proxy](../crew-install-https/access.md), choose `native` (TCP 8443) or `proxy` (TCP 80 and 443). Omitting this field preserves the earlier public 80/443 rules for existing configurations. Check the rules before applying changes. MC31 adds installation/HTTPS; MC32 adds operations; MC33 proves deployed multiplayer. [Delivery map](https://notes.minusculelabs.com/notes/note_01a246aa1d4a756da90e95899424ec33).

The subsequent [MC31 installation guide](../crew-install-https/operator.md) adds explicit exact-source installation and guarded existing-volume mounting on boot. This does not change MC30's historical no-automount/no-application boundary or establish actual-host acceptance.

## Review locally without AWS

Use Node 22.17.1 or newer and pnpm 8.15.5. Infrastructure dependencies are isolated from the application workspace. From `infra/crew-ec2`:

```sh
pnpm install --frozen-lockfile --ignore-scripts
CREW_CONFIG=config.example.json pnpm platform:install
pnpm check
pnpm check:shell
pnpm test
pnpm preview:local
```

Provider initialization downloads pinned tooling/type definitions; it does not run the resource graph. Local preview writes `rendered/user-data.sh` and `rendered/summary.json` with a placeholder volume identity. The example account and AMI are deliberate placeholders. The actual SST config refuses them before creating application infrastructure. This preview is neither an AWS diff nor evidence of an actual host.

The resource tests use Pulumi mocks and reject cloud lookups. Disk tests execute the utility's guard/action functions with a mocked hardware boundary; no real disk is formatted or mounted. Kernel/device behavior still requires the eventual disposable target proof.

## Before any AWS command

Choose the intended AWS profile/account, region, availability zone and [budget](#cost-inputs). For a new installation, copy the chosen example to ignored `config.local.json`, set the exact expected 12-digit account ID, and choose a **specific Canonical Ubuntu 24.04 x86-64 AMI** in that region. Verify its owner, image state, Nitro/NVMe support and installed SSM Agent. The AMI ID regex is input validation, not proof that the selected image is safe or compatible. There is no automatic latest-image lookup or automatic OS-image replacement.

SSM is the only configured administration path; there is no inbound SSH rule or key. Bootstrap enables an already-installed supported SSM Agent unit and fails if none exists. Confirm the selected image can register with SSM and has the requisite package-repository/network access before accepting a host.

After the account/profile has been selected and cloud work authorized, confirm the profile explicitly, then review the diff:

```sh
AWS_PROFILE=crew-preview aws sts get-caller-identity
AWS_PROFILE=crew-preview CREW_CONFIG=config.local.json pnpm diff --stage private-preview
```

`allowedAccountIds` prevents the AWS provider managing Crew resources in an unexpected account. It does not replace checking the profile: SST may initialize its state/backend infrastructure before the resource diff. Thus `sst diff` is a cloud operation and may create SST support resources; only the local preview above is guaranteed AWS-free.

Review the generated plan and current AWS estimate before an explicit deployment:

```sh
AWS_PROFILE=crew-preview CREW_CONFIG=config.local.json pnpm deploy --stage private-preview
```

Do not run these cloud commands merely to validate source. No account, profile or host has been selected by the implementation.

## Cost inputs

For a **new private pilot** with a $20–25 monthly target, preview the smaller example offline from `infra/crew-ec2`. Running `pnpm preview:local` without a filename still uses the larger `config.example.json`.

```sh
pnpm preview:local config.budget.example.json
```

Both examples close inbound ports, keep one public IPv4 address and use an encrypted 30 GiB gp3 root disk plus a separate retained, encrypted gp3 data disk. Check the [EC2 Linux on-demand rates](https://aws.amazon.com/ec2/instance-types/t3/), [gp3 storage](https://aws.amazon.com/ebs/pricing/) and [public IPv4](https://aws.amazon.com/vpc/pricing/) before deploying. These estimates use 730 hours in `us-east-1`, $0.08 per GiB-month for both disks and $0.005 per hour for the address.

| Configuration | RAM | Data disk | EC2 per hour | Monthly base |
| --- | ---: | ---: | ---: | ---: |
| `config.budget.example.json` · `t3a.small` | 2 GiB | 30 GiB | $0.0188 | $22.17 |
| Same disks with explicit `t3a.medium` | 4 GiB | 30 GiB | $0.0376 | $35.90 |
| `t3a.large` with the original disks | 8 GiB | 100 GiB | $0.0752 | $68.95 |
| `config.example.json` · `t3a.xlarge` | 16 GiB | 100 GiB | $0.1504 | $123.84 |

The estimate excludes S3 versions and requests, snapshots, transfer, taxes and model usage. No spending limit is enforced. Standard CPU credits can throttle sustained builds. Review retained storage separately. [EBS volumes cannot shrink in place](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-modify-volume.html), so keep the actual disk size in existing configurations.

### Check a coding workload

The installer compiles Crew and Runtime on the host. Agent tools can also run compilers, tests and browsers alongside the service. On a 2 GiB trial, start with one active coding task, keep full builds in CI and avoid overlapping upgrades with agent work. Crew does not enforce this concurrency limit.

Before admitting teammates, measure a clean installation and an upgrade, then run a representative edit and focused test with two signed-in users. Check host memory, disk space, CPU credits, service responsiveness and any out-of-memory kills. Include project builds or browser tests if agents will run them. Verify that suspending a session releases its worker and that it can resume. If these checks fail, move the heavy work elsewhere or review a larger size and its cost before making changes.

## Host and first data-volume setup

The SST outputs identify the instance, EIP, data-volume ID and backup bucket. Connect through the selected account's SSM operator access and inspect cloud-init completion. The bootstrap creates the `crew` OS account, an empty root-owned `/srv/minucrew` mountpoint, `/etc/minucrew/volume-id` and `/usr/local/lib/minucrew/prepare-data.sh`. It does not mount or format the disk, create user data below the unmounted mountpoint, start an application or configure reboot mounting.

Compare `/etc/minucrew/volume-id`, the SST output and AWS's actual attached EBS identity. Do not infer identity from `/dev/nvme1n1` or `/dev/sdf`: NVMe enumeration order can change. For the **new volume just provisioned for this installation**, first run the inactivity check, then explicitly initialize it:

```sh
sudo /usr/local/lib/minucrew/prepare-data.sh --check vol-REPLACE_WITH_EXACT_ID
sudo /usr/local/lib/minucrew/prepare-data.sh --initialize-new-volume vol-REPLACE_WITH_EXACT_ID
```

`--check` is an unmounted-device identity/inactivity check. It rejects an already-mounted disk; it is not a post-reboot application-readiness check. Initialization verifies the configured by-id target and serial, writable unpartitioned disk, absence of holders/mounts/swap and absence of filesystem/partition signatures. An empty signature list does **not** prove that every sector is empty. Never use this operation on an old or unknown volume, even if probes find no recognizable filesystem.

Only after formatting, mounting and verifying the exact ext4 source does initialization create `state`, `home`, `projects` and `backups` directories owned by `crew` with private permissions. This is a storage foundation, not an application backup: agent/project coverage and the existing stopped-service Crew backup procedure remain separate concerns.

## Reboot, rerun and retained-volume replacement

This slice deliberately does not configure automatic mounts or application boot. After a reboot, confirm the exact attached volume and use the existing-volume path:

```sh
sudo /usr/local/lib/minucrew/prepare-data.sh --mount-existing vol-REPLACE_WITH_EXACT_ID
```

The existing-volume operation requires ext4, preserves its contents and ownership, and never formats or recursively chowns it. If it contains valuable data, obtain the intended snapshot/backup protection and inspect it before mounting. MC31 must refuse to start Crew on an unmounted/root-filesystem fallback and must add reviewed reboot-mount behavior.

The generated `crew` account's numeric UID/GID is allocated by the OS. On replacement hosts, compare it with retained file ownership and resolve the identity mapping **before MC31 starts Crew**. Preserve the original UID/GID where appropriate after checking for conflicts; do not recursively chown retained state as a convenience. This slice does not silently change existing ownership.

The instance has both Pulumi protection and EC2 termination protection. Data volume and bucket/security/versioning/encryption/policy resources have protection plus retention; removing code or a stack must not be used to erase them. The instance role has SSM permissions only and **no backup bucket access**; MC32 supplies reviewed backup transport permissions and operations. Retention is not backup or availability redundancy.

Changing user data does not rerun cloud-init on an existing instance. To update these host helpers, review the newly rendered script and explicitly install reviewed files in a maintenance session; bootstrap refuses an already-mounted data path or a conflicting configured volume identity. Do not force instance replacement or remove protection to make a diff pass.

For an intended replacement, preserve the stack state and data-volume ID, isolate/stop the old host, inspect the diff and detach/reattach only through an explicit operator procedure in the same availability zone. `stopInstanceBeforeDetaching` is a storage precaution, not a workload-drain guarantee. A new stage creates a new volume; it does not automatically discover or adopt a retained old disk. Import/reattachment of externally retained resources requires its own reviewed plan, and bootstrap's configured expected identity must match the actual retained volume. Never initialize that retained disk as new.

## Remaining acceptance

MC30 source checks do not prove actual provisioning or SSM access. Target acceptance must verify the chosen account/AMI, disk identity, failure refusal, retained-data reuse and reboot behavior. MC31 then installs an exact Crew build and its matching `runtime-source.json` pin, accounts/invites and harnesses. MC32/MC10 cover logs, maintenance and off-server restore/policy; MC33 covers actual multiplayer, reconnect and read state. Until those gates pass this is not a live Crew deployment.
