# Current correction handoff

Builder completed the authorized R1/R2/R3/V-01 correction slice from Conversation sequence 9. Current status: **author-checked, awaiting targeted independent closure**. Source remains uncommitted on `codex/crew-browser-terminal`, HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`.

Current full non-doc fingerprint (24 files): `8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`. Exact fixes, current hashes, focused commands/results, corrected fixture failures, screenshot and native/platform limits are in [rework.md](rework.md). Reviewer/Verifier evidence remains attributed and intact in [review.md](review.md) and [verification.md](verification.md); those documents cover the previous fingerprint and do not approve these corrections.

Current changes add lazy optional native loading/unavailable diagnostics while preserving script-disabled updates, retain cleanup ownership after shell exit, remove iframe popups and add cookie positive controls/storage/popup proof. No Linux installed update or exact release packaging pass is claimed. Source/test and artifact ownership are released at the new Conversation handoff; await targeted independent closure.

---

# Initial Builder handoff — historical evidence for the original fingerprint

Status: implementation ready for independent review; author verification completed. No independent review or verification is claimed. Canonical Conversation: `conversation_65a4f36da69a48cfbd0f1ed8764d4345`, MinuCrew Engineering Workspace `workspace_01a2321f546175bb9396eacb41c39ab5`.

Recorded 2026-12-01T20:58:19+00:00 by Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`). Builder preserved and completed the prior worker's partial implementation. Earlier checklist marks were not accepted as test evidence; all results below were actually run by this Builder.

## Revision and file state

- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`.
- Branch: `codex/crew-browser-terminal`.
- HEAD/base: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`.
- Implementation is **uncommitted**: 22 changed/new source, test, manifest, lockfile and build-script files, plus `docs/plans/browser-terminal/plan.md` and this evidence file. Untracked files are part of the reviewable diff; plain `git diff` alone omits them.
- Implementation SHA-256: `2659e99e7e12c6fc916ce2c8795ffedf71d1912e79f523fdc97cb82b7a2e44f6`. Algorithm: sort changed tracked and untracked non-`docs/` paths; SHA-256 the concatenation of each UTF-8 relative path, NUL, full file bytes, NUL. Individual hashes below permit exact source comparison. Generated `dist`, caches and browser results are ignored build artifacts.
- The directory-authority test and web checks passed on the same relevant file bytes retained here. Subsequent edits affected only terminal HTTP admission/tests; those received the focused reruns below.

## Behavior and file inventory

- `packages/control/src/terminal-sessions.ts`: real `node-pty` interactive login shell on the local POSIX host; current human/workspace/Conversation ownership; safe session views; input/resize validation; output replay and explicit gap; detach without process termination; explicit Stop with TERM followed by KILL after two seconds. Snapshot descendant job groups before shell termination so foreground/background job-control groups receive shutdown even when the shell exits first. Daemon shutdown prevents new terminals and waits for pending escalation.
- `packages/control/src/terminal-http.ts`: private cookie-authenticated list/create/input/resize/stop/SSE routes under `/local/conversations/:conversationId/terminals`. Ownership and cursor validation precede SSE 200; Last-Event-ID takes precedence on EventSource reconnect. Recheck permissions after body parsing and before mutation. Browser authentication is checked on each live output release; idle streams recheck authentication and resource authorization every 15 seconds. Slow consumers disconnect and recover from bounded replay.
- `packages/control/src/{configuration,server,daemon,contracts,client}.ts`: reuse the existing Host/Origin/browser-session policy; require current active human Workspace owner/admin and active Conversation participation; resolve a canonical primary working folder within the canonical Workspace root (threads use parent folders). No public terminal events, absolute paths or terminal output are emitted through Conversation transport. The existing public API/MCP contracts remain intact; private terminal methods are additive.
- `packages/control/test/{terminal-sessions,terminal-http,conversation-presets}.test.ts`: real PTY execution, bounded replay/gap, missing-output cursor replay, detach, state validation, independent scope dimensions, permissions/expiry, request admission, canonical-directory and symlink escape rejection, and shutdown of a separate job group ignoring TERM/HUP.
- `packages/web/src/components/{conversation-work-pane,conversation-terminal}.tsx`, `packages/web/src/lib/work-surfaces.ts`, `packages/web/src/components/conversation-page.tsx`, `packages/web/src/styles.css`: optional Terminal/Preview pane, current local host/session state, explicit New/Stop, fit/resize, recoverable error notices, replay-gap warning, bounded pending input and lazy xterm imports. Closing/switching tabs detaches; reopening selects the newest running session. Conversation changes key the pane to prevent stale state reuse. Desktop split pane and narrow-screen overlay.
- Preview accepts HTTP(S) loopback names/addresses only, rejects URL credentials and the Crew hostname, and strips fragments. It embeds directly with an opaque-origin sandbox, credentialless network/storage context and no referrer. Browsers without credentialless iframe support cannot embed; validated external open remains available. No preview proxy, arbitrary remote targets, execution tokens in URLs, or agent-controlled browser is introduced. The UI explains framing and same-origin storage limitations.
- `packages/web/test/work-surfaces.test.ts`, `packages/web/test-browser/{fixture-server.mjs,work-surfaces.spec.ts}`: focused URL/session logic and one repository-owned Chromium flow using a real PTY-backed fixture. Test pages have no fixture Authorization override; an explicit cookie probe establishes that preview requests omit cookies as well as authorization/referrer. Public Conversation messages exclude the unique terminal output marker.
- `packages/control/package.json`, `packages/web/package.json`, `pnpm-lock.yaml`, `scripts/build-release-package.mjs`: add `node-pty@1.1.0`, `@xterm/xterm@5.5.0`, `@xterm/addon-fit@0.10.0`; keep the native dependency external to the release bundle and in the generated release dependency manifest.
- `docs/plans/browser-terminal/{plan,implementation}.md`: assigned scope, current checklist and this evidence.

## Resource policy

- Four active/stopping terminals per human/Workspace/Conversation; 32 retained host sessions total. When the host cap is reached, the oldest fully ended session may be evicted; otherwise create returns a conflict.
- 256 KiB UTF-8 replay per terminal with sequenced frames of at most 8,192 UTF-16 code units, preserving surrogate pairs; explicit gap if history rolled over.
- Four live attachments per terminal; SSE disconnect once pending response buffering exceeds 512 KiB (plus at most one bounded serialized frame).
- 64 KiB per input; 8 MiB lifetime input budget per session. The UI tells the user to create a new terminal when the lifetime budget is exhausted. Browser pending input is limited to 256 KiB.
- HTTP bodies: 128 KiB and an absolute five-second read deadline; 32 concurrent terminal admissions. Dimensions: 2–500 columns, 1–300 rows.
- Session metadata/output are memory-only and private to this daemon. A host restart loses history/session IDs and ends managed terminals. Hiding a pane keeps processes running until explicit Stop or host shutdown.

## Author checks actually run

All commands ran from the checkout above, with explicit cwd, on macOS arm64, Node `v22.23.0`, pnpm `8.15.5`. Smallest useful checks were identified before testing. No previous worker results were reused.

| Command | Actual result and scope |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | Final run passed (exit 0). Compiles affected control package and its references; no Runtime source build or modification. |
| `node --test packages/control/dist/test/terminal-sessions.test.js packages/control/dist/test/terminal-http.test.js` | Initial seven cases passed. After HTTP hardening, final-source run passed all five session cases and three of four HTTP cases; one new Host-header assertion failed because Node fetch ignored its Host override. That assertion alone was corrected to use `node:http`; no production source change followed this run. |
| `node --test --test-name-pattern='rechecks permission' packages/control/dist/test/terminal-http.test.js` | Passed 1/1 after the Host test transport correction. Covers current permission after body admission, denied create without spawn, invalid dimensions/JSON/media type, 128 KiB body limit and hostile Host rejection. Together with the previous row, all nine distinct final PTY/HTTP cases have applicable passing evidence. |
| `node --test --test-name-pattern='terminal working directory' packages/control/dist/test/conversation-presets.test.js` | Passed 1/1. Owner participant accepted; member/agent/nonparticipant admin/removed participant denied; canonical path accepted and an outside symlink denied. |
| `pnpm web:test work-surfaces` | Passed 3/3 in one file: loopback URL admission and newest-running/newest-ended session selection. |
| `pnpm web:check` | Passed. Initial React iframe typing failure was corrected by emitting the standard credentialless attribute as an empty string through a JSX spread. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts --workers=1` | Passed 1/1 Chromium, one worker, on both the original and hardened transport (latest: 6.0 seconds). Starts an HTTP app through actual xterm input; verifies output, pane hide/reopen replay, remote URL rejection, sandbox/credentialless attributes, successful embedded app content, absence of cookie/auth/referrer, reload, explicit Stop closing the port and no terminal marker in public messages. |
| `pnpm --filter @minu/channels-web exec vite build` | Passed, 5.74 seconds. Separate terminal CSS/component, fit addon and xterm chunks emitted; xterm JS 289.67 kB (72.13 kB gzip). Vite reported chunks exceeding 500 kB elsewhere in the application; no bundle-size optimization is claimed. |
| `pnpm --filter @minu/channels-control list node-pty --depth=0` and `pnpm --filter @minu/channels-web list @xterm/xterm @xterm/addon-fit --depth=0` | Passed; actual installed versions match the three versions above. Dependency tree was inherited in this checkout; no copied node_modules and no fresh-install claim. Real native PTY use succeeded in backend and browser tests. |
| `git diff --check`; `node --check scripts/build-release-package.mjs`; `node --check packages/web/test-browser/fixture-server.mjs` | Passed. Content review covers the plan/evidence. |

Earlier author-check failures, all resolved: the new directory test initially used a nonexistent client helper (replaced with supported membership/roster APIs); macOS `/var` versus canonical `/private/var` required a realpath assertion; React lacked the iframe attribute in its types; Node fetch did not transmit an overridden Host. No broad passing suites were rerun to address these focused fixes.

## Limits and remaining gates

- This is author evidence only. Reviewer and Verifier have not been assigned and no work is independently approved or marked Done. Required CI/integration/release gates remain outstanding. No workspace-wide tests, full web unit/browser suites, release checks, packaging smoke, merge, tag, deploy, installed-service change, sibling Runtime edit, additional Workspace/agent, hosted/naming edit or Notes update occurred.
- One representative desktop Chromium flow was exercised. Narrow-screen layout, alternate browsers, unsupported credentialless fallback interaction and production-preview mode were not separately browser-tested. Production web bundling passed, but packaged application startup was not exercised.
- Native release implications: `node-pty` must remain external and be installed with its native binary/helpers. Its install scripts use a compatible prebuild or node-gyp fallback, so release targets need compatible OS/architecture/Node ABI and build prerequisites when no prebuild exists. The macOS spawn-helper execute bit is repaired best-effort at terminal create; a read-only or incompatible dependency layout can still fail. No clean install, cross-platform native matrix or release-package smoke was run. Windows terminal creation explicitly returns unavailable because this slice requires POSIX process-group semantics. Linux remains unverified.
- Cleanup is local process-group control, not an OS containment sandbox: descendant groups visible at Stop are targeted, with the PTY group as fallback if process enumeration fails. Intentionally daemonized/reparented processes or descendants created after the stop snapshot are not containment-guaranteed. Tests prove an ordinary separate background group ignoring TERM/HUP is killed, plus the foreground app browser flow. Session/attachment/replay/input validations are covered; host-cap saturation, slow-consumer cutoff, concurrency exhaustion and lifetime-input saturation were inspected but not stress-tested.
- Resource authorization on an open SSE stream refreshes every 15 seconds; browser-session expiry is additionally checked on each live output release. This is not an atomic transaction with external membership changes.
- Preview goes directly to the local app; loopback admission is initial-navigation validation, not a browser network firewall. The app may fetch or redirect subject to its sandbox/credentialless browser context. Apps requiring same-origin storage or refusing frames can need external open. Remote hosts and a shared agent-controlled browser remain later work.

## Exact implementation hashes

| File | SHA-256 |
| --- | --- |
| `packages/control/package.json` | `8e1c44de77795a38394dab33b82a0d4399623a72ac9a42e61ef6aa1f472ce861` |
| `packages/control/src/client.ts` | `f5a61baefbe397aabd7beafe04d279a82f163dc9570875ed1193bd72286d014a` |
| `packages/control/src/configuration.ts` | `ff5ea54aa6a4bd0756f23f2ca245865d006870d9eef377823946c18513b4fbf8` |
| `packages/control/src/contracts.ts` | `0abb79e35880970f0cd696d6a29688886ea6c954482787d33497e4e6432ba52d` |
| `packages/control/src/daemon.ts` | `368049f5b1c3ca5180f1dc9ff1a3d02f45b54e48e1a9927f91ef725dd8df425e` |
| `packages/control/src/server.ts` | `cbda69e4203b642cd068417709f5058eceb0e1143814df5538af84b40fc6e0d1` |
| `packages/control/src/terminal-http.ts` | `dd4097fe490a3f909bd3cee73916ec3e0c0ab12e11c52621d756c2421b771d6a` |
| `packages/control/src/terminal-sessions.ts` | `e9fda0f74c81bdf53bdd9f46da0b32bac771232edba3dadce2ff9fbcd26b37a7` |
| `packages/control/test/conversation-presets.test.ts` | `cb925bd3225a6073368f877cd51abddd6fe6847de7e9efaf6a71b77a99209d80` |
| `packages/control/test/terminal-http.test.ts` | `cedac63f6727c3b7bb6c482badeacae7b4d1a1be2c1d2dbf637dcabbfb80fdce` |
| `packages/control/test/terminal-sessions.test.ts` | `218a06eef0cd25381d0346b466ba2099669fa25e1af61042a4961d775926abb7` |
| `packages/web/package.json` | `fb59b1d473b0412a222edcdc1c9f2202b527e6ed1f7578b64189e952778720e0` |
| `packages/web/src/components/conversation-page.tsx` | `f9fb19a4e3c10a7cb04d92c5405c1e723c6101733318113cb55279d7b3d941d2` |
| `packages/web/src/components/conversation-terminal.tsx` | `07cf39739d0d7c1fa0ad4a94644ff371da872ca53150e30b9b8bfed7481a9ffe` |
| `packages/web/src/components/conversation-work-pane.tsx` | `4a03333ae77694669713912f2ce220e8572f95e7471b0aba63b1ede2cdd074b7` |
| `packages/web/src/lib/work-surfaces.ts` | `57fdc0633671d193f629cb9e08f98194cd5c6b895771a8a5e07c8dab9af20322` |
| `packages/web/src/styles.css` | `786daf05cc5b27bcc058dc7c3fbfcce5bcb31a95c5e19aad66744f1c8fd8ec7d` |
| `packages/web/test-browser/fixture-server.mjs` | `e25e9018b83df90b72c91639eeef765c8a4a5e7a61127b56c72546be7f614a71` |
| `packages/web/test-browser/work-surfaces.spec.ts` | `a39cf01d48dc1657385bf07f69fd4d57e84b725ed03e35f414b4bcdb98e39067` |
| `packages/web/test/work-surfaces.test.ts` | `0ac3437623aaa6752c4a270b9525c124a05e793cd8f27ecf69f6f66a0672a80a` |
| `pnpm-lock.yaml` | `9fb124b21f1c5e3a2f0bbd81a129764ca62a041e2e37f228248364953b788336` |
| `scripts/build-release-package.mjs` | `951db948beed1f461c0be49a4f5076d21c001935b03c6f52aac44dbe6438f626` |

## Conversation handoff

The Builder-authored handoff was posted to the canonical Conversation through the authenticated local management API. The gateway stores the authenticated owner as message principal; the body explicitly identifies Builder as implementation author and separates that owner-authenticated submission from independent review evidence. API readback verified the message, source fingerprint and attribution.

Authenticated API receipt: HTTP 201, message `message_01a233684a1a74bfb3bb8b4ed4da7d94`, sequence 2, Conversation `conversation_65a4f36da69a48cfbd0f1ed8764d4345`. Stored sender: owner `d1c39842-5f5d-444a-8fd6-4a2052a7915c`; body explicitly attributes implementation/checks to Builder and requests Foreman coordination. Two earlier submissions were rejected HTTP 403 by same-origin enforcement (no message created); successful node:http submission used the web gateway port for both Host and Origin, rather than the helper session's control Origin.
