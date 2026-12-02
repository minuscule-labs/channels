# Crew browser and terminal

Owner authorization: 2026-12-01. Build in this isolated worktree on `codex/crew-browser-terminal`, based on main `bf27f52`. Manage implementation and results through the **Browser & Terminal — First Slice** Conversation in the existing **MinuCrew Engineering** Workspace. Do not create additional Workspaces for feature work. Use the authenticated local API for Channels management; interactive browser management of Channels is not authorized. Automated repository UI tests/screenshots, including the owner-requested read-only shared-note test, are the authorized verification mechanism. This is separate from the hosted/branding effort.

Current checkpoint: owner-authorized remote HTTPS preview expansion is implemented with targeted independent review/verification and actual shared-note/terminal smoke complete; see the final section. The prior browser-style work tabs and terminal/app-preview baseline have targeted independent review/checks complete at source fingerprint `d0eaf7d3c7cfe28c0cafd264107cc545cd3828a95f742e647b5ab0ce8e60a78a`. UI execution/visual evidence and the final T1 ordering closure are separately attributed in [summary](summary.md), [tabs-verification.md](tabs-verification.md) and [tabs-review.md](tabs-review.md). This remains an uncommitted worktree pending CI/platform/release gates; no release is claimed.

## First deliverable

A human can open a real interactive terminal and a local development-app preview beside a Conversation, run a development server, inspect the app, hide/reopen the pane without silently terminating its process, and explicitly stop the terminal. Terminal execution belongs to the local execution host and has independent lifecycle from agent harness sessions. This first slice is local-only. A fully shared agent-controlled browser and remote hosts follow later.

## Checklist

- [x] Create isolated worktree and feature branch from main; preserve other checkouts.
- [x] Create the feature Conversation in MinuCrew Engineering and retain this worktree as the explicitly assigned checkout. Canonical Conversation: `conversation_65a4f36da69a48cfbd0f1ed8764d4345`, Workspace `workspace_01a2321f546175bb9396eacb41c39ab5`. Creation returned HTTP 201 through the authenticated control API. The initially created separate Workspace was a setup error; its Builder is stopped and its Conversation archived. Preserve its partial diff rather than restarting implementation.
- [x] Audit current control authentication, workspace authorization, working-folder resolution, server shutdown and Conversation layout. Finalize exact file inventory below before source edits.
- [x] Define terminal session create/list/attach/input/resize/stop contracts scoped to current human, actual workspace/conversation and host; bound sessions/output/input and reject stale/cross-scope requests. Keep paths, terminal output and credentials out of public Conversation events.
- [x] Add a real local PTY process adapter and lifecycle management. Closing the pane detaches; explicit Stop terminates the process group; host shutdown cleans up. Reconnect has bounded output replay with an explicit gap/ended state. Do not label a line-oriented command runner as an interactive terminal.
- [x] Add authenticated control endpoints and a presentation-safe client. Reuse existing browser/Host/Origin policy, not a parallel unauthenticated execution server. Do not weaken existing policies.
- [x] Add an optional Conversation work pane with Terminal and Preview tabs, visible local-host/session state, explicit create/stop, terminal resizing and recoverable errors. Lazy-load substantial terminal dependencies.
- [x] Add a local app preview with URL validation, reload/open externally, safe embedding isolation and no transmission of Crew cookies/tokens. Do not build an unrestricted arbitrary-destination proxy. Clearly surface embedding failures/limitations.
- [x] Verify backend authorization/process ownership/lifecycle/reconnect boundaries with focused tests, web URL/session behavior with focused logic tests, relevant typechecks, then one real single-worker browser flow proving actual wiring. State each changed behavior and smallest useful check first per AGENTS.md. Builder established fresh author evidence in implementation.md; no prior worker pass was assumed. Do not use interactive browser automation; automated repository browser tests remain the verification mechanism.
- [x] Record actual changed files, commands, results and limitations in implementation.md; publish an attributed Channels handoff with the diff ready for review. Independent review and required CI remain separate evidence. Builder recorded fresh evidence and posted the attributed handoff via authenticated API, HTTP 201, message message_01a233684a1a74bfb3bb8b4ed4da7d94 (sequence 2); readback verified. Independent review and verification returned at sequences 7/8 against the original fingerprint; static review requested R1-R3 corrections and Verifier identified V-01. Current corrections and author evidence are in rework.md; targeted independent closure remains pending.

## Confirmed file inventory

- New `packages/control/src/terminal-sessions.ts` and `packages/control/test/terminal-sessions.test.ts`: real local PTY ownership, process-group stop/shutdown, bounds, replay/gap and lifecycle checks.
- New `packages/control/src/terminal-http.ts` and `packages/control/test/terminal-http.test.ts`: browser-authenticated SSE plus input/resize/stop transport, Host/Origin reuse and cross-resource denial checks.
- Existing `packages/control/src/{contracts,client,configuration,server,daemon}.ts`: typed private API, owner/admin plus active-participant authorization, canonical working-directory resolution, server routing and host cleanup.
- Existing `packages/control/test/conversation-presets.test.ts`: focused actual authorization and canonical working-directory checks.
- Existing `packages/control/package.json`, `packages/web/package.json`, `pnpm-lock.yaml`: `node-pty`, `@xterm/xterm` and `@xterm/addon-fit`.
- Existing `scripts/build-release-package.mjs`: keep native `node-pty` external and include it in the release dependency manifest; release checks remain deferred.
- New `packages/web/src/components/{conversation-work-pane,conversation-terminal}.tsx`, `packages/web/src/lib/work-surfaces.ts`, and `packages/web/test/work-surfaces.test.ts`: optional work pane, lazy xterm, loopback preview admission and session selection.
- Existing `packages/web/src/components/conversation-page.tsx` and `packages/web/src/styles.css`: desktop split pane and narrow-screen overlay access.
- Existing `packages/web/test-browser/fixture-server.mjs` plus new `packages/web/test-browser/work-surfaces.spec.ts`: real PTY browser fixture and one-worker wiring flow.
- `docs/plans/browser-terminal/{plan,implementation}.md`: current checklist, evidence and limitations.

## Constraints and sequencing

One source writer owns this checkout at a time. The initial assigned Builder implements directly and must not spawn native children or modify other checkouts, installed Channels state/binaries or the sibling Runtime repository. Read applicable AGENTS.md. Dependencies may be installed using the normal pnpm workflow. Do not use copied node_modules from another checkout. If native dependency/network access fails, report concrete evidence; never substitute a fake terminal or claim an untested capability. Do not merge, tag, deploy, update the installed service, or alter the branding/hosted project. Keep plan/evidence updated and distinguish author tests, independent review and required CI. The user has authorized implementation: routine reversible choices and focused verification do not need another permission request.


## Correction slice (Conversation sequence 9)

- [x] R1: preserve updater `--ignore-scripts`; lazy-load optional native adapter; expose honest terminal unavailability without breaking unrelated CLI/control startup; focused script-disabled installed-layout compatibility evidence.
- [x] R2: retain discovered process ownership beyond shell UI exit; Stop/host close clean surviving normal job groups; regression proves app termination/port release and unrelated-group survival.
- [x] R3: remove isolated iframe popup permission while retaining explicit external open; actual popup attempt blocked in repository flow.
- [x] V-01: same-site cookie positive control in equivalent non-credentialless frame; representative ambient localStorage versus opaque preview denial; passing screenshot artifact.
- [x] Record current changed files/fingerprint, focused author checks/failures/results and limits in rework.md. Independent review.md/verification.md preserved.
- [x] Obtain targeted independent closure for the new source fingerprint. Reviewer static PASS at Conversation sequence 15 and Verifier execution PASS at sequence 16; both released process/artifact ownership. R1-R3 and V-01 are closed within the documented local first-slice scope. Required CI/platform/release acceptance is separate; no release or Done status is claimed.

Additional files for corrections: `packages/control/src/terminal-native.ts`, `packages/control/test/terminal-native-compatibility.test.ts`; current source/test delta and complete inventory are in rework.md. No manifest/lockfile or updater implementation changes were needed in this correction slice.

## Browser-style work tabs — owner reference refinement

Owner request: use the attached full-view browser reference to make a tab capable of holding a terminal. Preserve the side-by-side Conversation and work surface. The right-hand surface should resemble the reference's compact browser chrome, rather than two fixed mode buttons. This is a frontend refinement of the current feature, not desktop-app packaging or control of the user's browser.

- [x] Replace fixed Terminal/Preview mode buttons with a real tab strip: icon and title, distinct selected state, per-tab close control, and a plus menu for New terminal / New preview. Multiple terminals and preview pages can coexist as separate tabs.
- [x] Give previews a compact address/reload/external-open toolbar and terminals a compact local-host/status/explicit-Stop toolbar. Show meaningful session/page titles. Do not add inert navigation controls or claim inaccessible iframe history is known.
- [x] Keep each tab's state and terminal session association independent. Switching tabs preserves page/input state and terminal continuity; closing a terminal tab detaches without killing its process. Provide a clear way to reopen running terminals and keep Stop explicit. Preserve context isolation on Conversation changes.
- [x] Match the reference's compact rounded tab/address shapes using the app's existing theme tokens. Preserve the Conversation beside the surface on desktop and representative narrow-screen access. Keep keyboard tab navigation, focus after close, and accessible labels sound.
- [x] Preserve all reviewed backend/native/process behavior and preview isolation: validated loopback URLs, credentialless opaque-origin embedding, no popup permission, no referrer, and the existing external-open action. No backend or dependency changes are planned.
- [x] Verify the smallest affected web logic tests for tab selection/close/restore, web typecheck, and the updated single-worker browser spec for tab interactions and existing terminal/preview wiring. Reuse unchanged backend evidence; add no backend/full-suite/release checks without a concrete newly demonstrated risk. Capture a representative screenshot from that repository test for visual review.
- [x] Record UI file inventory, source fingerprint, exact author checks and screenshot in tabs.md.
- [x] Obtain targeted independent UI review and verification. The dark Chromium flow and ten logic cases passed independently at the tab-layout target; Reviewer subsequently closed the only finding, T1, with five fresh deferred-response regressions and current typecheck on the final fingerprint. No actionable findings remain in the scoped refinement. Exact attribution and retained-evidence limits are in tabs-review.md and tabs-verification.md.

Expected files: `packages/web/src/components/conversation-work-pane.tsx` (tab chrome and per-tab content), `packages/web/src/lib/work-surfaces.ts` and `packages/web/test/work-surfaces.test.ts` (tab model/state), `packages/web/src/styles.css` (chrome/layout), `packages/web/test-browser/work-surfaces.spec.ts` (real tab wiring and screenshot), and `docs/plans/browser-terminal/{plan,tabs,summary}.md` plus the screenshot artifact. Adjust only for a demonstrated UI wiring need; `conversation-page.tsx` should keep the existing side-by-side work-pane integration.

Demonstrated additional wiring file: `conversation-terminal.tsx` skips zero-size fitting and focus stealing while its mounted tab is inactive. Backend/Conversation integration and dependency bytes remain unchanged.


## T1 list supersession correction (Conversation assignment 25)

- [x] Preserve mutation/event invalidation and add latest-list supersession for successful and failed responses; invalidate on unmount/remount.
- [x] Exercise the production helper with deferred promises: B then A, stale/current failures, mutation/event invalidation and lifecycle changes; affected typecheck passed. Exact target/results/reused evidence: [tabs-rework.md](tabs-rework.md).
- [x] Obtain targeted independent T1 closure. Reviewer static and focused execution PASS at Conversation sequence 29; source/check ownership released. Prior dark-flow/screenshot and Vite evidence retain their earlier-target attribution; no new full-target browser/build pass or Done status is claimed.

Final T1 reviewed/tested target: full 24-file non-doc fingerprint `d0eaf7d3c7cfe28c0cafd264107cc545cd3828a95f742e647b5ab0ce8e60a78a`. Only the work-pane async wiring, existing work-surfaces helper and its logic tests changed from the prior tabbed UI target. All assigned agents and checks are idle.

## Remote HTTPS previews — owner-authorized expansion

Owner now requests expansion beyond local-only previews and supplied a shared MinuNote for an actual UI smoke test. This supersedes the earlier local-only preview scope. Terminal execution remains on the current execution host; shared browser control, remote PTYs, installed-service updates and deployment are separate work.

The coordinating agent's disposable Chromium probes found that the shared note renders with credentialless, normal-origin storage, while the original opaque-origin policy yields the note application's error page. This is compatibility evidence, not a completed product flow. The private capability URL and note contents stay outside tracked files and public Conversation messages.

- [x] Admit remote HTTPS, retain loopback HTTP/HTTPS, reject credentials/other schemes/remote plaintext HTTP and the Crew hostname, and revalidate persisted tabs. Preserve local opaque-origin isolation.
- [x] Give remote HTTPS previews origin storage inside the credentialless ephemeral partition, with scripts/forms permitted but popups/top navigation blocked and no referrer. Fail closed when credentialless is unsupported. Explicitly disclose the reproduced Chromium limit: cached HTTP Basic authentication can still apply; this is not a separate browser profile or complete network-credential isolation.
- [x] Before enabling normal-origin remote frames, prevent Crew-origin documents from being embedded/executed through redirects or descendant frames. Cover production serving and Vite development/preview paths; checking the initial URL alone is insufficient. Preserve control auth and proxy response semantics.
- [x] Update address labels/help text and retain external open for sites that reject framing. Do not add an arbitrary-destination fetch proxy or claim universal/full shared-browser support.
- [x] Run focused URL/restore and new header checks, relevant compile/typecheck, and single-worker browser coverage proving remote storage functionality without ambient cookies/storage/Crew authorization/referrer, denied parent access/popups and Crew redirect/descendant-frame isolation. Preserve the native HTTP-auth counterexample and its positive controls rather than falsely claiming that credentialless clears all authentication. Retain the original local PTY/opaque-preview flow rather than repeat its matrix in the new test.
- [x] Exercise the supplied MinuNote through the actual Crew URL input, capture private screenshots and demonstrate the terminal running, then explicitly stop test processes. Keep external-site capability tokens/content out of permanent tests/artifacts/docs.
- [x] Record exact source target, focused results and limitations; obtain targeted independent review and verification through the existing authenticated Channels API. Broad CI/release gates remain separate.

Expected frontend files: work-surfaces helper/unit tests, conversation-work-pane, existing browser spec plus focused remote spec as useful. Demonstrated security integration risk additionally requires production local-web-server response headers, its focused test, and Vite development/preview headers. Builder is the sole source writer; coordinating agent owns this checklist and private compatibility probes. Confirm any further scope from evidence before broadening.

Author checks and the coordinating agent's private live-note/PTY smoke pass on `58141ca81afb3c5787d15bd3a2499e2aba326a3c79f9700c8e80297203ff72d3`. Current target `0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172` differs only by the test comment provenance correction; application and assertions are identical. The additional `packages/web/test/preview-headers.test.ts` exercises actual Vite development/preview responses to close the demonstrated anti-embedding integration risk. Exact source inventory/author attribution: [remote-previews.md](remote-previews.md); live smoke attribution: [summary.md](summary.md). Reviewer static PASS covers final `0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172`; Verifier execution PASS records the inspected attribution-comment-only stability exception across `58141ca8…` to `0f4527b7…`. No behavioral/source assertion delta or extra application rerun was involved. Evidence: [remote-review.md](remote-review.md) and [remote-verification.md](remote-verification.md). This is scoped closure; required CI/platform/release gates remain pending.
