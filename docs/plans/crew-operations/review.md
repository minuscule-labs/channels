# MC-32 diagnostics review

Scope: first read-only diagnostics/optional monitoring slice on accepted integration56d23f2. Upgrade switching/rehearsal, actual installed EC2 signals, CloudWatch/alerts, off-server recovery and main landing are separate gates.

## Review boundaries

- Inspect final structured report fields/codes and hostile HTTP/command/config errors; no raw bodies, stderr, exception strings, setup/session data, project/origin/agent names.
- Ensure real HTTP timeout is absolute even for drip/headers-only servers, body bytes capped and requests fixed to loopback/approved Host without cookies or redirects.
- Use existing data/receipt validation without mounting storage, starting harnesses, touching state or inheriting the launcher's unbounded data subprocess.
- Run root subprocesses with fixed binaries, bounded time/output, explicit clean environment and fixed trusted CWD. Root pnpm must not discover project configuration from caller CWD.
- Check both root and data filesystem headroom; data stats only after mount guard passes. Report failures rather than clean/restart anything.
- Private log checks inspect metadata, never contents; inherited logrotate compression/date suffix must not produce spurious failures. Optional health service/timer stays disabled and independent of app activation.
- Installation renderer/publication and actual Linux systemd checks must include helpers/optional units without weakening immutable installation or modifying live services.

## Evidence

Parent independently passed eight checks against the actual rendered installation bundle: approved Host/path/no cookie, valid unauthenticated status, session-bearing body refusal without echo, oversized body refusal, absolute hanging-body deadline, redirect refusal, actual child cwd/environment isolation and actual timeout/output limits. Runner: `/private/tmp/crew-operations-independent.mjs`. Initial direct import of an unrendered template failed because its install-config sibling is only copied during rendering; corrected the runner to exercise the real bundle, without product changes.

Writer reports five focused diagnostic cases and six affected install cases passing, plus check:install/check:shell. New rendered units are included in the existing actual Linux systemd fixture; CI must supply that platform proof. Final no-package-manager delta reruns the affected receipt test; unrelated HTTP/application/browser matrices do not need local repetition.

Review caught and resolved root-CWD/environment inheritance, inherited logrotate compression/naming mismatches, omitted root-disk headroom and periodic root package-manager execution. Probe now uses only validated build-pnpm receipt metadata, avoiding Corepack downloads/config discovery. Review also caught ProtectSystem=strict remounting data read-only within the monitor namespace, conflicting with the unchanged disk-readiness guard. The optional service uses ProtectSystem=full, retaining no-new-privileges/home/temp protections and code-level read-only behavior. This is not a kernel-enforced read-only data sandbox. Actual installed namespace/readiness/failure proof remains a host acceptance gate, separate from CI unit syntax. No app/Runtime/dependency/Docker/resource changes. Required exact-head/current-base CI remains pending; focused local passes are not full-suite/installed-host acceptance.

## Operational teardown receipt

8 December2026 owner requested removing local Docker preview. Exact container31c58478aa88, Compose network and image5f2859df6d57381ca6edb79f63045279adcab7c58f500fcbed18520febf3ccbc removed; named data volume retained. No unrelated resources/cache pruned, no AWS or installed native service action. Accepted Docker source/proof remains #176.

## Final root-command permission review

Root review found that the new root monitor must validate the previously crew-run data helper before executing it. Final delta checks the executable path, resolved target ownership/nonwritable ancestry and regular/executable type before invocation; systemctl validation is cached only within one probe. A real temporary helper with group-writable or missing executable mode is refused without calling the command, and unsafe symlink target is refused. Three affected receipt/failure/helper cases and syntax passed after this delta. Initial0caad76 CI was superseded during draft review; only fresh final-head CI can authorize merge. HTTP/process transport code is unchanged, so applicable independent eight-case evidence is retained.

## Linux fixture correction

CI48063454945 on sourcec20c24d rejected the healthy/low-space fixtures. Parent and writer reproduced the same failures on Mac with umask0002 creating group-writable ancestor directories; production root-control correctly refused them. Actual runner umask was not captured, and this correction alone did not resolve Linux. Fixtures now explicitly create0755 ancestors and expose fixed checks in failure messages. Three affected cases passed under0002 and normal umask; parent independently reran the original two reproductions successfully after the fix. Product guards, helper code, HTTP transport and app behavior are unchanged. Fresh corrected-head required CI is mandatory; no gate waived.

## Platform-independent tool metadata fixture

CI48064332646 on source1525b45 narrowed the remaining failure to installation-invalid; other safe checks passed. Runner log confirms Ubuntu26.04/Node22.23.5, ruling out the Node minimum. The fixture trusted only literal/usr/bin/env, whereas production correctly validates both tool path and resolved target. Exact runner env target was not captured, so no exact filesystem root-cause claim is made. Replaced the unrelated OS utility with fixture-local0755 pnpm metadata (never executed), retaining actual path/target permission validation. A real local symlink outside fixture authority reproduces the old trust-boundary failure and restoring local metadata restores healthy status. Four affected cases passed under0002 and normal umask. Production source/guards and transport are unchanged; fresh final-head CI remains mandatory.
