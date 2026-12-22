# MC-31 review record

Root reviewed incremental source while the writer implemented the authorized file inventory. The following concrete findings were addressed before source freeze:

| Finding | Correction / focused evidence |
| --- | --- |
| Owned symlink selectors have mode 0777 | Root-control validation ignores symlink mode bits only for an explicitly allowed root-owned leaf; parent symlinks remain rejected. Actual filesystem case passed independently. |
| Configured Node may sit outside ordinary PATH | Reviewed Node directory is first in build, service and launcher PATH; its resolved root-controlled executable and receipt version are checked. |
| Raw `blockdev` readiness cannot run as `crew` | Readiness uses unprivileged `lsblk` RO and actual mounted rw options. Root's genuine non-root Linux case passed with real ownership and only device/mount probes mocked. No disk-group privilege added. |
| Boot can precede a separate NVMe by-id link | Root boot path waits at most 30 seconds for the exact device and calls existing-volume mounting only; fast ordinary readiness never waits or formats. Bounded-wait test passed. |
| Root Git commands could consult writable source metadata | Require root-controlled standalone source directories/ancestors and `.git/config` before any Git operation; `.git` worktree-file indirection is refused. Real Git archive fixtures verify source/pin/refusal paths; no repository credentials enter releases. |
| Native dependencies and imports need more than file presence | Normal frozen installs run as the isolated builder; compiled CLI `--help` and all three adapter imports are part of pre-publication commands. Controlled build-failure/missing-asset cases refuse selection. A genuine full-host build remains a target proof. |
| `runuser` resets HOME by default | Preserve the explicitly clean environment with `--preserve-environment`; staging HOME and absence of provider/operator env are asserted. Root verified actual Ubuntu behavior harmlessly. |
| Build failures were captured without usable diagnostics | Build commands intentionally inherit the private operator terminal; nothing is shipped centrally. Non-build validation fails generically and can be inspected through the read-only guard commands. |
| First-install `existsSync` misses dangling entries | Use lstat-based entry detection and refuse existing/dangling selectors/config/release destinations before builds. Refusal test passed. |
| Source Node minimum differed from package minimum | Enforce Node 22.17.1+ within Node 22 using numeric minor/patch comparison. |
| Shell `umask 077` masks requested public code/config modes | Explicitly finalize only newly created publication directory/file modes; refuse incompatible existing directory permissions. Actual umask077 success fixture asserts traversal/config/helper/Caddy/log modes and passed independently after the correction. Existing unrelated system directories are not chmodded. |
| Source packaging needs safe publication ownership | Builder owns only its work/home/store under a root-owned staging parent. Publication is copied into a separate root-controlled tree, symlink containment checked, and code finalized read-only before selection. |
| First required CI exposed a Bash fixture counter collision | PR #175 source `ff9ff6d` failed Linux at the bounded boot-wait case. An actual cached Linux reproduction confirmed the mock `attempts` counter resolved to the helper's dynamically scoped local timeout limit. Renamed only the fixture counter to `probeCount`; success-after-two and refusal-after-exactly-three probes passed in the single affected case on macOS and Linux. The production helper was unchanged; fresh exact-source CI remains required. |

## Independent local acceptance and limits

Root reported no remaining known source findings after the final permission correction. Its exact new Linux validation test passed with actual Ubuntu24/systemd255 and cached Caddy, without networking or service activation. Unit verification uses an isolated temporary root, executable placeholders and a stand-in package Caddy base unit. The active proxy proof uses the same upstream block over local HTTP and confirms headers, cookies, host isolation and unbuffered SSE; it does not obtain public certificates or prove an actual EC2 endpoint.

The original install/data run's single failure was a non-root macOS fixture permission issue, not waived product acceptance. The affected success case and then the whole install file passed after fixture correction. Final product umask changes were separately exercised under real umask077, then independently rerun by root. Shell/JS syntax, workflow structure, the affected release-CI contract, unchanged frozen dependency installation, SST provider/type initialization and the existing infra typecheck passed; required exact-source CI is still a separate gate.

No provider/model, live installation, AWS resource, DNS record or certificate was started/changed. Actual EBS/kernel/reboot and installed-build behavior remain target acceptance. Safe upgrades/central diagnostics remain MC32; backup scheduling/policy and off-server restore remain MC10; multiplayer/reconnect remains MC33. No app/account behavior or Runtime pin was changed.
