# MC-31 — Repeatable installation, systemd and HTTPS

Status: source implementation and focused local verification prepared for root acceptance. The owner's 6 December 2026 go-ahead authorized this MC-31 slice; the checklist preceded source edits. PR/required CI and actual EC2 acceptance remain separate. Selected AWS account/region do not themselves authorize provisioning.

Base: `82aae70a3b6a4a0378ba6c61c4b4e9b41cb03e27` on `codex/crew-hosted-pilot`. Task: `codex/crew-install-https` in `/private/tmp/channels-crew-install-https`.

## Outcome and limits

- [x] Prepare a reproducible operator-controlled installation of an exact Crew source commit and its existing Runtime pin, under versioned root-owned releases.
- [x] Add guarded existing-volume boot mounting, a non-root systemd service, and one approved Caddy HTTPS origin forwarding cookies/Host/Origin and streaming SSE.
- [x] Document private first-owner setup, ordinary login, invitation links and operator-installed/authenticated server harnesses.
- [x] Preserve local SQLite, accepted app/account/recovery behavior and Runtime pin. No app/auth rewrite, Docker packaging, remote connectors, telemetry collector, automated backup schedule or safe-upgrade framework.
- [x] Do not create AWS resources, alter DNS, obtain certificates, install on a live host or start a model/harness during source preparation. Actual target acceptance requires the eventual approved EC2 host, domain and intended harness.

## File inventory

Keep this within the existing isolated infrastructure package; no application dependency changes.

- [x] Create `infra/crew-ec2/scripts/render-install.mjs`: strict HTTPS hostname/origin, exact source pins and bounded agent configuration; render a local installation bundle without AWS or secret input. Reuse existing config validation where suitable; do not turn examples into deployable cloud defaults.
- [x] Create `infra/crew-ec2/templates/install.sh`: root-only explicit immutable installation from operator-provided clean exact source checkouts; frozen dependency install and necessary Crew/web/all-adapter Runtime builds with dedicated non-root build ownership; validate source and assets before publishing/selecting a release. No shell-eval config, remote curl-to-shell, embedded GitHub credentials, automatic service activation or destructive release overwrite. Finalize root-owned release assets so agent processes cannot modify installed code.
- [x] Create `infra/crew-ec2/scripts/install-config.mjs` and `infra/crew-ec2/templates/installer.mjs`: shared strict configuration validation and a testable filesystem/process installer behind the thin shell entry point. These are added before implementation to keep shell quoting simple, centralize render/launch/install validation and exercise real publication refusal without mutating a host. Production paths remain fixed; tests supply isolated filesystem/process boundaries. Use a separate `crew-build` identity with private staging HOME, not the credential-bearing `crew` identity, for all dependency/build commands.
- [x] Create `infra/crew-ec2/templates/start.mjs`: validate root-controlled config/release selection, exact Crew and Runtime pins/assets, fixed loopback port and approved origin; use argv arrays, unique supported agent slots, explicit HOME/PATH and real project path. Reject missing/mismatched installation before invoking hosted CLI.
- [x] Create `infra/crew-ec2/templates/check-data.sh`: verify exact MC-30 EBS identity (`/etc/minucrew/volume-id`, by-id and serial), mounted ext4 source and safe persistent-directory identity/ownership. Fail closed on root-filesystem fallback, symlinks or mismatches without changing retained ownership.
- [x] Create `infra/crew-ec2/templates/minucrew-data.service`: mount the configured existing ext4 volume via the accepted MC-30 `--mount-existing` helper on reboot, never initialize/format it. Order before Crew and use explicit failure behavior.
- [x] Create `infra/crew-ec2/templates/minucrew.service`: dedicated crew account, guarded mount/config/start, explicit Node path, HOME/PATH, restrictive umask, graceful signal forwarding and bounded shutdown. Keep raw setup/recovery/agent output in private local files, with bounded local rotation; do not collect centrally. No MC-32 lifecycle collector hooks.
- [x] Create `infra/crew-ec2/templates/Caddyfile`: one validated hostname, no access logging, fixed loopback upstream, preserve approved Host/Origin/cookies, disable response buffering for SSE. Do not accidentally expose another local/control endpoint.
- [x] Create `infra/crew-ec2/templates/caddy-minucrew.conf`: an explicit package-service drop-in selecting the reviewed Crew Caddyfile without overwriting the distribution's default Caddyfile or starting/restarting Caddy during installation.
- [x] Create `infra/crew-ec2/templates/minucrew-logrotate`: private bounded local app-output retention with clear setup-proof sensitivity; full diagnostics/CloudWatch policy belongs to MC-32.
- [x] Update `infra/crew-ec2/package.json` and `.gitignore`: isolated local render/check commands and ignored installation output; only necessary script additions, no lockfile churn without dependency change.
- [x] Create `infra/crew-ec2/test/install.test.mjs`: executed launcher/render/install guards, source/pin/build failures, argv/forwarding behavior and actual publication refusal. Use explicit fake hardware/process boundaries; no host formatting.
- [x] Create `infra/crew-ec2/test/install-data.test.mjs`: executed mount/readiness failures for missing/wrong source, serial/type, symlinks, ownership and retained-volume behavior using existing guard-test conventions.
- [x] Create `infra/crew-ec2/test/install-linux.test.mjs`: actual systemd verification against an isolated temporary root and actual Caddy validation; enable explicitly in Linux CI with an extracted Caddy package, never install/start a service on the runner or host.
- [x] Update `.github/workflows/ci.yml` only if needed to include installed Linux unit/Caddy validation and the new focused isolated checks in the existing Linux infra step. Preserve all seven required job names, app/Runtime verification and existing cache adjacency contracts.
- [x] Create `docs/plans/crew-install-https/{operator,author-summary,review,references}.md`: exact commands/layout, trusted inputs, source receipt, focused evidence and outstanding actual-host gates. Reference Notes setup flows and accepted Crew CLI rather than inventing replacements.
- [x] Update `docs/plans/crew-single-server/operator.md` and `docs/plans/crew-ec2-foundation/operator.md` to link the new installation guide and clarify which bootstrap/mount behavior this slice adds. Do not rewrite historical MC-30 evidence.

If inspection requires changing this file inventory, update this checklist before implementing the additional path and record the reason. The writer owns source edits; root reviews independently and handles tracking/PR acceptance.

## Verification and acceptance

- [x] Identify each changed behavior and the smallest useful check before running it. Run new isolated install/data tests and infra types/shell/render checks; broaden only for concrete installer/persistence/packaging risk.
- [x] Validate Linux systemd units and rendered Caddy configuration using actual tools on a disposable local Linux environment where available; otherwise wire explicit CI validation and state the local limitation. No privileged mount tests or production service changes.
- [x] Verify commands against actual hosted CLI, Runtime loader and build output paths; inspect all three adapter build targets and source pin enforcement.
- [x] Independently review mount-before-write/boot ordering, release immutability, provenance, signal handling, private output, proxy headers and refusal paths. Add meaningful checks for demonstrated gaps rather than mirroring template text.
- [ ] Publish a scoped PR into `codex/crew-hosted-pilot`; focused local checks while draft, required CI after ready. Merge only with exact-source/current-target required evidence; milestone #152 remains draft. No release/tag/main merge.
- [ ] Update MC-31 and delivery map with implemented source versus pending target acceptance. MC-30 retains its provisioning/host gates; do not mark either Done from source checks alone.
- [ ] Later target gate, not claimed by source work: approved EC2/data mount, DNS/HTTPS certificate, real-cookie owner/invite/login/SSE, one intended installed harness turn, reboot/service ownership and browser-closure behavior.

## First required-CI fixture correction

PR #175's first source `ff9ff6d` failed the Linux verification job in the new bounded boot-wait test (`install-data.test.mjs`). A cached disposable `node:22` Linux container reproduced its exit-status assertion failure with read-only source and no network/host disks. The fixture's `attempts` counter collided with the helper's dynamically scoped local timeout limit; the production helper itself did not need changing.

- [x] Rename only the fixture counter to `probeCount`; retain success and exhaustion behavior, asserting success after two probes and exhaustion after exactly three.
- [x] Run only the exact affected case on macOS and the same Linux container: both passed. No broader infrastructure/application checks were repeated for this test-only change.
- [ ] Require successful exact-source CI on the fix-forward commit before integration; the original failed run is not acceptance evidence.
