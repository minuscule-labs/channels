# Managed Browser + shared/persistent Terminal — independent verification

Current status after assignment 119: **MV-1 CLOSED; combined scoped evidence PASS with a disclosed test-only revision delta.** The managed UI rerun passed on `51c9b65ec0a928fa6e59b93a4a8e6c6025efb4ebe447acc490a1bbb47f265bda`; earlier passing checks remain attributed to `12c56ba8…`, with all application/dependency/config/unit/bundle source bytes proven unchanged. See appended closure. This is not a fresh full-final-target suite, CI pass or human/release approval. The original failed run and its evidence follow unchanged.

## Original assignment 114 execution record

**NOT a combined PASS: one assigned managed UI regression failed.** Backend, real adapter integrations, selected scope/CI guards, affected web logic/types, retained preview UI flows and fresh Vite build passed. Managed UI failed on a snapshot 409 before exercising the actor handoff/terminal portion. No retry, assertion change or source edit was made. Root should resolve the concrete readiness failure before combined acceptance.

Verifier: `identity_056a0e9d11e24423aac27653ff9f7ed9`; canonical Conversation assignment 114. This is independent Verifier execution evidence, separate from Builder target 877d2011, root correction/private smoke evidence, Reviewer static closure, human approval and CI/release acceptance.

## Exact target and scope

- Checkout/cwd for every shell command: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`.
- Branch `codex/crew-browser-terminal`; HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus preserved uncommitted tracked/untracked source, including new lifecycle test.
- Pre-check at 2026-12-02T01:45:37Z: `python3 /tmp/crew-feature-fingerprint.py` returned **`12c56ba8a0a8366fec86063d87496d5f3b8d1b214cb46592bb8f4c1de8caef06`**.
- Same full non-doc fingerprint after control compile, backend, logic/scope/types/CI, browser run, Vite build, diagnostic reads and final handoff. Docs and ignored outputs excluded; untracked source included. No source-stability exception.
- Host: macOS arm64, Node v22.23.0, pnpm 8.15.5, existing `/opt/homebrew/bin/tmux`, pinned repository Chromium. No browser/tmux dependency installation or global provisioning performed.
- Read AGENTS.md, final managed plan section, managed-api.md, Builder managed-implementation.md and root managed-root-corrections.md. Read relevant assertions/lifecycle/fixture cleanup code. No private note, private smoke artifact or personal profile was accessed.
- Verifier wrote only this document and ignored execution artifacts. No source/test/config/manifest/lockfile/other evidence changes.

## Changed risk and smallest useful checks

New privileged execution grants, current credential/lease fences, WebSocket backpressure/epoch handling, persistent tmux ownership and sandboxed managed profiles require their explicitly selected backend files plus real provisioned integrations. M1 requires cursor-transition logic coverage; M2 requires injected deferred-close concurrency coverage and retained real-profile behavior. UI/input/key editing requires the affected three logic files/types and one managed UI flow; retained local/remote preview flows protect old behavior. CI provisioning changes require focused source guards, not a real release/CI workflow. Fresh production Vite build is warranted because the current lifecycle/cursor/styling target differs from Builder's build target.

No workspace-wide/full web/full browser/release/native/platform matrix was run. The checks below are the assigned focused combined pass, not a full-suite claim.

## Commands and actual results

All executed once, no retries. No failing assertion or test setup was edited.

| Exact command from checkout root | Result |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | PASS affected control/references compilation. |
| `node --test packages/control/dist/test/work-surface-control.test.js packages/control/dist/test/agent-work-surfaces.test.js packages/control/dist/test/terminal-websocket.test.js packages/control/dist/test/terminal-persistence.test.js packages/control/dist/test/browser-native.test.js packages/control/dist/test/browser-lifecycle.test.js packages/control/dist/test/terminal-sessions.test.js packages/control/dist/test/terminal-http.test.js packages/control/dist/test/terminal-native-compatibility.test.js packages/control/dist/test/browser-sessions.integration.js packages/control/dist/test/terminal-persistence.integration.js` | **21/21 PASS**, 0 failed/skipped/cancelled; 19.55 seconds. Includes real sandboxed Chromium and real tmux, not availability skips. |
| `node --test --test-name-pattern='work surface authority' packages/control/dist/test/conversation-presets.test.js` | **1 selected PASS**, 0 skipped; 2.49 seconds. Only the new resource/directory case selected as assigned. |
| `node --test --test-name-pattern='managed adapters\|all CI jobs\|browser image matches' scripts/release-ci.test.mjs` | **3 selected PASS**, 0 skipped; 38.9 ms. Source-level provisioning/job/shard guards, not actual CI execution. |
| `pnpm web:test agent-credentials browser-input work-surfaces` | **41/41 PASS** in three files; 171 ms. Includes two new M1 cursor cases. |
| `pnpm web:check` | PASS current web types. |
| `pnpm --filter @minu/channels-web test:browser managed-work-surfaces.spec.ts work-surfaces.spec.ts remote-previews.spec.ts --workers=1 --retries=0` | **FAIL overall: 2 passed / 1 failed**, one worker, zero retries; 9.4 seconds. Managed flow failed at 2.1 seconds; original local flow passed 3.1 seconds, remote preview passed 1.5 seconds. See MV-1. |
| `pnpm --filter @minu/channels-web exec vite build` | **PASS**, 6.63 seconds. Current lazy browser/socket/terminal frontend integrates. Existing >500 kB application/Mermaid chunk warnings remain; xterm chunk 289.67 kB / 72.13 kB gzip. No packaging/release acceptance. |
| `git diff --check` | PASS tracked whitespace check. |
| `python3 /tmp/crew-feature-fingerprint.py` | Stable exact target throughout and final handoff. |

Browser command used this explicit isolated environment (verified names in config/spec):

```bash
export MINU_TEST_CHANNELS_PORT=58710 MINU_TEST_CONTROL_PORT=58711 \
  MINU_TEST_WEB_PORT=58712 MINU_TEST_FIXTURE_PORT=58713 \
  MINU_TEST_GATEWAY_PORT=58714 MINU_TEST_PREVIEW_PORT=58715 \
  MINU_TEST_REMOTE_PREVIEW_PORT=58716 MINU_TEST_MANAGED_SITE_PORT=58717 \
  MINU_TEST_MANAGED_SURFACES=1
```

Ignored raw outputs: `packages/control/dist/verifier-evidence/managed/{control-compile,backend,resource-authority,ci-guards,web-logic,web-typecheck,chromium,vite-build}.log`.

## MV-1 — managed UI snapshot readiness failure (unresolved verification blocker)

- Failure site: `packages/web/test-browser/managed-work-surfaces.spec.ts:37`, invoked by the first post-navigation snapshot polling assertion at line 48.
- Trigger observed: create Browser, navigate to the controlled local fixture, list the same host page ID, then request agent snapshot before the expected fixture heading is observed. API returned **409**; helper requires 200 and aborts the flow.
- Saved trace network response body: **`{"error":"Page snapshot unavailable"}`**. This is not an auth 401/403 or missing-browser launch failure. The error is emitted at `packages/control/src/browser-sessions.ts:144` for Runtime.evaluate exception/missing value. The code/API explicitly permits transient snapshot errors during page changes; precise internal exception was sanitized and is not available from this response.
- Classification: confirmed current regression failure; a navigation/readiness race is consistent with the timing and documented snapshot contract, but no retry was performed to establish that the response was transient. It is not evidence of a permanent browser/profile defect, nor a reason to claim the full flow passed.
- Impact on independent coverage: this run **did not reach** human/agent input transfer, takeover, local paste/composition, terminal exchange/reconnect/Stop or final managed page Close. Backend proofs and other actors' prior passing flows remain separately attributed; they do not turn this independent failed flow into a pass.
- Smallest next action for source owner: inspect this documented retryable snapshot path and the test helper. If intentional, make read-only readiness polling tolerate only the explicit retryable snapshot response while still requiring eventual 200 plus expected current fixture content/epoch, then rerun only the failing managed flow. Do not blanket-ignore API failures or retry side-effect actions. No source/test edits by Verifier.
- Evidence: `packages/web/test-results/managed-work-surfaces-huma-ca821-takeover-fences-stale-input-chromium/{trace.zip,error-context.md}` plus Chromium log above. Trace was inspected offline via zip/JSON only, not interactive browser automation. It contains ephemeral fixture credentials; **keep it ignored/local, do not publish raw trace/network/header dumps**. Only sanitized error/status/path were extracted. No screenshot from an incomplete managed flow is promoted as passing visual evidence.

Two preliminary read-only discovery commands referenced absent filename variants / a plan offset beyond EOF; corrected by reading the actual explicit paths. They did not run tests, mutate files or affect result attribution. No test failures are hidden behind these corrected reads.

## Passing evidence and limits of each layer

### Backend/security/control and adapters

The 21-case run passed real key capability separation/default-off behavior, no cookie/service fallback, cross-resource denial, current rotation/revocation and late snapshot withholding. Lease/queue takeover and expiry tests use injected deterministic control points, not timing-only claims. WebSocket cases exercise actual authenticated transport, epoch/ACK input/output, hostile-origin/pre-upgrade denial, current-resource revocation, stale takeover rejection and 128 KiB ACK credit with controller-only producer pause; closing a stalled same-human observer does not resume the controller.

Original PTY, output bounds/gap, detach/missing-output replay, ended-input rejection, scope dimensions, Stop/shutdown/background-group cleanup and script-disabled missing-native CLI/control compatibility cases also pass. Missing tmux and unavailable Chromium are explicit tests, not skips or substitutes for positive proofs.

Real `browser-sessions.integration.js` passed with production `chromiumSandbox:true`: ordinary native Basic/cookie/storage are genuinely primed and observed, managed profile sees none of them, same page receives actual actions, stale geometry/unsupported input gates hold, profile state persists across manager recreation and Conversation profiles differ. Close/recreate beyond the context cap passes. This is local real Chromium evidence, unlike M2's injected lifecycle unit.

Real `terminal-persistence.integration.js` passed: command heartbeats continue with manager closed, source folder renamed, same ID reattached with a new epoch; native-unavailable attachment is honestly listed, explicit Stop halts jobs, another managed terminal and unrelated sessions/another dedicated fixture server survive. Test uses dedicated owned sockets and descriptors with asserted permissions, not the ambient tmux server. It recreates the host manager, not the installed service or OS.

Selected `work surface authority` case passes Browser/owned-resource access without a source folder while new terminal creation still needs canonical cwd. It uses the actual configuration/HTTP boundary, not only an injected resolver.

### M1/M2 corrections and web logic

- M1: both production cursor-helper cases pass. A new output epoch atomically resets the rendered cursor to zero even when no output arrives before reconnect; same-epoch reattachment retains the committed sequence. This is meaningful helper regression coverage, not a new real host-restart UI proof.
- M2: injected `BrowserSessions` lifecycle test defers context close, starts two creators, confirms neither launches/creates a page while the old context owns the profile, then verifies both succeed using one replacement with maximum one live owner. Actual failed-close/shutdown branches are separately Reviewer's static scope; not expanded to a new runtime matrix here.
- Other affected logic cases pass execution-grant defaults/edit/rebase, browser coordinate/clipboard/composition/coalescing, URL/preview policy/tab restore/list ordering and bounds. No mock/helper result is described as platform acceptance.

### Retained browser flows

Original local PTY/opaque iframe flow passed, retaining cookie positive control, storage SecurityError, blocked popup, multiple tabs and draft/document continuity, keyboard close/focus, hide/detach/reopen without extra PTYs and explicit Stop/port closure. Remote iframe flow passed its storage/cookie positive controls, Crew redirect/descendant anti-framing canaries, unsupported-capability gate and **expected cached target-site Basic** limitation. These iframe previews remain distinct from the new managed profile's actual Basic-cache isolation proof.

## Attribution, reuse and remaining gates

- All counts/results in the command table are fresh independent runs on final root target `12c56ba8…`; no prior author/root pass was used to replace an assigned check.
- Builder's `877d2011…` author results/screenshot and root's current correction/private-note smoke remain separately attributed. They are not a passing result for this failed independent managed UI run. No private note file/material was read or depended on for test results.
- Prior unrelated updater/header/body/full initial-slice evidence retains its original-target attribution; it was not routinely rerun. The production Vite build here is fresh current-target evidence, not reused Builder109 build.
- No exact host PTY cols/rows versus fitted xterm equality was asserted by this UI run (it failed before terminal creation); even the authored flow lacks that exact assertion. Control resize must not be claimed fully browser-verified from this pass.
- Actual required CI provisioning/execution, Linux/native sandbox/ABI delivery, clean install/exact artifact/installed-service update, alternate browser/IME/site matrices, OS reboot persistence, deliberate daemon containment and all merge/release gates remain pending. Focused source guards do not prove CI passed.
- No full workspace/web/browser suite, release check/build/package/smoke/tag/deploy, installed-service/Runtime/Notes/other-project change, global provisioning, new agent/Workspace/thread or interactive browser management occurred.

## Cleanup and ownership release

All assigned check processes completed; no retry or diagnostic fixture was started. Browser fixture teardown closes managed contexts/ordinary PTYs and removes its disposable profile/state directory; adapter integration teardown closes its contexts and removes dedicated tmux fixture servers/socket/descriptors, never the user's ambient server. The failed managed flow had created a browser but had not reached terminal creation; fixture host teardown owns that browser's close. Later retained flows completed their explicit Stops. `lsof -nP -iTCP:58710-58717 -sTCP:LISTEN` found no listener after run/build/diagnosis. No persistent fixture was left running or attached by Verifier.

Source/test ownership was never acquired. All build/check/browser/fixture/artifact ownership is explicitly **RELEASED**. Combined verification status remains **needs correction / managed UI not passed**; source owner should handle MV-1 and authorize the smallest failing-flow rerun. No Done, human, CI or release approval is claimed. Final unaddressed authenticated API publication: HTTP201, message `message_01a23471e70977efab8b1855940128f7`, **sequence117**, explicit empty recipients. Stored sender is the authorizing owner; body labels Verifier authorship and does not imply human approval. HTTP200 readback verified exact body, message ID, sequence, fingerprint, attribution and empty recipients. Final fingerprint after readback remained `12c56ba8a0a8366fec86063d87496d5f3b8d1b214cb46592bb8f4c1de8caef06`.

## MV-1 narrow independent closure — 2026-12-02, assignment 119

**PASS: MV-1 closed.** Only the assigned corrected managed UI spec was rerun. All its assertions completed; no source changes, retry-after-failure, assertion relaxation or broad repeat by Verifier.

### Exact revision and one-file comparison

- Same assigned checkout/branch/HEAD as above. Pre-check 01:52:05 UTC and post-check 01:52:44 UTC both returned **`51c9b65ec0a928fa6e59b93a4a8e6c6025efb4ebe447acc490a1bbb47f265bda`** using `/tmp/crew-feature-fingerprint.py`; final handoff/readback target remains this hash.
- Read root's MV-1 section in `managed-root-corrections.md` and the actual final spec before running it. Independently extracted the original spec from the preserved assignment-114 failure trace and compared it to the current spec. Original SHA-256 `f1139b40ab7bfc2a09cf36f6b6cfec99d94db36ccceaab4d09af825851afbd8f`; current `0fb1adba0a406847fc8ab76e8c377722c2e2556b7078cfe56af17abf4fe9bcdd`.
- Recomputed the complete sorted path/NUL/bytes/NUL fingerprint across all 58 current non-doc files, substituting **only** that original spec. It exactly recovered prior full hash `12c56ba8a0a8366fec86063d87496d5f3b8d1b214cb46592bb8f4c1de8caef06`. Thus this is exactly one changed test file, all other 57 source files unchanged. Application, dependency, configuration, unit tests and build inputs did not change.
- Actual delta adds `browserSnapshot()` with bounded read-only polling and replaces only browser snapshot reads with it. The helper tolerates status409 only for the three exact existing snapshot-readiness errors: `Page snapshot unavailable`, `Page changed during snapshot; retry`, `Browser changed while capturing; retry`. Unknown409, authorization failures and other statuses still assert200. Success requires a real200; expected current content, rendered epoch, human/agent input, stale-action409, terminal/reconnect/Stop and Browser Close assertions are retained. Side-effect actions still use the original non-retrying helper. This is not an automatic retry of a mutation.

### Risk, smallest check and exact independent command

Announced before execution: only snapshot readiness polling changed, so inspect it for masking first, then run exactly the previously failing managed UI flow once. Earlier backend/logic/types/retained UI/build/CI guards cannot be invalidated by this test-only change and were not repeated.

With the same explicit `MINU_TEST_*` ports58710–58717 and `MINU_TEST_MANAGED_SURFACES=1` environment listed above:

```bash
pnpm --filter @minu/channels-web test:browser managed-work-surfaces.spec.ts --workers=1 --retries=0 --output=/tmp/crew-managed-verifier-readiness-output
```

Result: **1/1 PASS**, one Chromium worker, **zero runner retries**, 6.0-second test / 8.3-second total, exit0. The read-only readiness poll is intentional corrected behavior; this was one authorized rerun after a test change, not an unchanged-suite retry-until-green. The run does not separately count how many transient snapshots occurred.

Ignored command log: `packages/control/dist/verifier-evidence/managed/readiness-closure.log`. New controlled-fixture output: `/tmp/crew-managed-verifier-readiness-output`; original ignored failure trace/error-context under `packages/web/test-results/managed-work-surfaces-huma-ca821-takeover-fences-stale-input-chromium/` is preserved, not overwritten or promoted to a pass. No private URL/content/profile accessed and no screenshot copied to public artifacts.

The passing flow now independently reaches and completes the parts missing in assignment114: human local paste/key/composition reflected in the agent snapshot for the same managed page ID; agent actions change both host content and the streamed human image; human takeover rejects stale browser action; human PTY input is read through the same terminal ID, agent input is displayed through xterm, forced socket reconnect does not duplicate committed output, takeover rejects stale terminal action, explicit Stop reaches stopped and explicit Browser Close reaches closed. As before, no exact fitted-xterm/host PTY geometry-equality assertion or full keyboard/site/IME matrix is claimed.

### Combined evidence, limits and release

This new managed flow at `51c9b65e…` closes the sole independent execution failure. Together with the original passing 21 backend cases (including real Chromium/tmux and M2), one scope case, three CI guards, 41 web logic cases (including M1), compile/types, retained two UI flows and Vite build at `12c56ba8…`, the **combined focused evidence applies**, with the exact test-only delta disclosed. It is not a full fresh final-target run or full suite. Reviewer M1/M2 closure, root's author rerun and private-note smoke remain separately attributed; none are substituted for this independent passing flow.

All processes/fixtures completed. Ports58710–58717 had no listeners afterward (`lsof` exit1 for no matches). The flow explicitly stopped its ordinary terminal and closed its managed page; fixture teardown closed remaining contexts/profiles and removed its disposable state. All check/browser/fixture/artifact ownership is **RELEASED**; no source writer is authorized. CI provisioning/execution, platform/native/exact-artifact/install/update and merge/release/human gates remain outstanding. Unaddressed authenticated API closure: HTTP201, message `message_01a23475cc09732ab599d99f3b580b49`, **sequence120**, explicit empty recipients. Stored sender is authorizing owner, body labels Verifier authorship and disclaims human approval. HTTP200 readback verified exact body, message ID, sequence, final fingerprint, attribution and empty recipients. Final source fingerprint remained `51c9b65ec0a928fa6e59b93a4a8e6c6025efb4ebe447acc490a1bbb47f265bda`; original failure trace still exists.
