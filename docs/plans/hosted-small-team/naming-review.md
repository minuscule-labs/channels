# MC-01 / MC-03 independent code review

Date: 2026-12-01. Reviewer: `@reviewer`, identity `identity_11902c7a924e4bff84727ee3ce391d75`.
Assignment: Conversation `conversation_01a2321f54717088a454b08f1f339636`, human message 3.
This is reviewer evidence, not implementation-author evidence or test acceptance. The existing patch's author is not independently established by this review.

## Target and stability

- Checkout: `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/channels/minucrew-hosted`, branch `codex/minucrew-hosted`.
- HEAD before and after inspection: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`.
- SHA-256 of `git diff --binary` before and after inspection: `e5f9ede7efc5c9129fc39aca6bf5e96c8ce3e1c33c2d3acc590d1708c05b7941`.
- Reviewed target: 47 tracked files, 191 insertions / 186 deletions. Hash covers the tracked patch, not the untracked specification/planning/evidence files. The tracked target remained stable during inspection.
- No application source, tests, dependencies, lockfile or git history changed by reviewer. Only this review document was added locally. No native child threads, builds, tests, packaging, service operations, merges, tags or deployment were run.

## Findings

1. **P2 — Update release smoke expectations with the renamed output.** `packages/control/src/local-cli.ts:376` now prints `Press Ctrl-C to stop MinuCrew.`, but `scripts/smoke-release-package.mjs:61` still waits for the MinuChannels message. Its success/shutdown branch will never run, causing the 30-second startup timeout at lines 54–56. After that is corrected, line 65 still rejects the new title from `packages/web/index.html:7`. This blocks the existing package-smoke gate in `.github/workflows/ci.yml:165` and `release.yml:63`. `scripts/smoke-release-pi.mjs:101` also retains the old readiness text, forcing its full polling delay. Update these human-label assertions while preserving executable, artifact and path identities. This is a static source finding; packaging was not executed.

2. **P2 — Update browser assertions for the renamed UI strings.** `packages/web/src/components/app-shell.tsx:413` now sets MinuCrew titles, and `packages/web/src/components/conversation-composer.tsx:682` now uses `Message #Conversation`. Existing `packages/web/test-browser/collaboration.spec.ts:219,230` still require `Message #Channel`; lines 351, 362 and 451 still require MinuChannels titles. These exact assertions contradict the rendered strings and will fail when reached. Update the affected expectations and verify the relevant collaboration cases with one browser worker. This is a static source finding; no browser run is claimed.

## Coverage and compatibility observations

Read `AGENTS.md`, the specification, plan, tracking registry and `naming-implementation.md`; inspected the actual tracked source/documentation/test diff, affected browser assertions, release smoke consumers and CI wiring.

- Web static/dynamic titles, loading/welcome text, composer and skill-source labels use MinuCrew/Conversation. Existing navigation, creation and settings already use Conversation terminology; inspected their source and searched remaining web labels. Compatible `@channel` broadcasts and internal `"channel"` source discriminants remain.
- CLI names/options and documented commands remain `minu-channels`; MC-02's alias is outside this assignment. Data directory precedence and `.minu/channels`, lock filenames, service label prefix `com.minusculelabs.minuconversations`, browser storage keys, session cookie, local hostname and routes are preserved by this patch.
- Updater release repository, `minu-channels-<version>.tgz`, checksums, installation coordination names and verification executable remain unchanged. Service lock error producer and its string-matching consumer were renamed together.
- MCP tool names, schemas, routes/capabilities, `CHANNELS_*` variables and `chak_` format are preserved; only presentation titles/diagnostics changed. Control and web harness-error allowlists were renamed together. Authored storage/source values remain `channel`; new instruction labels do not migrate stored records.
- ID generation/validation, storage schemas/migrations and compatibility routes are untouched. `packages/core/src/ids.ts` still generates `conversation_` and accepts legacy `channel_`; no `conv_` implementation or stored-ID rewrite is present.
- No changed Slack/provider terminology found. Historical verification files and technical package/command/artifact references remain intact.
- Reviewed affected control, relay, storage and web test edits. Added assertions cover update prompt branding, lock diagnostics and authored-context wording; they do not establish browser title/interaction acceptance.

## Checks, limits and disposition

Reviewer checks: `git diff --check` passed; pre/post HEAD and tracked-patch hashes matched; source/diff and targeted text/consumer inspection completed. **No application tests, type checks or builds ran by reviewer**, avoiding overlap with the separately assigned verifier. No author test results are adopted as reviewer evidence.

Changes are requested for the two findings. This report does not mark MC-01/MC-03 Done or accept the implementation. Focused verification and required combined CI/release gates remain separate and pending this review's evidence. Before any source writer resumes, ownership must be explicitly reconciled under the recovery instruction. MC-02/MC-04 and later tickets remain outside scope/Backlog.

## 2026-12-01 — Targeted finding closure (human message 21)

Evidence author: Reviewer, identity `identity_11902c7a924e4bff84727ee3ce391d75`. **Targeted review PASS: both P2 findings closed; no actionable issues remain in the bounded rework.** This section supersedes the earlier changes-requested disposition for these findings only. It is independent static review, not author execution or verifier test acceptance.

### Exact reviewed target and preservation

- HEAD before/after inspection: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, branch `codex/minucrew-hosted` in the assigned checkout.
- Full tracked-patch SHA-256 before/after inspection: `fb5a8d8f78081df136832923c80083d89dbce788b06911395c1462c5e6b72031` (`git diff --binary`). Stable target: 51 tracked files, 200 insertions / 195 deletions. Untracked evidence and ignored artifacts are excluded.
- Independently hashing the current tracked diff with the four rework paths excluded reproduced the original reviewed patch exactly: `e5f9ede7efc5c9129fc39aca6bf5e96c8ce3e1c33c2d3acc590d1708c05b7941`. The original application/source/test/documentation patch is preserved; prior compatibility observations remain applicable. No technical identifier, command, artifact, storage/source discriminant, ID, route, environment variable or Slack term was changed by the rework.

### Actual closure scope

Read `AGENTS.md`, the existing review/verification evidence and `naming-rework.md`; inspected the complete current four-file diff and corresponding production strings. The rework contains exactly nine literal substitutions, with existing matchers, counts, predicates and flow checks retained:

- **P2 release smoke: closed.** `scripts/smoke-release-package.mjs:61,65` and `scripts/smoke-release-pi.mjs:101` now expect `Press Ctrl-C to stop MinuCrew.` / `<title>MinuCrew</title>`, matching `packages/control/src/local-cli.ts:376` and `packages/web/index.html:7`. Existing `minu-channels` executable/path/artifact identities are unchanged.
- **P2 browser strings: closed.** `packages/web/test-browser/collaboration.spec.ts:219,230,351,362,451` now match the composer placeholder and cleared/unread titles produced at `conversation-composer.tsx:682` and `app-shell.tsx:413`. The `(1)` and `(2)` unread assertions remain intact.
- **Related skill-source assertion: closed.** `packages/web/test-browser/skills.spec.ts:146` now expects `Conversation · r1`, matching `skill-picker.tsx:22`; the single-result count and separate Workspace provenance assertion remain. Internal `"channel"` source values and fixture descriptions/search queries remain unchanged.

Reviewer checks: source/diff/consumer inspection, targeted search for the obsolete readiness/title/placeholder/source expectations in those four files (none remain), `git diff --check` (pass), and pre/post HEAD/patch-hash comparison (match). No builds, application tests, browser checks, syntax execution, packaging or service operations ran by Reviewer. Builder's four Chromium passes and smoke syntax checks remain attributed to Builder; earlier backend/web passes remain attributed to Verifier. No fresh verifier execution is claimed by this section.

Only this evidence document was changed by Reviewer. No source writer or native child was started; no reviewer-owned test/build/browser process exists or remains running. Reviewer review/check ownership is released at handoff. This closes the assigned findings without marking tickets Done or changing their status. Combined CI/integration, actual package/Pi smoke and normal release/platform/native-model/service acceptance remain pending. Foreman may combine this static closure with the separately attributed execution evidence for the authorized In Review checkpoint. MC-02/MC-04 and hosted work remain outside scope/Backlog.
