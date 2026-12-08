# MC-32 first-slice references

- Approved checklist: [plan.md](plan.md), base `56d23f21d6056a2811573a2716804d83905d2524`, isolated `codex/crew-operations` worktree. Root maintains review/checklist.
- Existing native launcher `infra/crew-ec2/templates/start.mjs` and `scripts/install-config.mjs`: root-controlled config/selector, immutable release boundary, exact Crew/Runtime/Node receipt and asset validation. Diagnostics calls validation only with its own bounded data probe; never calls `startCrew`.
- Existing `templates/check-data.sh`: positive EBS identity, expected ext4 mount, private ownership and no root-filesystem fallback. Probe calls without `--mount-existing`.
- Existing `templates/minucrew.service` and `minucrew-logrotate`: private raw output and bounded numbered retention; health records use a separate optional unit. Explicit no-compression/no-date naming aligns metadata checks with host-global logrotate defaults.
- Hosted public status contract: `packages/control/src/team-access-contracts.ts` and `team-access-server.ts`; diagnostic accepts only expected setup boolean plus null unauthenticated session and never emits the body.
- Focused actual HTTP/temporary filesystem/process tests: `infra/crew-ec2/test/diagnostics.test.mjs`. Parent independent rendered-bundle runner: `/private/tmp/crew-operations-independent.mjs`, 8 passed; no target-service claim.
- Existing rendered systemd/Caddy verification: `infra/crew-ec2/test/install-linux.test.mjs`; extended in place for optional service/timer, remains Linux CI proof rather than a local Mac service activation.
- Existing account/data recovery boundaries: `docs/crew-account-recovery.md`, `packages/control/src/hosted-account-recovery.ts`, `hosted-data-recovery.ts`; database restoration and account access recovery are separate operations.

- [Official systemd.exec ProtectSystem semantics](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#ProtectSystem=), read 8 December 2026: `full` protects OS/config directories; `strict` makes the broader hierarchy read-only. The health unit uses `full` so it can observe the real data rw mount, with no mutation commands. Actual installed-unit namespace behavior remains target acceptance.

- Root-command security follow-up: `assertExecutable` in the rendered diagnostics validates fixed executable path/ancestors and resolved target before `safeCommand`. `diagnostics.test.mjs` exercises actual writable/non-executable temporary helper refusal without invocation and safe/unsafe symlink targets; fixture ownership uses the test UID at an explicit boundary rather than claiming real installed root ownership.
