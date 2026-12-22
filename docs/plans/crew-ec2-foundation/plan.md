# MC30 — Crew EC2 foundations

Status: implemented locally for root review; no infrastructure provisioned. Approved focused continuation of the [delivery map](https://notes.minusculelabs.com/notes/note_01a246aa1d4a756da90e95899424ec33) and [MC30](https://notes.minusculelabs.com/notes/note_01a246a94f57741895a4bc8cc567e974).

## Scope

- [x] Define one SST-managed Ubuntu x86-64 EC2 host, public subnet/EIP, SSM administration, retained encrypted data disk and private versioned retained backup bucket.
- [x] Require an explicit expected account, AMI, region, availability zone, instance size and data capacity. Review account, costs and AWS diff before provisioning; this task does not provision resources or inspect AWS credentials.
- [x] Prepare an OS account and empty mountpoint, with a separate positive-identity disk initialization/mount utility. Never automatically format a disk, mount over local files or create Crew data on the root filesystem.
- [x] Keep the previous all-in-one checkpoint `/private/tmp/channels-crew-sst-ec2` intact. Preserve the original Channels/Runtime checkouts.
- [x] Leave Crew/Runtime installation, HTTPS, systemd, logs/metrics, backup transport/policy, target restore and multiplayer proofs to MC31/MC32/MC10/MC33. Docker is future MC36.

## Exact files and verification

- [x] Create `infra/crew-ec2/{package.json,pnpm-lock.yaml,pnpm-workspace.yaml,.gitignore,tsconfig.json}` for isolated locked SST/Pulumi dependencies. Verify frozen install and type checking without AWS calls.
- [x] Create `infra/crew-ec2/{sst.config.ts,infrastructure.ts,config.example.json}` for the resource graph and explicit inputs. Verify actual SST provider/type initialization and Pulumi mocked resource-graph behavior, including retention, encryption, permissions, network dependencies and lack of app/operations resources.
- [x] Create `infra/crew-ec2/scripts/{config.mjs,preview.mjs}` for validated configuration and an accurately labeled offline rendered preview. Verify malformed inputs are rejected and actual generated user data fits EC2's 16 KiB limit.
- [x] Create `infra/crew-ec2/templates/{bootstrap.sh,prepare-data.sh}` for minimal host setup and explicit disk operations. Verify shell syntax and meaningful operational tests for wrong identity, mounted/partitioned/swap/signed disks, unexpected mountpoint files, existing-volume reuse and rootfs fallback refusal. Record platform limitations honestly.
- [x] Create `infra/crew-ec2/test/{config.test.mjs,data-guards.test.mjs,infrastructure.test.mjs,sst-config.test.mjs}` using the Node runner, actual Pulumi mocks and executed disk guard functions with fixture commands. No new affected-test framework.
- [x] Update `.github/workflows/ci.yml` with frozen isolated install and focused infrastructure checks in the existing Linux verification job, preserving all existing required gate names. Parse the workflow with duplicate-key rejection and verify the Runtime/infra step working directories. No application-wide local test rerun for this isolated slice.
- [x] Create `docs/plans/crew-ec2-foundation/{operator.md,author-summary.md,review.md,references.md}`. Review commands, dependency installation, explicit first-volume initialization, retained disk reuse/replacement, price-estimate inputs and outstanding deployment gates.
- [x] Add a focused link in `docs/plans/crew-single-server/operator.md` to the foundation instructions without claiming the host/application is deployed.
- [ ] Complete root source acceptance, exact-source required CI and integration merge through the normal scoped PR workflow.

## First CI correction

The first source `a5a5fd7` reached required CI run `47536614939`; both verification jobs failed at the existing release guards. Root reproduced the pinned-Runtime guard failure in `scripts/release-ci.test.mjs:132`: the new infrastructure lockfile had been inserted between the established Channels/Runtime cache entries.

- [x] Move the infrastructure lockfile after the original adjacent Channels/Runtime entries. Keep the existing assertion unchanged.
- [x] Rerun the exact failing Runtime-preparation case, then the affected existing `scripts/release-ci.test.mjs` file for this shared CI contract risk: one focused case and all 30 file cases passed.
- [x] Parse YAML with duplicate-key rejection and assert Runtime/infra step working directories: passed.
- [ ] Obtain successful required CI for the fix-forward source before integration. No infrastructure/application rerun is needed for this cache-order-only correction.

## Acceptance boundary

Local type checks, mocked AWS tests and rendered templates establish a reviewable foundation only. Real AWS diff, resource creation, volume identity/mount/reboot acceptance, application login, agents, multiplayer and restore proofs require the separately selected deployment target and authorization. Stop before commit/push for root review.
