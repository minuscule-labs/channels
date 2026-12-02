# Browser & Terminal correction slice — Builder evidence

Recorded 2026-12-01T21:29:15+00:00. Implementation author: Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`). Assignment: canonical Conversation sequence 9. Status: R1/R2/R3/V-01 corrections implemented and author-checked; targeted independent closure is still required. No self-approval or Done claim.

## Revision, source ownership and target

- Sole source/test writer: Builder. Reviewer and Verifier released process/artifact ownership before this correction assignment. No child agents or additional writers were created.
- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; every tool command set this cwd explicitly.
- Branch/HEAD: `codex/crew-browser-terminal` / `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus uncommitted changes including untracked source/tests.
- Assigned entry fingerprint: `2659e99e7e12c6fc916ce2c8795ffedf71d1912e79f523fdc97cb82b7a2e44f6` (22 non-doc files), independently frozen/reported at sequences 7/8.
- New full implementation fingerprint: **`8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`**, covering 24 changed/new non-doc files. `python3 /tmp/crew-feature-fingerprint.py` computes the same sorted relative-path/NUL/file-bytes/NUL SHA-256, including untracked files and excluding docs/generated artifacts.
- `review.md` and `verification.md` remain intact and attributed to their independent authors. They establish the original target's findings/checks, not independent acceptance of these corrections.

## R1 — preserve script-disabled updates and unrelated startup

Inspected `updater.ts` checksum verification, installation coordination, `npm install -g --ignore-scripts` and CLI `--version` verification; the release bundling/external/manifest contract; and node-pty 1.1.0's native loader/prebuild/install scripts. The updater implementation and its script-disabled safety policy are unchanged. No dependency lifecycle scripts were enabled, and no native build/download fallback runs automatically.

New `terminal-native.ts` has only type imports from node-pty. It resolves the native adapter with `createRequire(import.meta.url)` on terminal availability/create, not on CLI/control/daemon module import. Missing package, binary or ABI load returns a fixed sanitized unavailable diagnostic. Terminal create returns 409 without registering a fake session. Native spawn failures are also sanitized 409 responses. macOS helper execute-bit preparation happens only at actual create, not on availability reads.

Terminal list adds `support: { state: "available" | "unavailable", message? }`. This is **module availability**, not proof of shell execution. The pane displays the unavailable reason and disables New/Create when unavailable. Successful creation/running session state remains separate. General CLI/control startup and health do not require terminal support.

Native delivery is explicitly constrained: the existing node-pty 1.1.0 Linux script-disabled distribution does not supply a Linux binary, so native terminals are unavailable there unless a compatible adapter binary has been independently provisioned. No Linux/native success or installed-update acceptance is claimed. Existing macOS native adapter execution remains author-tested through real PTY/browser checks. Windows remains unavailable. A future Linux native-delivery solution must preserve the updater safety boundary; these corrections do not add arbitrary install scripts.

`terminal-native-compatibility.test.ts` provides a focused installed-layout compatibility check. It bundles the actual compiled CLI/control entry graph with the release external boundary, packages a disposable fixture, and actually runs the updater's `npm install -g --ignore-scripts <artifact>` arguments with an isolated npm prefix and offline environment. The fixture uses node-pty 1.1.0's actual JS native loader but deliberately omits native artifacts, modeling a script-disabled Linux layout on macOS. Build-only node-addon-api is omitted from that fixture manifest to keep installation offline; unrelated external dependencies are symlinked only from this assigned checkout after fixture installation. It asserts the fixture install-script sentinel did not run, CLI version/help work, authenticated control health/list work, support is unavailable and create returns 409. The same assertions run after removing node-pty entirely. This is a **compatibility fixture**, not an exact Linux release/update installation, real product service startup, full release build or packaging smoke.

## R2 — retain cleanup ownership after shell exit

Shell UI state and process cleanup ownership are now separate. The manager captures descendant PID/group/birth records while discoverable: at creation, on a 250 ms manager-wide interval and immediately before submitted newline/EOF input. Ownership metadata persists after parent exit/reparenting. Natural shell exit immediately starts TERM/KILL cleanup; Stop and host close also service owned jobs for exited sessions. Ended sessions with owned jobs or pending cleanup cannot be evicted or bypass session limits.

Each signal uses a fresh process table and a still-live owned member whose PID, process group and `lstart` birth signature match the tracked record. Historical group numbers alone are never signaled. Zombie entries are excluded. Tracking is capped at 4,096 records per terminal. If enumeration fails, stale records are not used to kill unverifiable groups. This is best-effort local process ownership, not adversarial OS containment.

The new real-PTY regression starts an ordinary background TCP server with HUP/TERM handlers, without nohup/disown/setsid/daemonization. It waits for readiness, submits normal shell exit (a second exit confirms shells that warn about running jobs), observes the shell's exited state **while the app is still alive**, then proves Stop/automatic cleanup and host shutdown terminate it and release its port. An unrelated detached process group stays alive across both paths. Teardown retains explicit process cleanup.

Limits: a process must be discoverable before its ancestry disappears; deliberately daemonized/reparented jobs before discovery, very short races between snapshots, enumeration failures and process churn are not full containment guarantees. The correction addresses the reproduced normal background-job case and removes the previous state-based permanent cleanup omission.

## R3 and V-01 — no isolated popups; meaningful credential/storage proof

Removed `allow-popups` from the isolated iframe sandbox; the explicit validated external-open control remains. No proxy or new navigation management was added.

The existing single Chromium flow now uses a same-site loopback subdomain and an explicitly SameSite=Lax controlled cookie. A regular top-level page and an otherwise equivalent sandboxed **non-credentialless iframe** both receive that exact cookie. The real credentialless product preview renders successfully and receives no cookie, authorization or referrer. Thus the cookie assertion has a positive control with matching frame/sandbox/navigation conditions; it is no longer explainable merely by cross-site/default-SameSite suppression.

The normal app page can write/read a known localStorage value. The actual opaque-origin product preview's localStorage attempt throws `SecurityError` and cannot read that ambient storage. This establishes representative **combined sandbox/credentialless policy** isolation, not independent causality for credentialless storage or exhaustive storage APIs.

A trusted repository click on the preview app's popup button actually calls `window.open`. It returns null/blocked, creates no extra page, and the controlled server records zero popup requests. The exact sandbox assertion also excludes popup permission. Initial Authorization absence is observed with no ambient page Authorization header configured; this is not a separate positive-control bearer-stripping proof.

Screenshot copied from the passing repository flow for durable review: [rework-isolated-preview.png](artifacts/rework-isolated-preview.png); SHA-256 `d6e6f4454423309df9f5c34c2f26dc74a36511e9c5643e56e11db9c62ff428c7`. It shows the Conversation beside the real app preview, blocked storage/popup results and empty request credential/referrer fields. This is a browser-test artifact, not interactive browser automation. The original screenshot is under `packages/web/test-results/work-surfaces-real-termina-36821-detach-and-explicitly-stops-chromium/isolated-preview.png`.

## Exact correction file delta

These 9 non-doc files differ from the original reviewed 22-file fingerprint (all other original file bytes are preserved):

- `packages/control/src/contracts.ts`
- `packages/control/src/terminal-http.ts`
- `packages/control/src/terminal-native.ts`
- `packages/control/src/terminal-sessions.ts`
- `packages/control/test/terminal-native-compatibility.test.ts`
- `packages/control/test/terminal-sessions.test.ts`
- `packages/web/src/components/conversation-work-pane.tsx`
- `packages/web/test-browser/work-surfaces.spec.ts`
- `scripts/build-release-package.mjs`

Docs changed by Builder: `plan.md`, `implementation.md`, new `rework.md` and the screenshot above. No changes to independent `review.md` or `verification.md`, manifests, lockfile, updater implementation, sibling Runtime, hosted/naming sources, Notes, installed services or other projects.

## Focused author checks and actual results

Risk/smallest useful checks were stated before execution. Environment: macOS arm64, Node v22.23.0, pnpm 8.15.5. These are Builder **author** checks. Passing checks were not broadened to full suites.

| Command | Actual result and applicability |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | Passed. Final run includes the corrected compatibility fixture resolver and shell-exit test. Compiled affected control/references only; no Runtime build. |
| `node --test --test-name-pattern='shell exit\|explicit stop\|host shutdown\|detach preserves' packages/control/dist/test/terminal-sessions.test.js` | Four existing affected lifecycle cases passed on the final production code. The new shell-exit case initially timed out at shell running-job confirmation. Only that test setup was then corrected; no production change followed. |
| `node --test --test-name-pattern='shell exit retains' packages/control/dist/test/terminal-sessions.test.js` | Passed 1/1, 6.13 seconds, after normal exit confirmation was added. Covers both Stop and shutdown after the shell exits and unrelated-group survival. Together with the previous row, five distinct affected lifecycle cases have passing evidence. |
| `node --test packages/control/dist/test/terminal-native-compatibility.test.js` | Passed 1/1, 2.41 seconds. An earlier fixture-only resolution failure (`@libsql/client` not owned by control) was corrected by resolving it from storage-drizzle and SDK from its actual exported subpath. No native product failure was hidden or substituted. |
| `node --test --test-name-pattern='installs only a checksum-verified' packages/control/dist/test/updater.test.js` | Passed 1/1, including preservation of `--ignore-scripts` and checksum-addressed installation. Updater source is unchanged. |
| `pnpm web:check` | Passed with terminal support diagnostics/UI and the tightened sandbox. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts --workers=1 --retries=0` | Passed 1/1, one worker, no retries; 5.5-second test/7.8-second total. Real PTY/app flow retains prior detach/replay/reload/Stop behavior and adds cookie positive controls, storage denial, blocked-popup checks and the screenshot. |
| `git diff --check`; `node --check scripts/build-release-package.mjs` | Passed. Docs and screenshot received content/visual review. |
| `python3 /tmp/crew-feature-fingerprint.py` | Final target `8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`. Includes untracked files; docs/artifacts excluded. |

Unchanged independent authority, HTTP authentication/replay/mutation boundaries and URL/session logic evidence in `verification.md` remains applicable to the unchanged relevant source. The terminal-list response's additive support field is exercised in the installed-layout probe. The original independent session-dimension/bounds test was not repeated because its validation logic was not changed; current control compilation and relevant lifecycle/create checks ran. Previous Vite build evidence belongs to the old full fingerprint; no current production-bundle pass is claimed and no production/release build was repeated here.

## Remaining gates and ownership handoff

R1/R2/R3/V-01 are addressed by this author slice and remain pending targeted independent review/verification closure against the **new full fingerprint**. No independent correction acceptance, human product acceptance, CI or release approval is claimed. Linux/exact-artifact installed update, native clean-install/architecture matrix, full product service startup under missing native support, production bundle for these corrections, broader browser/storage/navigation matrix and required CI/release gates remain pending. No full suites, routine release/packaging smoke, merge/tag/deploy, installed-service update, sibling Runtime mutation, extra Workspace/agent or Notes edit occurred.

All author build/test processes have completed. Source/test and artifact ownership are released at the attributed Conversation handoff; Builder will await targeted independent closure and will not continue source edits without a new assignment. Authenticated API handoff receipt will be appended after publication.

## Full current implementation inventory

| Non-doc file | SHA-256 |
| --- | --- |
| `packages/control/package.json` | `8e1c44de77795a38394dab33b82a0d4399623a72ac9a42e61ef6aa1f472ce861` |
| `packages/control/src/client.ts` | `f5a61baefbe397aabd7beafe04d279a82f163dc9570875ed1193bd72286d014a` |
| `packages/control/src/configuration.ts` | `ff5ea54aa6a4bd0756f23f2ca245865d006870d9eef377823946c18513b4fbf8` |
| `packages/control/src/contracts.ts` | `840c29dbc0da288e50c05d574bc4b2b060421a4980ea3860d03baeb53fa22005` |
| `packages/control/src/daemon.ts` | `368049f5b1c3ca5180f1dc9ff1a3d02f45b54e48e1a9927f91ef725dd8df425e` |
| `packages/control/src/server.ts` | `cbda69e4203b642cd068417709f5058eceb0e1143814df5538af84b40fc6e0d1` |
| `packages/control/src/terminal-http.ts` | `3862447ced8c5dc55e92e9ca5b29a4cbd12e78a4c3b49df3eb3f538c0cb53a80` |
| `packages/control/src/terminal-native.ts` | `7eba5e6d7e4ef2f6a0be637c4a8c12c296c8aa0886bcd72bbca713427888cf59` |
| `packages/control/src/terminal-sessions.ts` | `2403fdc38d83b8389507b99cbc974345e94b1d299b63236ea0fcb74454354a4b` |
| `packages/control/test/conversation-presets.test.ts` | `cb925bd3225a6073368f877cd51abddd6fe6847de7e9efaf6a71b77a99209d80` |
| `packages/control/test/terminal-http.test.ts` | `cedac63f6727c3b7bb6c482badeacae7b4d1a1be2c1d2dbf637dcabbfb80fdce` |
| `packages/control/test/terminal-native-compatibility.test.ts` | `8201657d46e3a331ae7946f11e6a643efbac430eede5eb640dba7706659b5bef` |
| `packages/control/test/terminal-sessions.test.ts` | `4dcac42dbe7d583d534ef60c0245dd940567e1919d46fa780952cd8fa3a3796f` |
| `packages/web/package.json` | `fb59b1d473b0412a222edcdc1c9f2202b527e6ed1f7578b64189e952778720e0` |
| `packages/web/src/components/conversation-page.tsx` | `f9fb19a4e3c10a7cb04d92c5405c1e723c6101733318113cb55279d7b3d941d2` |
| `packages/web/src/components/conversation-terminal.tsx` | `07cf39739d0d7c1fa0ad4a94644ff371da872ca53150e30b9b8bfed7481a9ffe` |
| `packages/web/src/components/conversation-work-pane.tsx` | `9991bbcf1b268eeaef397ab95631791c19f29ccae98799d77d9173bdc661020e` |
| `packages/web/src/lib/work-surfaces.ts` | `57fdc0633671d193f629cb9e08f98194cd5c6b895771a8a5e07c8dab9af20322` |
| `packages/web/src/styles.css` | `786daf05cc5b27bcc058dc7c3fbfcce5bcb31a95c5e19aad66744f1c8fd8ec7d` |
| `packages/web/test-browser/fixture-server.mjs` | `e25e9018b83df90b72c91639eeef765c8a4a5e7a61127b56c72546be7f614a71` |
| `packages/web/test-browser/work-surfaces.spec.ts` | `faef8fe5e5b28bf559ba79c93408e64f8290cbde1fadbbf010c398161e1b8d6c` |
| `packages/web/test/work-surfaces.test.ts` | `0ac3437623aaa6752c4a270b9525c124a05e793cd8f27ecf69f6f66a0672a80a` |
| `pnpm-lock.yaml` | `9fb124b21f1c5e3a2f0bbd81a129764ca62a041e2e37f228248364953b788336` |
| `scripts/build-release-package.mjs` | `77ec335b81f374bd3d2f5ed1f578091527fc1f07ad278a21ee9a6ac18f6630c0` |

## Authenticated Conversation receipt

HTTP 201: message `message_01a23384520c75f4964d56ced7d939df`, sequence 11, canonical Conversation `conversation_65a4f36da69a48cfbd0f1ed8764d4345`. Stored sender is owner `d1c39842-5f5d-444a-8fd6-4a2052a7915c`; body explicitly attributes implementation/checks to Builder, releases source/test and artifact ownership, and requests targeted independent closure through Foreman.

API readback HTTP 200 verified the published message ID, sequence 11 and exact new source fingerprint.
