> Original Opus UI authoring checkpoint. The combined implementation imports core types directly; final integration evidence and resolved capability/client contracts are in [verification.md](verification.md) and [the contract](backend-contract-draft.md).

# Steering UI evidence (living)

These are uncommitted changes on `ui/steering-controls`, base `a1f1e57e206f6a1a16444118e177ec95cae79d19`. Only `packages/web` and this docs folder were touched. No commits, pushes or deploys. The legacy checkouts and other worktrees are untouched (the backend worktree was only read).

To check the digest: from the worktree root, run `{ git diff a1f1e57 --binary; git ls-files --others --exclude-standard | sort | xargs cat; } | shasum -a 256`. The value for each milestone is in the milestone log below.

## Milestone 1: helpers, controls and wiring (gated; original menu design superseded)

The menu placements and explanatory-copy details in this milestone are historical. Current menu behavior is recorded under **Milestone 4** below.

Changed: `packages/web/src/components/{conversation-composer,conversation-page,conversation-timeline}.tsx`, `packages/web/src/lib/query-keys.ts`, `packages/web/src/styles.css`, `packages/web/test/conversation-timeline.test.tsx`, `packages/web/test-browser/chat-usability.spec.ts`.
New: `packages/web/src/lib/{steering,steering-control,steering-contract}.ts`, `packages/web/src/components/steering-controls.tsx`, `packages/web/test/steering.test.ts`, `docs/plans/steering/{ui-plan,ui-evidence}.md`.

What changed:
- **Cmd/Ctrl+Shift+Enter** is classified by `composerEnterAction` before the Cmd/Ctrl+Enter newline branch. When steering is unavailable it inserts nothing and shows the reason in a `role=status` line. Enter, Shift+Enter, Cmd/Ctrl+Enter, Tab and the mention/skill pickers are unchanged.
- **Split Send control.** Shown only when a recipient agent is working and real steering control exists. The menu has *Queue message* and *Steer @x now*, with a shortcut hint, a target/turn line, or the disabled reason. Send stays the primary queue action.
- **Composer steering.** Readiness checks run in a fixed order: one agent target, fresh eligibility for this exact scope, no unresolved attempt, no skill, no images, no reply, valid non-empty body.
  - The pre-submit refresh may only confirm the reviewed token. A different token, participant or scope sends nothing ("turn changed").
  - The intent is persisted before the POST.
  - A lost response or `unknown_outcome` offers lookup only, plus an explicit *Forget attempt* after a not-found lookup. Send of the same text stays blocked until then.
  - A recorded receipt clears the draft. `not_delivered` and definitive rejection codes keep it.
- **Inline pending controls in the timeline** use the same path for main conversations and threads.
  - The badges are Queued, Canceled, and receipt states. *Accepted by Runtime* states that the agent decides how to apply the guidance.
  - The author gets Edit, Cancel (with confirmation) and Steer now (in-place conversion with id and revision).
  - Edit drafts persist per message and are separate from the composer draft. If dispatch wins (or the message is canceled), the edited text is kept with Copy and Discard. A revision conflict requires *Edit latest version*. If the projection can't be read, the UI makes no delivery claim and Save is disabled.
  - Focus moves to the editor and back to Edit.
- **Authored skill invocations** are immutable even if the server marks them `editable`. The row says "Skill requests can’t be edited or steered yet." The existing skill send path is unchanged.
- **Fail closed.** `resolveSteeringControl` and `resolvePendingMessageControl` return a control only when every real client method exists and the capability flag `features.messageSteering` / `features.pendingMessageEdits` is true. Rows without a delivery projection are immutable. A failed projection read falls back to immutable rows.

Alignment with the real backend client (`steering-backend/packages/control/src/client.ts`, read-only):
- `editPendingMessage(c, m, { expectedRevision, body })` returns the message.
- `cancelPendingMessage(c, m, expectedRevision)`.
- `conversationMessages(c)` is the viewer projection.
- `steeringEligibility`, `submitSteering` (with `participantId`) and `steeringReceipt` match the agreed routes.
- Errors arrive as `LocalControlClientError.delivery`.
- `steering-contract.ts` mirrors the core DTOs until the branches combine.

Checks run (focused, per AGENTS.md):
- `pnpm exec tsc -b packages/control` (dependency declarations for web check): passed.
- `pnpm web:check`: passed.
- `pnpm web:test steering conversation-timeline`: 30 passed (20 new logic tests in `steering.test.ts`, 3 new delivery-row markup tests plus 7 existing in `conversation-timeline.test.tsx`).
- `pnpm web:test:browser chat-usability.spec.ts --grep "Shift\+Enter|keeps the composer focused"`, one worker: 2 passed.
  - The new test covers Cmd/Ctrl+Shift+Enter inserting nothing and showing a status, with no split control when steering is unavailable, and Cmd/Ctrl+Enter still inserting a newline.
  - The existing Enter-send focus and draft-preservation test still passes.
  - The script's `pnpm build` (`tsc -b`) also passed.
- `git diff --check`: clean.

Not yet verified (blocked on backend/integration, not on UI):
- Live browser wiring of steer, edit and cancel against real routes. This needs the combined branch and the capability flags. Planned: one spec, one worker. It covers a main-conversation steer with an accepted receipt, the target-changed block, a lost-response lookup, and a pending edit losing to dispatch. Thread scope uses the same composer and row path and gets one representative assertion.
- The skills and image browser specs were not rerun. Their paths are unchanged when steering is unavailable: Send renders the identical button, and the gates add only `!steeringBusy && !steeringBlocksSend`, which are false without steering.

## Milestone log

| Milestone | Base | Inclusive digest (sha256) |
|---|---|---|
| M1 helpers/controls/wiring | a1f1e57 | see final report |

## Milestone 3: owner-approved menu simplification (superseded by Milestone 4 — 2026-11-30)

- The working-agent composer keeps Queue as its primary/default action. Its menu shows only *Queue message* and *Steer @agent now* with shortcuts; healthy-state explanatory paragraphs are removed, while concise accessible disabled reasons remain.
- The general queued-message actions menu contains Start/Open thread, Copy link, Copy message, Edit message and Cancel message, with no Steer action; no inline steering button is shown. The later Queued-status delivery popup is documented in Milestone 4.
- Composer steering, historical steering receipts and lookup-only recovery remain unchanged. No backend contract change.
- Updated screenshots: `/tmp/channels-steering-review/screenshots/composer-steering-menu.png` and `queued-message-steering-menu.png`. Focused checks and review/QA are recorded in `verification.md`.
- Verification is fixture-Runtime evidence only; this does not claim live-provider or release acceptance.

## Milestone 4: Queued-status delivery popup (superseded by Milestone 5 — 2026-11-30)

- The author's own editable pending message may expose an accessible **Queued ▾** status button. Its compact popup offers **Steer @agent now** for the existing message, using its ID, expected revision and the reviewed turn token—not a new message. Milestone 5 records its final placement.
- Eligibility loads only while the popup is open. Unsupported content and unavailable/stale targets fail closed with a concise accessible reason; admission/delivery races preserve the queued message and honest feedback. Uncertain results remain lookup-only, with no automatic replay.
- The general message actions menu stays Start/Open thread, Copy link, Copy message, Edit message and Cancel message. The composer menu remains Queue / Steer with shortcuts and only concise disabled reasons.
- Screenshot: `/tmp/channels-steering-review/screenshots/queued-delivery-menu.png`. Author's focused tests and coworker/verifier results are recorded in `verification.md`, including exact web diff fingerprint `47f004599d19c8080a7f89a29e60e5b0eb5dd31b1f413a6c006f97080a008685`.
- Verification uses a fixture Runtime only; it does not establish real-provider acceptance, full CI or release approval.

## Milestone 5: delivery status beside message actions (current UI — 2026-11-30)

- **Queued ▾** and other delivery states occupy a compact right-side group immediately left of the message actions icon on normal, continuation and thread rows. Full timestamps stay with author metadata; continuation rows restore the usual gutter time.
- Popup alignment, conversion, eligibility, focus, Edit/Cancel and composer behavior are unchanged. The general message actions menu remains free of Steer.
- Focused evidence: 12 timeline tests, web typecheck, and `steering.spec.ts` (2 tests, one worker on isolated 59410–59414); the browser assertion checks status/action spacing and vertical alignment. Coworker approved with no actionable findings.
- Screenshot: `/tmp/channels-steering-review/screenshots/queued-by-actions.png`. Web diff fingerprint: `34e0832aad56edef73b143f8d66044b83f6e9cc9a1d9295e560c24c140afdd97`.
- Conversion/recovery verification remains in `verification.md`; this visual layout checkpoint does not add new provider or release claims.
