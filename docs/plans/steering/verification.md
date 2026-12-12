# Steering v1 verification

## Success helper cleanup — 2026-12-11

Successful steering now leaves only the compact message status, without a duplicate success notice or explanatory tooltip. Resolving an uncertain outcome to accepted also clears the recovery notice. Failure and unknown-outcome feedback remain. Opus UI verified 41 focused steering/timeline unit tests, web types and all three steering browser cases on one worker with isolated ports 59410–59414. After adding status accessibility attributes, the affected timeline file (18 tests) and first steering browser case passed again. The coordinator reviewed the diff and success screenshot. Full CI and assistive-technology testing remain outside this focused check.

PR CI exposed a race in the existing idle-sleep restart test: its 30 ms idle window could elapse again before the test observed the completed wake. The test now uses the existing host clock hook and explicitly advances time before each intended sleep, preserving its state and suspend-count assertions. The control package type build and focused test pass. A temporary probe adding an 80 ms observer delay reproduced the original CI failure and passed after this change; the probe was removed. A CI rerun passed the idle-sleep case but exposed a separate relay retry-budget test failure, so full CI remains required for the updated commit.

The review branch combines sol-med's backend/Runtime work and Opus UI's web implementation. Authoring checkouts and the legacy dirty checkouts remain intact. The Runtime dependency is 8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340, reviewed in https://github.com/minuscule-labs/runtime/pull/37.

## Focused evidence

- Affected package type builds and `pnpm web:check` pass.
- `pnpm web:test steering conversation-timeline`: 30 pass on the combined source.
- `pnpm web:test:browser steering.spec.ts`: edit/cancel, dispatch-winning edit draft preservation and thread-scope case pass. The steering case passes on its focused rerun after correcting the test's Node-side `.localhost` resolution. It covers reviewed-token changes and lost-response lookup without redispatch. One worker per fixture.
- Opus UI's authoring checkpoint passed two focused chat-usability browser cases for the new shortcut and existing Enter-send focus/draft behavior.
- Core admission HTTP, pending authorship/UTF-8 limits, control client shape and live-receipt race checks pass. The receipt race was reproduced before fixing the live-request lifetime across persistence and dispatch.
- Agent content admission and the existing bounded message API checks pass; one existing assertion was updated to allow pending-to-sealed metadata while continuing to assert unchanged content, revisions, cursors and bindings.
- SQLite admission, snapshot capture/reopen and independent-process edit/admission races are covered. An authenticated actor is checked under the SQLite mutation lock.
- Existing targeted core message/idempotency/SSE/authentication cases: 6 pass. Existing SQLite message/response idempotency and mixed-ID cases: 3 pass. Existing control status/capability projections: 2 pass.
- Explicit `MINU_RUNTIME_ROOT` cross-repository Relay → managed Codex worker → native expected-turn fixture passes. Six focused Codex Runtime cases passed; optional-contract package builds passed.
- CI identified five affected legacy fixture/assertion failures: recovery and thread capture now seal admitted revisions; the HTTP fixture requires an active human author; the migration adds an empty steering table. Those exact cases pass after updating the fixtures and preserving content/revision/cursor checks.
- Runtime PR #37 CI passed on Ubuntu and macOS. Channels final-head integration CI remains required.
- CI browser failures were reproduced with focused cases. Fixed bounded background refresh replacing loaded history, retained a >100-message edit-conflict regression, and made existing Activity/pane tests explicitly position at the visible end when delivery badges add height. All three affected browser cases pass with one worker; web type checks pass.
- Documentation links and `git diff --check` checked.

Required CI supplies broad integration, browser and packaging coverage for the final commit. This is not a workspace-wide local test pass or genuine-provider acceptance. No installed product upgrade, merge, tag or release is part of this change.

## V1 limits

Queue stays default. Exact-turn steering is advertised only for verified Codex workers. Pi/Claude and older workers remain unavailable. Images, authored-skill invocation mutations, account preferences, slash commands, queue reorder and a separate outbox are deferred. Unknown steering outcomes never replay automatically.

## Main integration

Merged current main's model visibility and external agent attribution into the review branch. Kept attribution alongside context sealing and both composer features. Steering migrations now follow main's `0018_external_agent_attribution` as `0019_message_admission` and `0020_steering_intents`. Focused core/storage thread, admission, migration and authenticated API checks pass (12 tests); two single-worker browser cases verify model/effort visibility and exact-turn steering/lost-response recovery. Affected builds and web types pass. Required CI must pass again for this combined target before merging.

## Pending-message UI follow-up — 2026-11-30

Opus UI implemented the owner-approved placement and shortcut changes in the main checkout based on `1a7d705`: Queued beside timestamps (including continuation rows), Edit/Cancel message in the existing menu, inline Save/Cancel, and plain Up from a genuinely empty composer selecting the newest own editable pending message. Escape returns focus to its origin and retains the thread pane. Existing conflict drafts remain preserved.

- `pnpm web:check`: pass.
- `pnpm web:test steering conversation-timeline`: 33 pass.
- One-worker browser checks on isolated ports 59410–59414: both steering cases plus existing message-actions case, 3 pass; the inline skill popup/pill keyboard cases, 2 pass.
- Coordinator reviewed the final diff and browser screenshots. Verified web diff SHA-256: `1f4f1e076e613b19d3e1b3ded50df87e0ca80026bd4ed1713e95cd2eef288064`.
- No source change after those passing checks. Documentation and `git diff --check` reviewed. This is focused verification; full CI remains for a review branch.

No installed upgrade, server restart, commit, push or merge was performed for this UI follow-up. The existing local cookie-isolation fix and archived legacy work were preserved.

The owner then requested Start thread/Open thread first in the message menu. The coordinator completed this small reorder after Opus UI's follow-up Runtime turn failed. Updated existing order/focus expectations; existing message-actions and conversation-threads browser cases pass (2 cases, one worker on isolated 59410–59414). No other behavior changed; the preceding web diff hash identifies the earlier checkpoint, not this later reorder. Both running application processes were left unchanged.

## One-shot steering menus and screenshots — superseded checkpoint (2026-11-30; replaced by Simplified menus below)

The working-agent composer now labels its primary action Queue; the split dropdown retains Queue message and Steer @agent now. Queued-message steering moved into the message actions menu, with an accessible current-turn or unavailable explanation. The former inline steering button/standing reason was removed. Start/Open thread stays first, and no sticky delivery preference was introduced.

Opus UI produced the implementation and screenshots but its Runtime turn failed before final handoff. The coordinator reviewed the diff and screenshots and directly verified `pnpm web:check`, `pnpm web:test steering conversation-timeline` (34 passed), and both cases in `steering.spec.ts` (2 passed, one worker on isolated 59410–59414). This includes queued-to-steer conversion through the menu, exact-turn changes, lost-response lookup, and the pending-edit race. No broad local suite was run; CI remains for the review branch. Screenshots and their source/check fingerprint are in `/tmp/channels-steering-review/screenshots`. Both running application PIDs remained unchanged; no commit, push, merge or installed update was performed.

## Simplified composer and message menus — superseded checkpoint (2026-11-30; updated by Queued delivery popup below)

The owner rejected the message-menu steering action and the healthy composer’s explanatory paragraph. The composer now shows just Queue message / Steer @agent now and their shortcuts when available, with a concise accessible reason only when unavailable. The general message actions menu contains Start/Open thread, Copy link, Copy message, Edit message and Cancel message, with no Steer action or inline steering button. A later owner-approved Queued-status delivery popup is documented below. Existing steering receipts and lookup recovery remain available.

Opus UI verified web types, 41 affected unit tests and both steering browser cases. The coordinator matched the exact source diff fingerprint `77645378974d824d3873ce2165196d43931d73fa3ce8a1543ef55b5f10fcbd3b` and captured a fresh passing run of the first steering browser case with one worker on isolated ports 59410–59414. Coworker approved the simplification with no actionable source findings. Verifier reported focused V&V PASS: 34 affected unit tests, 3 browser tests, build, web typecheck, and diff check passed; receipts and lookup-only recovery were validated. Fresh screenshots are recorded under `/tmp/channels-steering-review/screenshots` with their capture metadata. Both running applications remained untouched. No commit, merge, push or release is included. Fixture Runtime only; full CI and real-provider acceptance are not covered.

## Queued delivery popup — 2026-11-30

The owner approved a separate delivery popup on Queued ▾ beside the timestamp. For the author's editable pending message addressed to one enabled agent, it offers Steer @agent now, with a concise reason only when unavailable. The general message menu and simplified composer menu remain as described above. Eligibility is fetched only while the delivery popup is open. Conversion uses the existing message ID, expected revision and reviewed turn token; rejection feedback survives normal delivery winning the race.

Opus UI reported passing web types, 42 affected unit tests, both steering browser cases and the existing message-actions browser case, using one worker on isolated ports 59410–59414. The browser checks cover same-message conversion, turn changes, delivery winning the race, disabled explanations and focus. Coworker approved the delta with no actionable findings. The coordinator matched the verified web diff SHA-256 `47f004599d19c8080a7f89a29e60e5b0eb5dd31b1f413a6c006f97080a008685`, reviewed the popup screenshot at `/tmp/channels-steering-review/screenshots/queued-delivery-menu.png`, and confirmed the existing cookie isolation and live-conversation changes were preserved. No server restart, commit, push, merge or installed update was performed. This evidence uses the fixture Runtime; full CI and real-provider acceptance remain outside this focused check.

Independent verifier reported focused V&V PASS on the unchanged web fingerprint: 35 affected unit tests, 3 browser tests, build, web types and diff check passed. It checked same-message ID/revision/token submission, eligibility/content gating, stale-target rejection, admission-race feedback, and lookup-only recovery for responses lost both after acceptance and before arrival. Reload retained the unresolved attempt and independent composer draft. Artifacts are under `/tmp/channels-steering-verifier/queued-popup*`. No source edits or app restarts were needed.

## Delivery status beside message actions — current UI (2026-11-30)

The owner moved Queued ▾ immediately left of the message actions icon. The shared delivery slot now groups statuses with that icon on normal, continuation and thread rows; full timestamps remain with author metadata, and continuation rows use their usual gutter time. The delivery popup aligns to its trigger's right edge. Existing steering, edit/cancel and composer behavior is unchanged.

Opus UI verified 12 timeline unit tests, web types and both steering browser cases with one worker on isolated ports 59410–59414. The browser checks include horizontal spacing and vertical alignment with the actions button, popup focus and existing conversion behavior. The coordinator matched web diff SHA-256 `34e0832aad56edef73b143f8d66044b83f6e9cc9a1d9295e560c24c140afdd97`, reviewed `/tmp/channels-steering-review/screenshots/queued-by-actions.png`, confirmed protected local changes were preserved, and checked the documentation and diff. Narrow headers may wrap their timestamp. No running application was restarted, and no commit, push or merge was performed. This remains focused fixture verification; broad CI and real-provider acceptance are not claimed. Coworker approved the exact layout delta. Verifier Lightweight PASS: 12 timeline tests, 2 single-worker browser tests, build, web typecheck and diff check passed; status/action alignment, restored continuation timestamps and normal/thread placement were confirmed. Narrow-pane wrapping remains readable. Verifier screenshots: `/tmp/channels-steering-verifier/status-layout-results/`; prior conversion/recovery evidence was reused.

The owner then shortened the Queued delivery action to **Steer @agent**, removing “now”; composer wording is unchanged. Opus UI updated the existing exact-label expectations and both steering browser cases passed with one worker on isolated ports 59410–59414. The coordinator matched web diff `ac85332ca24b7367f814d279f24579f137651b0d6ff00eb59f738319c164c568` and reviewed `/tmp/channels-steering-review/screenshots/queued-steer-label.png`. No broader test cycle or app restart was needed.

The Queued delivery popup now overrides the shared 10rem minimum locally (`max-w-xs !min-w-0`), fitting its content with existing padding and right alignment. Opus UI added a representative browser width/alignment assertion. Both steering browser cases passed on one rerun; the initial run passed the new width assertions but failed the existing composer keyboard step, with no cause established. No other checks were repeated for this CSS-only delta. The coordinator matched web diff `001369d7efb043467f10edd7cd93d5dec7d73a5f2d18c7dcb187fbd1502461eb`, reviewed `/tmp/channels-steering-review/screenshots/queued-content-width.png`, and checked the diff. No application restarts, commits or pushes.
