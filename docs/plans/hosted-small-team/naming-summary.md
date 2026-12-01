# MC-01 / MC-03 — In Review checkpoint

Date: 2026-12-01 UTC. Foreman coordination summary, not additional independent execution.

## PR integration follow-up

The reviewed patch was copied byte-for-byte into `codex/minucrew-naming-review` without changing the original working tree. Commit `421e707` preserves that implementation and evidence. Current main was then merged; the sole conflict in the production-web test retains all compact-URL navigation/API assertions with the MinuCrew label.

Affected Control/dependency compilation, web typechecking and the production-web routing test passed. Two representative Chromium cases (durable unread/title and Conversation creation/rosters) passed with one worker on separate fixture ports. The original independently attributed checks below remain applicable to the unchanged naming implementation. Required CI remains the broad gate; no release or installed-service change is included.

## Exact reviewable state

- Checkout: `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/channels/minucrew-hosted`
- Branch: `codex/minucrew-hosted`
- HEAD: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`
- Tracked patch SHA-256 (`git diff --binary HEAD`): `fb5a8d8f78081df136832923c80083d89dbce788b06911395c1462c5e6b72031`
- 51 tracked changed files, 200 insertions / 195 deletions. No implementation commit was created. Untracked planning/evidence files and ignored check artifacts are excluded from this hash.
- Foreman read actual Reviewer/Verifier closure sections, confirmed both sections in both task Notes, and independently matched HEAD/patch hash after the final reports.
- MC-01 and MC-03 move to **In Review**, not Done/released. All other tasks remain Backlog. No source writer is assigned and all roles report checks stopped/ownership released.

## Changed files and behavior

- `packages/web/index.html`; `packages/web/src/components/{app-shell,conversation-composer,skill-picker}.tsx`; `packages/web/src/lib/{agent-diagnostics,harness-errors,steering}.ts`: MinuCrew title/welcome/loading/diagnostics and Conversation discussion/provenance labels.
- `packages/control/src/{agent-mcp,cli,configuration,coordinated-update,local-cli,local-paths,local-web-server,local,review-cli,review,server,service-lifecycle,service-open,service-restart,update-confirmation,updater}.ts`: human-facing product labels and matched diagnostic consumers, retaining technical identities.
- `packages/relay/src/authored-context.ts`; `packages/storage-drizzle/src/cli.ts`: authored Conversation guidance and human CLI banner.
- `README.md`, `packages/control/README.md`, and maintained docs: `authored-content.md`, `conversation-lifecycle.md`, `distribution.md`, `execution-configuration.md`, `local-mcp.md`, `local-release.md`, `native-thread-workflow.md`, `product-boundary.md`, `releasing.md`, `skills.md`, `thread-workflows-project-overview.md`, `web-client-mvp.md`.
- Corresponding affected control/relay/storage/web tests; `packages/web/test-browser/{collaboration,skills}.spec.ts`; `scripts/smoke-release-{package,pi}.mjs`. Builder corrected nine stale label expectations in the latter four files without weakening matchers/counts or changing technical identifiers.
- Compatibility review found no ID/storage/path/command/service/updater/API/MCP/Slack terminology regression within reviewed scope. Existing commands and identifiers are preserved; no CLI alias or `conv_` implementation. No dependency/lockfile change.

## Attributed evidence

1. **Reviewer independent static review PASS:** both P2 findings closed, assertion strength and identities preserved. Original application patch independently reproduced by excluding the four rework files. No tests/builds claimed by Reviewer. Evidence: [naming-review.md](naming-review.md).
2. **Verifier independent execution:** affected backend compile, 52 backend tests, 38 web logic tests, `web:check` passed on the original patch. Applicability to final target independently established because only the four assertion files changed; no unnecessary rerun. Final targeted verification PASS: previously failing unread/title Chromium case independently passed with one worker/no retries; smoke script `node --check` and whitespace passed. Evidence: [naming-verification.md](naming-verification.md), including exact commands and initial failure history.
3. **Builder correction-author execution:** four affected Chromium cases passed (composer/send/reconnect, unread/title, inactive-workspace title, skill-source/draft behavior), one worker/no retries; smoke syntax/whitespace passed. Three other cases remain author evidence; unread/title also independently reproduced by Verifier. Evidence: [naming-rework.md](naming-rework.md).
4. **Foreman:** evidence assessment, current hash/HEAD checks, Notes readback and status coordination only. No application checks or source edits by Foreman.

## Remaining gates and stop condition

Required combined CI/integration and actual packaging/package-Pi-smoke/release gates have not run. Focused evidence is not a full-suite, real-platform service upgrade or genuine native-model acceptance. Creation/settings/welcome/loading coverage is limited to existing static inspection and the disclosed focused checks; no complete UI matrix or additional creation/settings browser pass is claimed. These limits are retained for review, not silently treated as Done.

No commit, merge, tag, deployment or installed-service update. MC-02 command alias, MC-04 optional IDs and all hosted/account/integration implementation remain Backlog. Stop here and await owner direction for the next agreed scope.

## Separate tooling issue

Original native child handoff returned unavailable despite producing the first patch. The user reports force-stopping/fencing the exact child/owner and verifying process-group stop; named-role recovery then completed the bounded work. Native handoff reliability remains unresolved and separate from this naming checkpoint. No retry or bridge fix is authorized by this summary. Historical request/thread and recovery chronology remain in [naming-implementation.md](naming-implementation.md).
