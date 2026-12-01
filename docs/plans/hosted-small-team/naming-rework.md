# MC-01 / MC-03 — bounded assertion rework

Date: 2026-12-01 UTC. Evidence author: Builder, identity `identity_04d1ad2ff1e7440780df67cc6a3edf13`. Assignment: human message 17 in Conversation `conversation_01a2321f54717088a454b08f1f339636`.

This is correction-author evidence, not independent review or verifier acceptance. The earlier 47-file implementation patch is preserved; Builder does not claim authorship of it. The user explicitly reconciled ownership and assigned Builder as sole application/test source writer. No native delegation was attempted.

## Exact state

- Checkout: `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/channels/minucrew-hosted`, branch `codex/minucrew-hosted`.
- HEAD remains `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`; no commit/index/history change.
- Entry SHA-256 of `git diff --binary HEAD`: `e5f9ede7efc5c9129fc39aca6bf5e96c8ce3e1c33c2d3acc590d1708c05b7941`, matching the reviewed/verified baseline.
- Corrected SHA-256 of `git diff --binary HEAD`: `fb5a8d8f78081df136832923c80083d89dbce788b06911395c1462c5e6b72031`. Matched after edits, before browser checks, after both browser runs and at final handoff. Tracked patch: 51 files, 200 insertions / 195 deletions.
- Builder-only four-file patch SHA-256 (`git diff --binary HEAD -- scripts/smoke-release-package.mjs scripts/smoke-release-pi.mjs packages/web/test-browser/collaboration.spec.ts packages/web/test-browser/skills.spec.ts`): `402984b8c349579af126f0466dea158a7c477c4a94bbc0463b3b6983bc62d3fe`.
- A SHA-256 manifest of all 649 tracked file contents at entry was compared after checks: only the four assigned files changed. All other tracked contents, including application source and lockfile, match entry. Hashes exclude untracked specification/planning/evidence and ignored artifacts. This document is the only Builder-authored repository evidence file.

## Corrections

Nine literal substitutions, four assigned files, no weakened assertions:

| File / line | Correction |
| --- | --- |
| `scripts/smoke-release-package.mjs:61,65` | Expect `Press Ctrl-C to stop MinuCrew.` and exact `<title>MinuCrew</title>` from existing renamed producers. |
| `scripts/smoke-release-pi.mjs:101` | Readiness polling expects `Press Ctrl-C to stop MinuCrew.`. |
| `packages/web/test-browser/collaboration.spec.ts:219,230,351,362,451` | Expect `Message #Conversation`, unread `(1)` / `(2)` MinuCrew titles and cleared `MinuCrew` title. Existing matchers/counts and flow assertions retained. |
| `packages/web/test-browser/skills.spec.ts:146` | Expect generated source label `Conversation · r1`, retaining exact count and Workspace provenance assertion. |

Static inspection confirmed readiness literals match `packages/control/src/local-cli.ts:376` and HTML title matches `packages/web/index.html:7`. Existing executable/artifact/path/env identities, API/MCP/storage/source discriminants, IDs, broadcast aliases and all runtime behavior remain as at entry. The skill fixture's authored description `Channel decision` remains fixture content; `pick(page, "Channel")` and `/Channel` queries deliberately match that description and do not require changing the stored source enum or fixture. No additional source files were needed.

## Focused checks and observed results

Changed behavior/risk: stale human-label test/smoke expectations contradict already-renamed UI/CLI output. Smallest useful checks are the three collaboration flows containing the changed assertions, the one skill-popup provenance flow, smoke syntax and literal/consumer inspection. Existing backend/web checks apply to unchanged application source; no workspace build or unaffected suite repeated. Commands ran sequentially from checkout root with one browser worker and no retries, using package runner directly. Dependencies/build/browser cache were already available; no install occurred.

| Exact command | Result |
| --- | --- |
| `git diff --check` | Pass, exit 0. |
| `node --check scripts/smoke-release-package.mjs` | Pass, exit 0; syntax only, no package smoke executed. |
| `node --check scripts/smoke-release-pi.mjs` | Pass, exit 0; syntax only, no Pi/package smoke executed. |
| `pnpm --filter @minu/channels-web test:browser collaboration.spec.ts --grep 'sends idempotently, refreshes rosters, and catches up after reconnect\|tracks durable unread mentions and plays only opt-in contextual sound\|tracks an inactive visited Workspace incrementally with cursor-bounded requests' --workers=1 --retries=0` | Exit 0, 3 Chromium tests passed (24.4s): composer/reload/send/reconnect; previously failing durable unread/cleared title and sound; inactive Workspace `(2)` title and cursor-bounded catch-up. The table escapes pipe characters for Markdown; the shell argument contains literal regex `|` alternatives, with no backslashes. |
| `MINU_TEST_SKILLS_FIXTURE=1 pnpm --filter @minu/channels-web test:browser skills.spec.ts --grep 'inline slash popup preserves drafts, supports keyboard selection and metadata-only chips without dropdowns or sending' --workers=1 --retries=0` | Exit 0, 1 Chromium test passed (4.2s): both skill source labels, keyboard selection, preserved draft, metadata-only chip and no unintended send. |

Static producer/consumer literal alignment assertions also passed. Browser output contained only environment color warnings; no failed case, retry or new implementation fix. Final process check found zero matching Playwright/fixture-server processes; Builder's check/artifact ownership is released at the public handoff.

## Evidence reused and limits

Independent Verifier evidence in `naming-verification.md` records backend compile, 52 backend tests, 38 web logic tests and `web:check` passing against entry patch `e5f9ede7…7941`. Those checks were not rerun by Builder: their application-source inputs remain unchanged, established by the tracked-file manifest comparison. They remain attributed to Verifier, not Builder. The former browser title failure is superseded only for the affected flow by the author-run pass above.

Independent Reviewer's two P2 findings in `naming-review.md` are corrected for targeted closure, not self-closed. MC-01/MC-03 remain In Progress; Foreman must obtain actual targeted independent finding closure / any necessary verification before moving to In Review. No Done/release acceptance claimed. Full CI/integration and normal packaging/release gates, creation/settings/welcome/loading coverage beyond prior evidence, genuine native-model/platform/service upgrade acceptance remain outside these focused checks. No packaging smoke/release suite, merge, tag, deployment or installed-service operation ran. MC-02/MC-04 and all hosted work remain Backlog.

Notes evidence is appended only through `/tmp/minucrew-notes-helper.py`; successful appends must be observed and read back separately. Notes layout is not a blocker. No credentials or raw browser traces are included in this handoff or Notes.
