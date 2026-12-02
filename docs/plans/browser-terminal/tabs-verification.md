# Browser-style work tabs — independent verification

**Targeted PASS.** All assigned UI checks passed on the exact frozen target. No execution failure observed. This is Verifier evidence, not Builder author evidence, static-review closure, human acceptance, CI/release approval or Done status.

Verifier: `identity_056a0e9d11e24423aac27653ff9f7ed9`; canonical Conversation assignment 22. Checks ran 2026-12-01 22:31–22:32 UTC. Evidence recorded immediately afterward.

## Exact target and stability

- Checkout/cwd: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; explicit cwd on every shell command. Browser package context selected with pnpm's package filter.
- Branch: `codex/crew-browser-terminal`.
- HEAD: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus the uncommitted implementation including untracked files.
- Pre-check `python3 /tmp/crew-feature-fingerprint.py`: `c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`.
- Same full 24-file non-doc fingerprint after logic/typecheck, after Chromium, after screenshot/inspection, and at final handoff. Docs and generated artifacts are excluded by the established helper algorithm; untracked source/tests are included.
- A read-only SHA-256 comparison of the inventories in `rework.md` and `tabs.md` confirmed exactly six changed frontend files; all 24 current files matched `tabs.md`'s individual hashes. The six are `conversation-work-pane.tsx`, `conversation-terminal.tsx`, `work-surfaces.ts`, `styles.css`, `work-surfaces.spec.ts`, and `work-surfaces.test.ts` under their documented web paths.
- No source, tests, repository configuration, dependencies or other evidence files were changed. Only this verifier-owned file, its new screenshot and ignored test/log artifacts were written. The supplied temporary config was read, not modified.

## Risk and smallest meaningful check

Changed behavior is frontend tab state/persistence, keyboard/close focus, inactive panel fitting/focus and terminal/preview wiring. The smallest useful pass is the affected web logic file plus web typecheck, then one real Chromium repository flow for actual state/document/focus/isolation/lifecycle behavior. Used dark mode for that same single flow, not a second theme run. No new backend/dependency risk was found; unchanged backend and current author Vite evidence were reused rather than routinely rerun.

## Independent commands and actual results

All checks passed on the first independent run, with no retries, fixes or additional browser run.

| Command from checkout root | Actual result |
| --- | --- |
| `pnpm web:test work-surfaces` | Passed 10/10 in one file, 0 skipped; 119 ms total runner duration. Seven tab-model cases plus three existing URL/session cases. |
| `pnpm web:check` | Passed current web TypeScript check. |
| `pnpm --filter @minu/channels-web exec playwright test work-surfaces.spec.ts --config=/tmp/crew-tabs-dark.config.ts --workers=1 --retries=0` | Passed 1/1 Chromium, one worker, no retries; 5.3-second test / 7.7-second total. |
| `python3 /tmp/crew-feature-fingerprint.py` before/after checks and handoff | Matched assigned fingerprint throughout. |

Raw ignored logs: `packages/control/dist/verifier-evidence/tabs/{web-logic,web-typecheck,chromium-dark}.log`. The control `dist` directory was used only for logs; no control compile/test ran in this assignment.

Inspected `/tmp/crew-tabs-dark.config.ts` before execution: it imports the repository Playwright config, explicitly sets the existing testDir and both fixture/Vite webServer cwd values to the assigned web package, preserves the single Chromium project and existing fixture settings, sets `use.colorScheme="dark"`, and uses ignored outputDir `packages/web/test-results/tabs-verify`. SHA-256: `970b09b9261719e040bbc08b37722b27265df931934e5eb5a7a3ca5d9d786bb0`. Setup was valid; no temporary-config correction or standard-flow fallback was needed.

## What actually passed

### Model and state

The logic file independently passed URL admission/session preference plus tab selection and restore with separate draft/committed URLs, terminal association/deduplication, close-neighbor selection, explicit reopen without resurrecting closed terminals, stale-session reconciliation without adopting foreign sessions or dropping previews, unsafe/corrupt saved data handling, keyboard wrap/Home/End and the 12-tab bound.

### Real repository UI flow

Read the actual spec and relevant six-file UI implementation. The single Chromium flow exercised:

- Create a real terminal, send input through xterm and observe its output; hide/reopen the pane and recover replay while counting exactly one terminal-create request.
- Open two preview tabs alongside the terminal. Separate committed pages and a first-page address draft survive switching. The first preview's prior DOM popup-result remains present after switching, demonstrating document continuity rather than just restored URL metadata.
- Home and ArrowRight selection/focus, Delete closing the second preview and focusing its neighbor; inactive panels remain excluded from normal visible role queries. Model tests cover the additional keyboard directions.
- Close Terminal 1 while its app still serves; hide/reopen and confirm its deliberately closed tab stays closed. Explicit Reopen selects the original live session without another create request. Create Terminal 2, Stop it independently, then Stop Terminal 1 and observe the app port close. Exactly two terminal-create requests occur overall. This checks multiple PTY associations/lifecycle, not a full simultaneous typing matrix.
- The retained equivalent non-credentialless iframe positive control receives the controlled cookie; the product iframe receives no Cookie/Authorization/Referer, has the exact credentialless/opaque sandbox without popup permission, and renders the app.
- Normal-page localStorage read/write succeeds; product preview access throws SecurityError. This verifies representative combined sandbox/credentialless policy storage denial, **not independent credentialless-storage causality**. Authorization absence has no ambient bearer positive control; no token-stripping claim.
- A real trusted popup-button click returns blocked/null, adds no browser page, and records zero app popup requests. Reload still renders. A unique terminal output marker remains absent from the public messages response.
- Existing representative 600×800 access check passes: pane visible, close control in viewport, pane width no greater than viewport. No repeated viewport/action matrix.

The code's asynchronous list/mutation epoch handling, hidden-terminal fit guard and stable panel IDs were read, but there was no separate delayed-response race injection, resize-spy test, full keyboard/ARIA audit or storage-disabled browser run. Static UI review is separately assigned; this execution PASS does not replace it.

## Independent dark screenshot and visual inspection

![Independent dark work-tabs flow](artifacts/tabs-verified-dark.png)

- Actual source: passing independent run's `packages/web/test-results/tabs-verify/work-surfaces-real-termina-36821-detach-and-explicitly-stops-chromium/work-tabs.png`.
- Copied with `cp` to `docs/plans/browser-terminal/artifacts/tabs-verified-dark.png`; SHA-256 `a56b9801843ae951f007ea3829a01791c4ff31fd9d4aa3f6b015cebb14fb4786`.
- Inspected the actual generated PNG with the image-read tool before copying. It is genuinely dark app chrome at 1280×720: Conversation remains visible on the left of the right-hand work surface; terminal tab plus two preview tabs share one compact strip with visible icons, close controls, plus and selected rounded state. The address row sits beneath the strip with rounded input/reload/external-open controls. No visible control collision or clipping of the action buttons in this representative view; long titles are intentionally ellipsized. The test app document is white, independent of the dark host chrome; that is not a failed dark-theme setting.
- Viewed `/tmp/crew-tabs-reference.png` and `/tmp/crew-tabs-full-reference.png` locally for visual comparison only. The implemented compact dark tab/address arrangement matches the requested side-pane interpretation; this is not pixel-perfect or human design approval. No reference image was copied into repository artifacts. Builder's `tabs-work-surface.png` is preserved unchanged and remains author evidence, distinct from this independent image.

## Reused evidence and actual limits

- Reused independent backend/native/transport/updater and directory-authority evidence from `verification.md`, matching unchanged bytes in the closed `8f7f425c…` target. Contracts, dependencies, fixture-server and Conversation integration are unchanged; no backend compile/test or release workflow was justified or run.
- Reused Builder-attributed **current** production Vite result in `tabs.md` (5.89 seconds) because all current 24 file hashes and full fingerprint matched exactly. It remains author build evidence; no new independent Vite run was performed for this frontend slice. The earlier independent Vite result belongs to the prior target, not this UI build.
- SessionStorage keeps metadata/URLs; switching keeps documents alive, but hiding/unmounting the whole pane reconstructs iframes/attachments. Full DOM state across pane unmount/reload is not claimed. Unsupported credentialless browsers and disabled storage were not interaction-tested.
- One desktop Chromium dark flow plus the existing narrow access check only. No alternate browser, light/dark matrix, 12-tab visual stress, broad layout/overflow matrix, production-preview mode, exhaustive iframe navigation/storage/security audit or model/platform acceptance claimed.
- Linux native delivery, clean native installation, real exact-artifact installed update/service startup and required CI/merge/release gates remain outstanding. This UI PASS does not change those limits.
- No interactive browser/Channels management automation, API management mutation, new agents/Workspaces/children, other checkout/Notes/Runtime changes, installed-service modification, merge/tag/deploy, full suites or routine packaging smoke.

## Ownership handoff

All assigned checks are complete and stopped. Build/test/browser artifact ownership is explicitly **released**. No source writer is authorized by this report. Targeted UI runtime verification is PASS; Foreman should reconcile the separately assigned static UI review before any acceptance/checkpoint decision. No Done, human, CI or release approval is claimed.
