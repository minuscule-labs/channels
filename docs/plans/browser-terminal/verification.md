# Browser & Terminal — independent focused verification

Status: all assigned focused execution checks passed; no product failure observed. One credential-isolation assertion-strength gap remains below. This is independent Verifier evidence, not Builder author evidence, full regression, release approval or human acceptance.

Verifier: `identity_056a0e9d11e24423aac27653ff9f7ed9`. Assignment: canonical Conversation sequence 5. Run window: 2026-12-01 21:13–21:14 UTC; evidence recorded immediately afterward.

## Exact target and source stability

- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels` (explicit cwd on every shell command).
- Branch: `codex/crew-browser-terminal`.
- HEAD: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus the Builder's uncommitted implementation, including untracked source/tests.
- Pre-check command: `python3 /tmp/crew-feature-fingerprint.py`.
- Pre-check SHA-256: `2659e99e7e12c6fc916ce2c8795ffedf71d1912e79f523fdc97cb82b7a2e44f6`.
- Same fingerprint after compile/backend/web checks, after Chromium, after static dependency/test inspection, and at final handoff. The helper covers all 22 changed/new non-doc files, including untracked files, using the implementation handoff's path/NUL/bytes/NUL algorithm.
- Environment: Darwin arm64, Node `v22.23.0`, pnpm `8.15.5`; installed node-pty `1.1.0`, xterm `5.5.0`, fit addon `0.10.0`.
- No source, tests, manifests or lockfile modified. Only this evidence file and ignored build/test artifacts were written. Reviewer owns separate static-review evidence.

## Risk and smallest meaningful checks

Changed behavior is privileged local PTY execution with private resource-scoped HTTP/SSE, replay and lifecycle control, plus xterm UI and isolated loopback preview. Native execution and authentication/privacy boundaries justify one combined focused pass: affected control compile, both new backend test files, the actual directory-authority case, focused web logic/typecheck and one real Chromium wiring test. No full suite, routine packaging check or additional browser matrix was run.

## Independent commands and observed results

All commands below ran from the exact checkout above; every check exited 0 on its first independent run, without retries or fixes.

| Command | Observed result |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | Passed affected control/reference compilation. |
| `node --test packages/control/dist/test/terminal-sessions.test.js packages/control/dist/test/terminal-http.test.js` | Passed 9/9, 0 skipped: five PTY cases and four HTTP cases; 12.46 seconds. |
| `node --test --test-name-pattern='terminal working directory' packages/control/dist/test/conversation-presets.test.js` | Passed the one selected directory-authority case. |
| `pnpm web:test work-surfaces` | Passed 3/3 in one file. |
| `pnpm web:check` | Passed web TypeScript check. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts --workers=1 --retries=0` | Passed 1/1 Chromium, one worker, no retries; test 3.8 seconds, total 6.1 seconds. Used package command directly to avoid the root wrapper's workspace-wide build. |
| `pnpm --filter @minu/channels-control list node-pty --depth=0` | Installed production dependency `1.1.0`. |
| `pnpm --filter @minu/channels-web list @xterm/xterm @xterm/addon-fit --depth=0` | Installed dependencies `5.5.0` and `0.10.0`. |

Raw output: ignored local artifacts `packages/control/dist/verifier-evidence/{control-compile,terminal-tests,directory-authority,work-surfaces-logic,web-typecheck,chromium}.log`. Playwright generated `packages/web/test-results/.last-run.json`; the passing configuration retained no screenshot or failure trace. No extra browser run was performed to obtain screenshots.

### What those checks actually cover

- Real native PTYs, interactive input, resize acceptance, replay bounds/gap, missing-output cursor replay, detach survival, ended-input rejection, independent identity/Workspace/Conversation scope checks, session/attachment bounds, and process shutdown. A separate background job ignoring TERM/HUP is exercised for stop-plus-close and host close; it is not a general daemon-containment proof.
- HTTP cookie authentication, hostile Origin/Host rejection, cross-Conversation mutation/stream denial before SSE success, input/resize requests, Last-Event-ID precedence, expired-session output suppression, permission recheck after body admission, bounded/malformed requests.
- Actual configuration authority test uses owner/member/agent/nonparticipant-admin/removed-participant cases and canonical-path/symlink-escape rejection; HTTP fixtures otherwise inject the scope resolver.
- URL protocol/credential/remote/current-Crew-host admission and terminal selection logic.
- Chromium uses actual xterm input to start an HTTP app through node-pty, checks output, closes/reopens the pane and sees replay, rejects a remote URL, embeds app content, reloads preview, explicitly stops and observes its port close. A unique terminal-output marker is absent from the public messages response. This is not a full public-event privacy audit.

## Browser credential-isolation evidence review

Inspected `packages/web/test-browser/work-surfaces.spec.ts:12–63` and `packages/web/src/components/conversation-work-pane.tsx:13,104–105`.

- Browser page-wide fixture Authorization headers are explicitly cleared; service-authenticated fixture/API requests are separate. The app echoes actual request Cookie/Authorization/Referer headers into its HTML; the frame assertion observes all three empty, not merely DOM attributes.
- The test checks the exact sandbox without `allow-same-origin`, the credentialless attribute, and successful content rendering. Implementation uses `referrerPolicy="no-referrer"` and rejects unsupported credentialless embedding.
- **V-01 — P2 verification gap, not an observed product defect:** `packages/web/test-browser/work-surfaces.spec.ts:41–54` adds a cookie without explicit SameSite eligibility, then embeds `127.0.0.1` from `minu-channels.localhost`. There is no positive control showing that this cookie reaches an equivalent non-credentialless frame. Default SameSite/cross-site cookie policy can independently suppress it. Consequently the passing empty-cookie assertion does not establish that credentialless caused exclusion, despite the line 41 comment. Authorization absence is observed with no ambient page Authorization credential configured, not a positive-control token-stripping test. No browser storage read/write assertion exists. Follow-up, if stronger isolation acceptance is required: Builder should use an eligible controlled cookie plus positive control and a representative storage-isolation assertion. No test changes or additional runs were made by Verifier.
- Current evidence supports the tested headers being absent and the configured browser isolation attributes; it must not be described as exhaustive credential/storage/redirect isolation acceptance.

## Native dependency and release implications (static inspection only)

- `packages/control/package.json:44` adds production `node-pty`; lockfile entry `pnpm-lock.yaml:4588` pins `1.1.0` and marks `requiresBuild: true` with `node-addon-api` transitively installed.
- `scripts/build-release-package.mjs:14,125` excludes node-pty from esbuild bundling and adds it to the generated release dependency manifest. Static wiring is present; no release package was built or installed independently.
- Read the installed node-pty manifest and `scripts/{prebuild,post-install}.js`: install uses `node scripts/prebuild.js || node-gyp rebuild`; prebuild selection checks platform/architecture directory presence, otherwise native compilation is required. Release environments need compatible binaries/helpers or build prerequisites and enabled lifecycle scripts; directory presence alone is not a runtime compatibility proof.
- `packages/control/src/terminal-sessions.ts:66–70` best-effort repairs macOS prebuilt spawn-helper execute permission. Existing local installation actually spawned PTYs in the independent backend and browser runs. This does not validate a fresh dependency installation, read-only install layout, packaged startup or another OS/architecture/Node version.
- Windows terminals are explicitly unavailable at `terminal-sessions.ts:87`. Linux native installation, process-group behavior and release startup remain unverified gates. No sibling Runtime source/build, installed-service replacement or release workflow was invoked.

## Evidence reused and limits

- Reused only Builder-attributed production Vite build evidence from `implementation.md`, applicable because the complete 22-file source/dependency/config fingerprint remained exact. It remains author evidence; no independent production-bundle pass is claimed.
- Full regression/CI and all required merge/release gates remain outstanding. No full workspace/web/browser suites, clean install, packaging smoke, Linux/cross-platform matrix, narrow-screen or alternate-browser run, production-preview browser mode, unsupported-browser interaction or storage/redirect acceptance test was performed.
- Not stress-tested: host-wide session saturation, slow-consumer buffering, concurrent HTTP admission exhaustion, lifetime input saturation, or the 15-second membership-revocation refresh window. Passing scoped tests do not constitute a full security audit.
- Process groups are not containment of deliberately daemonized/reparented descendants or processes created beyond the stop snapshot. Existing implementation handoff accurately treats those as limits.
- No interactive browser/Channels management automation, additional agent/Workspace, merge/tag/deploy, hosted/naming edit or Notes update occurred.

## Handoff and ownership release

All assigned executions are complete; no check remains running and no repeat cycle is planned. Build/test/browser artifact ownership is released. Source writer authorization was not acquired or changed. Foreman should combine this independent passing execution evidence and V-01 evidence limitation with the separately assigned static review before deciding acceptance or reassigning Builder. This document does not mark the feature Done.

## Targeted independent correction closure — 2026-12-01

**PASS within the assigned local first-slice scope.** R1 startup compatibility/safety, R2 post-exit cleanup, R3 popup blocking and V-01 assertion-strength corrections passed the independent focused checks below. No failure was observed. The earlier findings/results above are preserved historical evidence for the original fingerprint, not descriptions of the corrected target. This closure is Verifier evidence, separate from Builder's rework author checks and Reviewer's static closure; it is not Linux native delivery, release approval or Done status.

### Target, integrity and risk

- Assignment: canonical Conversation sequence 14; Verifier `identity_056a0e9d11e24423aac27653ff9f7ed9`.
- Explicit shell cwd throughout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`.
- Branch `codex/crew-browser-terminal`; HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus uncommitted implementation, including untracked files.
- `python3 /tmp/crew-feature-fingerprint.py` pre-check at 21:32:04 UTC: `8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`, all 24 non-doc changed/new files. It matched after backend/type checks, after Chromium/Vite, after inspection and at final handoff. Docs/artifacts are excluded by the established helper algorithm.
- Same Darwin arm64 / Node v22.23.0 / pnpm 8.15.5 environment as the initial verification. Assigned executions completed by 21:33:20 UTC.
- Changed risks: lazy native availability and installed-layout startup boundary, broader lifecycle ownership tracking, and stricter preview navigation/credential assertions. Smallest useful checks were stated before execution: affected control compile, three assigned backend files, exactly one updater-safety case, web typecheck, one updated Chromium case and one focused production Vite build. No full suite or routine release workflow.

### Commands and actual independent results

Every command exited 0 on its first independent correction run; no retries, test/source edits or corrective reruns.

| Command | Observed result |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | Passed affected control/references compilation. |
| `node --test packages/control/dist/test/terminal-native-compatibility.test.js` | Passed 1/1, 0 skipped; 2.08 seconds total. |
| `node --test packages/control/dist/test/terminal-sessions.test.js` | Passed all 6/6, 0 skipped; 19.11 seconds. Includes new shell-exit cleanup regression (5.63 seconds) plus existing lifecycle, replay, bounds and scope checks. |
| `node --test packages/control/dist/test/terminal-http.test.js` | Passed all 4/4, 0 skipped; 9.31 seconds. Fresh current HTTP boundary evidence rather than relying only on the prior run. |
| `node --test --test-name-pattern='installs only a checksum-verified' packages/control/dist/test/updater.test.js` | Passed exactly 1 selected case, 0 skipped; checksum-verified writable global install safety and preserved `--ignore-scripts` assertion. |
| `pnpm web:check` | Passed current web typecheck. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts --workers=1 --retries=0` | Passed 1/1 Chromium, one worker, no retries; test 5.0 seconds / total 7.3 seconds. |
| `pnpm --filter @minu/channels-web exec vite build` | Passed current production web bundling, 7.02 seconds. Lazy terminal and xterm chunks emitted (xterm 289.67 kB / 72.13 kB gzip). Vite warned that some application chunks exceed 500 kB; no bundle-size remediation or packaged-startup acceptance is claimed. |

Raw logs: `packages/control/dist/verifier-evidence/correction/{control-compile,native-compatibility,terminal-sessions,terminal-http,updater-safety,web-typecheck,chromium,vite-build}.log` (ignored local artifacts). Current repository browser run generated `packages/web/test-results/work-surfaces-real-termina-36821-detach-and-explicitly-stops-chromium/isolated-preview.png`. Existing durable Builder screenshot `docs/plans/browser-terminal/artifacts/rework-isolated-preview.png` was preserved; SHA-256 confirmed `d6e6f4454423309df9f5c34c2f26dc74a36511e9c5643e56e11db9c62ff428c7`. Screenshot attribution remains Builder's original browser run; the current screenshot is an independent-run artifact. No extra browser session or viewport matrix was used.

### R1 — native-unavailable compatibility and updater safety

Inspected `terminal-native.ts`, the actual installed-layout test and unchanged updater implementation/test. `git diff -- packages/control/src/updater.ts packages/control/test/updater.test.ts` was empty; updater line 209 still invokes `npm install -g --ignore-scripts`. No install safety setting was weakened.

The compatibility test really packages and offline-installs a disposable fixture into a private temporary npm prefix using those arguments. It uses actual node-pty JavaScript with native artifacts deliberately omitted, asserts an install-script sentinel did not run, and then probes both missing-binary and entirely missing-package layouts. On each, CLI version/help and browser-authenticated control health/list succeeded, support explicitly reported unavailable, and terminal creation returned sanitized 409 rather than a fake running session. The independent updater test additionally confirms its existing checksum/install contract through its mocked command runner; it is not itself a real product updater invocation.

This establishes resilience to native-load failure in the bundled entry graph and explicit unavailable behavior on this host. The compatibility fixture is not the exact release package: it omits node-addon-api build headers to stay offline and symlinks unrelated external dependencies from this checkout. It does not start the entire installed product service, deliver a Linux native binary, execute a real Linux update or validate every Node ABI. `support.state=available` means adapter module loaded, not that a shell has successfully spawned. Actual local native operation is separately exercised by the PTY/browser cases. R1 closes for the explicitly constrained slice: unrelated startup remains usable without native terminals, safety policy is preserved, and Linux/exact-artifact native delivery remains a release gate.

### R2 — cleanup survives shell exit

The new regression (`terminal-sessions.test.ts:137` onward) passed both Stop and host-close paths. It launches a background TCP app using ordinary shell job control (no disown/setsid/daemonization), waits for readiness, exits the shell, confirms the app PID is still alive after the session becomes exited, then verifies PID termination and released port. An unrelated detached process is checked alive after each cleanup path. The test intentionally handles HUP and TERM to make survival/escalation deterministic; it does not independently reproduce Reviewer's specific default-Bash/no-signal-handler recipe. Automatic cleanup starts at shell exit, so the Stop branch demonstrates the combined natural-exit/Stop path, not isolation of which call delivered the final kill.

Read current ownership tracking: descendants are captured before newline/EOF input and periodically while discoverable, persisted after shell UI exit, and freshly matched by PID/birth/group before signaling. No historical group number alone is trusted. Real unrelated-process survival is covered; synthetic PID-reuse/collision, enumeration failure and adversarial churn were not runtime-tested. No containment guarantee is made for ancestry disappearing before discovery or deliberately escaped daemons. R2 closes for the reproduced retained-background-job cleanup defect, within those limits.

### R3 / V-01 — preview popup blocking and meaningful isolation evidence

Inspected and executed `work-surfaces.spec.ts:35–92` against the product iframe policy.

- The controlled explicitly Lax cookie reaches the normal app page **and an equivalent non-credentialless sandboxed iframe** in this actual Chromium context. The product credentialless preview then renders with Cookie/Authorization/Referer all empty. The prior cross-site/default-SameSite explanation is no longer sufficient: the frame positive control really receives the same cookie.
- A normal app page writes and reads a known localStorage value; the product opaque preview's attempt receives `SecurityError`. This is representative **combined sandbox/credentialless policy storage denial**, not independent credentialless-storage causality or exhaustive storage API coverage. Authorization absence is observed without an ambient browser Authorization header; no positive-control bearer-stripping claim.
- The sandbox assertion excludes `allow-popups`. A trusted click in the actual preview executes `window.open`, returns blocked/null, creates no additional page and leaves the app's popup-request count at zero. Explicit validated external-open remains in the product code; its interaction was not separately browser-tested.
- Existing real terminal execution, detach/replay, invalid remote URL rejection, preview reload, explicit Stop/port closure and public-message marker-absence checks also passed.

**V-01 is closed** for the requested cookie positive control and representative storage proof. **R3 runtime verification passes** for the controlled popup attempt. This is one desktop Chromium flow, not exhaustive browser/redirect/navigation or credential isolation acceptance.

### Reused evidence, deferred gates and ownership release

Reused the initial independent directory-authority case and 3 web URL/session logic cases: `configuration.ts`, `conversation-presets.test.ts`, `work-surfaces.ts` and `work-surfaces.test.ts` retain their original handoff hashes. Their logic is outside the nine-file correction delta; current control/web types still pass. Current native/session/HTTP/browser/build checks above are fresh independent runs. The old author Vite result is not reused for current bundling; the new independent result supersedes it for this target.

No full workspace/web/updater/browser suite, release build/check, routine packaging smoke, real Linux or exact-release update, cross-platform/clean-native-install matrix, complete installed-service startup, narrow-screen/alternate-browser/production-preview interaction run, or stress/security audit was performed. Required CI and merge/release gates remain outstanding. No source/test/config/manifest changes, other checkout/Notes/Runtime edits, additional agents/Workspaces/children, installed-service replacement, merge/tag/deploy or interactive Channels/browser management occurred.

All assigned checks have stopped. Build/test/browser artifact ownership is explicitly **released**; no source writer is authorized by this verification. Targeted independent runtime closure is PASS with the stated platform/release limits. Foreman should reconcile the separately assigned static closure before any acceptance decision. The feature is not marked Done.
