# MC-01 / MC-03 — independent focused verification

Date: 2026-12-01 UTC. Evidence author: **Verifier**, identity `identity_056a0e9d11e24423aac27653ff9f7ed9`, responding to human assignment in shared Conversation message 4. This is independently executed verifier evidence, not implementation-author checks or the separate reviewer's findings.

## Outcome

**Needs rework; not a verification pass.** Backend compilation, 52 backend tests, 38 affected web logic tests and web type checking passed. One actual Chromium test failed because its title assertion still requires the previous product branding. Testing stopped after that failure; no implementation or test fixes were made.

## Exact target and stability

- Checkout: `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/channels/minucrew-hosted`
- Branch: `codex/minucrew-hosted`
- HEAD: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`
- Tracked working patch: 47 files, 191 insertions, 186 deletions.
- SHA-256 of `git diff --binary HEAD`: `e5f9ede7efc5c9129fc39aca6bf5e96c8ce3e1c33c2d3acc590d1708c05b7941`.
- This hash matched at entry, before compile/tests/browser execution, after browser failure and at the final source check (`2026-12-01T15:42:21Z`). It excludes untracked specification/planning/evidence documents and ignored build/test artifacts; it is not a commit of the implementation.
- Existing specification/planning files were preserved. No application source, tests, dependencies, lockfile, index or Git history were changed by Verifier. Only this handoff document is authored by Verifier. No native child was created. No installed service, merge, tag or deployment action occurred.
- Initial/final process checks found no concurrent matching test/build/fixture process; no live source writer was observed. These observations do not reconcile historical writer ownership. Explicit ownership reconciliation remains required before source edits resume.

## Scope and smallest useful checks

Read `AGENTS.md`, specification R1–R9, staged plan, tracking registry, kickoff handoff, risk-based verification skill, relevant diffs/tests and MC-01/MC-03 Notes through the project helper.

Changed behavior is human-facing MinuCrew branding, Conversation labels (composer/skill provenance/published guidance), curated harness-error text, and CLI/service/update diagnostics. Risks are stale UI assertions, mismatch between backend and frontend error allowlists, and accidental breakage of service locking, opening, restart, update artifact identity or old CLI state reuse. Therefore compile the affected backend dependency graph, execute explicit changed backend test files (filter the large control file to changed cases), run the three affected web logic files plus `web:check`, and exercise one real browser title/unread flow. Broader compatibility static review belongs to the separately assigned Reviewer.

Dependencies were already present; no install or lockfile change was needed. Node `v22.23.0`, pnpm `8.15.5`. Control build output was initially absent. Existing sibling Runtime artifacts were consumed by the CLI fixture tests without rebuilding or modifying that project. Browser cache was present.

## Commands and observed outcomes

All commands ran from the checkout root; test commands ran sequentially. Each listed pass had exit status 0.

| Exact command | Observed result |
| --- | --- |
| `git diff --check` | Pass before checks and at final source check. |
| `pnpm exec tsc -b packages/control` | Pass; builds control and referenced dependencies, not the workspace-wide build. |
| `node --test packages/control/dist/test/agent-mcp.test.js` | 7 passed; setup diagnostics, real local daemon/stdin/HTTP boundaries, key permissions/revocation and clean cancellation. |
| `node --test packages/control/dist/test/service-lifecycle.test.js` | 14 passed; includes lock collision, owner-private open exchange, restart and update shutdown. |
| `node --test packages/control/dist/test/updater.test.js` | 17 passed; confirmation branding, existing `minu-channels` artifact selection/checksum handling and coordination safeguards. |
| `node --test --test-name-pattern='review app seeds a disposable\|local production web server serves\|a harness that needs its own sign-in' packages/control/dist/test/control.test.js` | 3 selected tests passed; seeded review branding, production SPA/proxy/restart text and curated discovery errors. Other control cases not executed. |
| `node --test packages/relay/dist/test/authored-context.test.js` | 4 passed; Conversation guidance wording and immutable scoped context. |
| `node --test packages/storage-drizzle/dist/test/attachment-cli.test.js` | 2 passed; renamed startup banner parsing, attachment persistence across process restart and separate database ownership. |
| `pnpm web:test harness-errors agent-diagnostics steering` | 3 files, 38 tests passed. |
| `pnpm web:check` | Pass (`tsc --noEmit`). |
| `node --test packages/control/dist/test/codex-cli-black-box.test.js` | 5 passed, including 3 nested cases; fresh CLI/browser launch, same-data restart and fixture adapter routing. |

Browser commands deliberately use the package runner directly: the root `web:test:browser` script would invoke a workspace-wide build, which was unnecessary after the focused control compilation.

1. `pnpm --filter @minu/channels-web test:browser collaboration.spec.ts --grep '^tracks durable unread mentions and plays only opt-in contextual sound$' --workers=1 --retries=0`
   - Exit 1: **No tests found**. Anchoring did not match Playwright's full test title. No test executed. This selection error was corrected once, not retried as a failing product test.
2. `pnpm --filter @minu/channels-web test:browser collaboration.spec.ts --grep 'tracks durable unread mentions and plays only opt-in contextual sound' --workers=1 --retries=0`
   - One Chromium test executed, **failed** after 6.7 seconds. No retries.
   - `packages/web/test-browser/collaboration.spec.ts:351` expects `/\(1\) MinuChannels/`; actual browser title is **`(1) MinuCrew`**.
   - Prior assertions established authenticated navigation, live updates and the unread mention. The renamed title is observed, but the remainder of the flow did not execute. This is a stale test assertion exposed by the branding change, not evidence that the new title is wrong.
   - Local failure artifacts: `packages/web/test-results/collaboration-tracks-durab-7eac3-nly-opt-in-contextual-sound-chromium/{error-context.md,trace.zip}`. Do not publish raw fixture traces without checking for session material.

## Actionable failure and limits

Foreman follow-up (Conversation message 8): both P2 findings are accepted for correction. The separate Reviewer report, `naming-review.md`, identifies stale readiness/title expectations in `scripts/smoke-release-package.mjs:61,65` and old readiness wording in `scripts/smoke-release-pi.mjs:101`. This smoke finding is **reviewer static evidence**, not an executed verifier packaging failure. Packaging remains unrun. The browser title failure above is independently observed verifier evidence. Neither finding has been fixed by Verifier.

All verifier checks have stopped. A follow-up process inspection found no matching test/build/browser fixture process; HEAD and tracked-patch SHA-256 still match the target above. Build/test artifact ownership is released; this does not authorize a source writer or establish termination of the historical implementation child. Writer ownership must still be explicitly reconciled.

Reconcile source writer ownership, then have the authorized writer update affected human-label browser assertions. Besides the executed failure, static inspection found old title expectations in `collaboration.spec.ts:362,451`, old composer placeholders at `:219,230`, and old skill source wording in `skills.spec.ts:146`. These additional assertions were **not executed**; they are follow-up coverage gaps, not additional observed failures. Preserve real compatibility keys, source enum `channel`, broadcast aliases and external Slack terminology when fixing text assertions.

No rerun-until-green, source fix, full control/web/workspace/browser suite, packaging/release suite or installed-service update was performed. Creation/settings, welcome/loading/empty states and changed skill provenance were not dynamically exercised in this run; the representative title flow stopped at its first assertion regression. UI logic tests are not full component/browser coverage. Service platform commands, npm installation and model behavior are simulated in relevant fixtures; passes do not establish real launchd upgrade, native provider/model acceptance, cross-platform support or packaging correctness.

Required combined CI/integration and normal release/packaging gates remain pending. No MC-02 alias, MC-04 ID migration or hosted work was activated; no ticket is declared Done. MC-01/MC-03 Notes receive this verifier evidence through the project-scoped helper; successful append responses must be observed separately rather than assumed from this file.

## 2026-12-01 — final targeted verification closure (human message 22)

**Targeted verification PASS.** This section supersedes the initial needs-rework result only for the corrected target below; the earlier failure remains historical evidence. Verifier identity: `identity_056a0e9d11e24423aac27653ff9f7ed9`. Source Conversation: `conversation_01a2321f54717088a454b08f1f339636`. No application/test edits were made by Verifier.

### Exact target and applicability

- Checkout/branch unchanged. HEAD: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`.
- SHA-256 of `git diff --binary HEAD`: `fb5a8d8f78081df136832923c80083d89dbce788b06911395c1462c5e6b72031`, matching entry, immediately before/after browser execution and final check at `2026-12-01T20:12:39Z`. Hash excludes untracked evidence/planning and ignored artifacts.
- Independently inspected the current four-file diff: exactly nine literal label substitutions in `scripts/smoke-release-package.mjs`, `scripts/smoke-release-pi.mjs`, `packages/web/test-browser/collaboration.spec.ts`, and `packages/web/test-browser/skills.spec.ts`. Matchers/counts, execution flow and technical identifiers are retained.
- Four-file patch SHA-256 independently matches Builder's `402984b8c349579af126f0466dea158a7c477c4a94bbc0463b3b6983bc62d3fe`.
- Independently computed `git diff --binary HEAD -- . ':!scripts/smoke-release-package.mjs' ':!scripts/smoke-release-pi.mjs' ':!packages/web/test-browser/collaboration.spec.ts' ':!packages/web/test-browser/skills.spec.ts' | shasum -a 256`: `e5f9ede7efc5c9129fc39aca6bf5e96c8ce3e1c33c2d3acc590d1708c05b7941`, exactly the prior independently checked patch. Thus the application/dependency/lockfile portion remains unchanged and the earlier independent compile, 52 backend tests, 38 web logic tests and web typecheck evidence remains applicable. Those checks were reused, not rerun.

### Independent execution in this closure

Changed behavior/risk: assertion labels now match renamed CLI/UI producers. The smallest useful checks are the previously failing browser case plus syntax-only checks for the smoke scripts; no packaging or unaffected suite is needed.

Commands from checkout root, Node `v22.23.0`, pnpm `8.15.5`:

- `git diff --check` — exit 0.
- `node --check scripts/smoke-release-package.mjs` — exit 0; syntax only.
- `node --check scripts/smoke-release-pi.mjs` — exit 0; syntax only.
- `pnpm --filter @minu/channels-web test:browser collaboration.spec.ts --grep 'tracks durable unread mentions and plays only opt-in contextual sound' --workers=1 --retries=0` — exit 0, **one Chromium test passed**, 9.6s test / 12.0s runner time, one worker and no retries. The full case completed, including unread `(1) MinuCrew`, cleared `MinuCrew` title, notification preferences, duplicate/own-message handling and reload.
- Static smoke inspection confirmed both readiness consumers match `packages/control/src/local-cli.ts:376` and the exact HTML title matches `packages/web/index.html:7`. This does not execute either package smoke.

### Builder evidence inspected, not independently rerun

Read `naming-rework.md`, its exact commands/target/results, actual test bodies and corresponding producers. The other three author-run Chromium passes apply to this exact unchanged target:

1. `sends idempotently, refreshes rosters, and catches up after reconnect`: covers both composer placeholder assertions before/after reload plus sending/reconnect.
2. `tracks an inactive visited Workspace incrementally with cursor-bounded requests`: covers `(2) MinuCrew` title alongside bounded catch-up requests.
3. `inline slash popup preserves drafts, supports keyboard selection and metadata-only chips without dropdowns or sending`: skills fixture covers exact Conversation/Workspace source counts, draft preservation and no unintended send.

These three passes remain **Builder/author evidence**, not independent Verifier execution. Builder's fourth (unread/title) pass now has the independent reproduction above. Formal static finding closure belongs to Reviewer, not this execution report.

### Handoff and limits

All checks have stopped. Final process inspection found no matching test/build/browser-fixture process; Verifier releases check/artifact ownership. No source writer, native delegation, full suite, packaging smoke, installed-service action, merge, tag or deployment was initiated. Only this repository evidence document was updated by Verifier.

Combined CI/integration and normal packaging/release gates remain pending. Focused fixture evidence does not establish genuine native model/platform/service upgrade acceptance. Other welcome/loading/creation/settings coverage gaps remain as disclosed above; this is bounded finding closure, not full product/release acceptance. No ticket was marked Done or moved by Verifier, and later tickets remain outside scope. Both ticket Notes are read before appending this attributed section through the project helper; successful appends are confirmed separately.

