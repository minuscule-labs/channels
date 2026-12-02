# Browser-style work tabs — independent static UI review

> Current status: **T1 closed — independent static and focused execution PASS**, recorded 2026-12-01T22:42:32+00:00 for source fingerprint `d0eaf7d3c7cfe28c0cafd264107cc545cd3828a95f742e647b5ab0ce8e60a78a`. See the dated Targeted T1 closure below. The original finding/history remains intact. Fresh execution is Reviewer evidence, not Verifier evidence.

Recorded 2026-12-01T22:31:39+00:00 by Reviewer (`identity_11902c7a924e4bff84727ee3ce391d75`), assignment: canonical Conversation sequence 19. Implementation and reported checks: Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`). **Outcome: changes requested, one P2 finding (T1).** Author test results and saved screenshot do not constitute independent runtime verification. Prior backend/native/transport/updater closure remains unchanged.

## Exact target and integrity

- Assigned checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; branch `codex/crew-browser-terminal`; HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus uncommitted tracked and untracked implementation files.
- Assigned full 24-file fingerprint: `c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`.
- Pre-review, intermediate and final post-review `python3 /tmp/crew-feature-fingerprint.py` all matched that fingerprint. Docs are excluded; the source target stayed stable.
- Independently hashed all 24 files against tabs.md and compared against rework.md's baseline hashes. Exactly the six listed frontend files changed: conversation-work-pane.tsx, conversation-terminal.tsx, lib/work-surfaces.ts, styles.css, test/work-surfaces.test.ts and test-browser/work-surfaces.spec.ts, all under packages/web. Backend/dependencies/fixture-server/conversation-page bytes are unchanged; their prior evidence was not rerun or re-audited.
- Reviewer wrote only this tabs-review.md. No source, tests, configuration, manifests, lockfile, other evidence or generated artifacts were changed.

## T1 — P2: Overlapping session lists can restore an older running-session snapshot

Location: `packages/web/src/components/conversation-work-pane.tsx:48-55`; triggering refresh at :129; affected reopen actions at :31,135-141.

refreshSessions snapshots sessionEpoch, but that epoch changes only on a session mutation/event (:61-64,90). Starting another list request does not invalidate an earlier list. Consequently two outstanding lists with the same epoch both pass the guard and apply in completion order, even when their server snapshots are in the opposite order. The mutation/SSE guard correctly protects against a local create/stop result that has already updated the epoch; it does not order list responses themselves.

Concrete reproduction recipe using deferred list responses (not executed by Reviewer):

1. Close a terminal tab while leaving its ordinary shell/job running. There is then no mounted terminal/EventSource for that session, as intended by detach semantics.
2. Open + to start list A. Hold its response containing that session as running. Close the menu; the background shell then exits normally (or reaches the end of its command).
3. Open + again to start list B. B returns the newer exited session state. Apply B first: the terminal is correctly absent from Reopen running terminals.
4. Release A. No local mutation or attached SSE event changed sessionEpoch, so A passes :51 and setSessions restores running state. The ended terminal reappears as a running reopen action. Clicking it opens an ended session instead of the advertised running terminal, until an attach or another fresh list corrects it.

The same ordering hole can restore any stale list-level state; it is not a claim that the existing epoch fails to guard a completed local create. Repeated menu opening permits overlap without an external management mutation. A loopback response can be delayed and snapshots can complete out of order; a deterministic regression should hold/resolve the promises rather than rely on timing.

Required correction: give list requests an ordering/supersession rule (for example a monotonically increasing request identity or cancellation) in addition to mutation/event invalidation, and guard stale failure reporting as well as successful results. A superseded response must not reconcile tabs or replace session/support state. Add one focused deferred-response test covering A-running/B-exited resolved B then A, while retaining protection against a create/event that occurs during a list. Do not add another backend or viewport matrix.

The current ten model cases cover pure tab state and URL admission; they do not drive asynchronous list ordering. The real browser flow exercises sequential menu/actions but does not defer or reverse list responses. No source fix or runtime reproduction was performed during this static assignment.

## Reviewed behavior and observations

Read AGENTS.md, the Browser-style work tabs plan section, tabs.md, all six actual frontend files and the shared dropdown implementation. Inspected the current product screenshot and both user reference images locally, treating the references as visual context only. No private reference image was copied to the repository or artifacts.

- Independent tab state: preview tabs store separate draft input, admitted URL and reload count; stable keyed panels remain mounted on switching. Closing removes a frontend tab without a Stop request. Running closed sessions are explicitly reopenable through +, not silently adopted by list reconciliation. Pane unmount rebuilds attachments/iframes from Conversation-keyed sessionStorage; that boundary does not promise iframe DOM preservation. No implicit PTY creation occurs on pane reopen. The unchanged conversation-page.tsx keys the pane by Conversation ID.
- Restore and bounds: JSON size is bounded to 128 KiB, restored entries to 12, IDs/titles/session IDs/drafts are validated or truncated, duplicate terminal associations deduplicate, foreign/stale terminal IDs are reconciled against the scoped authenticated list before mounting a terminal, and committed preview URLs are re-admitted. Live inputs are bounded and storage failures fall back to memory. Deliberately closed tabs remain absent. No output/private working paths are persisted in tab metadata.
- Preview policy: both draft navigation and restored/admitted URLs use the retained loopback validator; the credentialless capability gate, opaque-origin sandbox without popup permission, no-referrer and validated explicit external open remain. Cross-origin iframe navigation/history is deliberately opaque. Existing cookie positive-control, combined-policy storage denial and attempted blocked-popup assertions remain substantive in the adapted browser flow.
- Accessibility and inactive terminals: tabs use roving selection, arrows/Home/End/Delete, stable tab/panel ID relationships, explicit close controls and a CSS [hidden] rule. Adjacent selection/focus is planned on close. Inactive terminal instances retain attachments; fit skips hidden/zero-sized hosts and retries on activation, without unconditional focus stealing or restarting EventSource merely on tab activation. Static source review is not an accessibility/interaction acceptance test.
- Layout and reference: the saved product screenshot shows the Conversation visibly beside a compact right-hand strip containing a terminal and two preview tabs, with rounded selected chrome and a functional address/reload/external toolbar. It implements peers within the side surface, rather than moving the Conversation into a peer tab. Chrome uses theme tokens, horizontal overflow retains controls, and CSS uses an overlay below 1024 px. The saved desktop image has no obvious overlap; no independent alternate viewport, 12-tab visual stress or keyboard runtime check was performed.

No other actionable defects identified within this six-file review. R1-R3/V-01 backend/native/isolation baseline decisions are not reopened by T1.

## Independent checks, evidence and limits

All shell commands explicitly used the assigned checkout as cwd. Commands were source/doc reads (`cat`, `sed`, `nl`, `rg`), git branch/revision/targeted diff, the fingerprint helper, read-only Python inventory/hash comparison and `git diff --check`. These matched the target and passed whitespace review. This new document received content/whitespace validation separately.

Used local image-view tooling on the user refs and `docs/plans/browser-terminal/artifacts/tabs-work-surface.png`. Product screenshot SHA-256 matches the author receipt: `50e2078f4d24a734ed78d3b009ea3886f1edd7c500040c265c7c2a61be98a75c`. It is an inspected author-run repository artifact, not an independent browser execution result. No test/build/browser/PTY or background process was launched. No release/packaging/installed-service/API management mutation, new Workspace/agent/child, other checkout or Notes work occurred.

Builder reports web logic/typecheck, a single-worker/no-retry Chromium flow and a Vite build passed on this target. Those remain author evidence; Verifier's UI execution evidence is separate. Existing platform/native/Linux/exact-artifact/CI limitations remain in force. This review does not accept a full suite, release or broader product scope.

## Ownership handoff

Static UI review is complete with changes requested for T1. Reviewer releases process/check ownership; no running review-owned checks exist. No source/test writer is authorized by this review. Foreman should collect Verifier's result and arrange a separately assigned, focused correction/closure if desired. Any correction requires a new fingerprint; this finding applies only to the exact source above.

## Targeted T1 closure — 2026-12-01T22:42:32+00:00

Assignment: Conversation sequence 28. Reviewer (`identity_11902c7a924e4bff84727ee3ce391d75`) independently performed both static inspection and the two explicitly assigned checks. Implementation author: Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`). **PASS: T1 is closed; no actionable remaining findings identified in this bounded correction.**

Exact revision: `codex/crew-browser-terminal`, HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus uncommitted tracked/untracked implementation. Pre/intermediate/post `python3 /tmp/crew-feature-fingerprint.py` matched `d0eaf7d3c7cfe28c0cafd264107cc545cd3828a95f742e647b5ab0ce8e60a78a`. All commands explicitly used `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels` as cwd. Hash comparison against tabs.md confirms only work-pane, work-surfaces helper and its logic test changed; the remaining 21 file hashes match. Existing tab/URL helper code before the appended sequencing class is unchanged.

Static evidence: `lib/work-surfaces.ts:98-119` increments the revision at request start and gates both success and failure publication on the current active revision. `setActive` invalidates the previous lifetime, so remount cannot revive a pending result. `conversation-work-pane.tsx:27-33,52-68,90-98` uses this same helper for the real list request and both state/error callbacks, invalidates at create admission and session updates, and deactivates at unmount. All list-side sessions/support/loaded/reconciliation updates are inside the guarded callback. Stop results and SSE callbacks flow through updateSession. Create failure/finally updates are also mounted-state guarded. No unguarded list catch remains.

Before running checks, stated the ordering/error/lifecycle risk and smallest useful checks. Fresh independent Reviewer results:

| Command | Actual result |
| --- | --- |
| `pnpm web:test work-surfaces -t 'session list ordering'` | Exit 0: 5 passed, 10 unchanged cases skipped, 1 file; 147 ms runner duration. |
| `pnpm web:check` | Exit 0: current UI/test TypeScript check (`tsc --noEmit`). |
| `git diff --check`; inventory/fingerprint and review whitespace checks | Passed; source remained stable. |

The deferred-promise regressions exercise the production SessionListRequests policy rather than a copied request-order algorithm. B-exited resolves before A-running, and assertions verify only B publishes, support/loaded/result stay unchanged, a valid terminal tab remains and the old running-session reopen eligibility is absent. Other cases check superseded failure suppression, latest-failure/older-success ordering, mutation/event invalidation with a subsequent successful refresh, and unmount/remount suppression. The test harness invokes invalidate directly; actual create/Stop/SSE component call sites were independently traced in source. No component-framework or timing/sleep dependency was added.

Retained evidence: Verifier's independent dark Chromium flow/screenshot in tabs-verification.md belongs to prior target `c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`, and Builder's Vite result in tabs.md remains author evidence on that prior target. Those checks remain applicable to unchanged rendering/layout/isolation/bundling boundaries; they are **not new full-current-target browser/build passes**. Prior backend/native/transport/updater evidence is unchanged and attributed. No browser/backend/full-suite/release checks or production build were run here. CI, Linux/native provisioning and exact installed-artifact/update gates remain pending.

Only this tabs-review.md was updated; source/tests/config/dependencies and other evidence were not edited. All assigned check processes completed. Reviewer explicitly releases artifact/process ownership now. No source writer, merge, release, deployment or installed-service action is authorized by this closure.
