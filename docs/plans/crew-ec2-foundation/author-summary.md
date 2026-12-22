# MC30 author summary

The new isolated `infra/crew-ec2` package defines Crew's first EC2 foundation without changing application code or installing Crew. It creates one explicit-AMI x86-64 host, a public subnet/EIP, SSM-only instance permissions, an encrypted protected/retained gp3 data volume and a private encrypted versioned protected/retained S3 bucket. The bucket's privacy/versioning/encryption/TLS policy resources are individually protected and retained; the host has no bucket access yet.

The operator supplies an expected account and exact region/AZ/AMI/capacity. The SST provider uses `allowedAccountIds`; the example account and AMI are rejected by `run` before infrastructure creation. There are no cloud lookups for latest images, no application/harness pins, no Lambda/ECS resources, no HTTPS service, no telemetry collector and no backup policy in this slice.

Bootstrap creates the service identity and an empty mountpoint, enables an already-installed SSM Agent and installs the explicit volume utility. It never formats/mounts the volume or starts Crew. The utility checks both EBS by-id and serial, whole-disk shape, writability, holders, mounts, swap, signatures and mountpoint contents. Initial formatting is only an explicit newly-provisioned-volume operation. Existing ext4 reuse preserves contents and ownership. New directories are created only after the exact source/ext4 mount has been verified. Reboot automount and the future application's mount-readiness gate remain MC31.

SST uses supported dynamic imports inside its config functions. Actual raw user data is size-checked against 16 KiB; the final local rendered example is **7,304 bytes**. Instance boot depends on route association and SSM policy attachment. Existing-instance bootstrap updates and retained-volume replacement are documented as explicit operations rather than automatic recreation.

## Local evidence

- Frozen dependency install passed with SST `4.17.2`, AWS provider `7.55.0`, Pulumi `3.279.0`, TypeScript `5.9.3` and Node types `22.15.30`. An offline-cache recreation missed tarballs; the final frozen registry install restored the exact locked dependencies without changing versions.
- `CREW_CONFIG=config.example.json pnpm platform:install` passed, including after the async config/account guard changes. This initializes tooling only; no AWS calls or infrastructure creation were performed.
- `pnpm check` passed. Root independently confirmed the current infrastructure typecheck.
- Initial isolated seven-case run passed. Changed behavior was then rerun at its smallest useful layer: the actual resource-graph case after current S3 constructor changes; the SST config account/placeholder case after adding that boundary; the two config/payload cases after bootstrap hardening; and all four disk-guard cases after failure-injection/target-mount tests. All passed. These eight focused cases are the required isolated test script's coverage, not an application-suite pass.
- `pnpm check:shell` passed; actual rendered user data also passed `bash -n` within the payload test. `pnpm preview:local` passed and wrote ignored rendered files.
- Root independently ran the disk-guard file in a disposable Linux container with read-only source, no network and no host disks: four cases passed. This is still a mocked-device boundary, not proof against an actual EBS block device.
- Root's final independent run on frozen source passed the actual resource-graph and actual SST configuration tests: two cases, approximately 472 ms total. Root found no remaining source blockers; required CI and target acceptance remain separate gates.
- Ruby/Psych parsed the CI workflow with recursive duplicate-key rejection and asserted the Runtime and infrastructure working directories. Passed after correcting the new step's initial placement. `git diff --check` passed before the final documentation-only update.

The existing Linux verification job now installs/checks/tests the isolated infrastructure package without AWS credentials; all existing required gate names are preserved. No full workspace, web, browser or release suites were run locally. Required CI, actual account/AMI selection, AWS diff/apply, SSM/volume/reboot acceptance and later application/multiplayer/restore proofs remain outstanding.

The task is uncommitted at author handoff. No original checkout, checkpoint worktree, AWS account, live service, source branch history or deployment was changed.

## First required-CI correction

After initial handoff, root committed/opened the scoped PR. Required CI run `47536614939` for first source `a5a5fd7` failed both verification jobs at `Verify release guards`. Root reproduced `scripts/release-ci.test.mjs:132`: its existing pinned-Runtime workflow assertion requires the Channels and Runtime lockfiles to remain adjacent in the cache dependency list. The infrastructure lockfile had been inserted between them.

The minimal correction moves the infrastructure lockfile after that established pair. The existing test assertion was preserved. The exact failing Runtime-preparation case passed, then all 30 cases in `scripts/release-ci.test.mjs` passed; broadening to that one file was justified by the shared CI configuration contract. Ruby/Psych duplicate-key and Runtime/infra working-directory validation also passed. No infrastructure/application tests were repeated for this cache-order-only delta. A fix-forward commit and successful exact-source required CI remain root workflow steps; the original failed run is not acceptance evidence.
