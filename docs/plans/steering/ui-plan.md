> Original Opus UI authoring checkpoint. The combined implementation imports core types directly; final integration evidence and resolved capability/client contracts are in [verification.md](verification.md) and [the contract](backend-contract-draft.md).

# Steering UI plan (M3)

Current menu behavior reflects the owner-approved simplification and Queued-status delivery popup (2026-11-30). Historical checkpoints are retained in [ui-evidence.md](ui-evidence.md) and [verification.md](verification.md).

Owner: Opus UI. Worktree `worktrees/channels/steering-ui`, branch `ui/steering-controls`, base a1f1e57. Shared plan and accepted contract: `steering-backend/docs/plans/steering/{plan,backend-contract-draft}.md`. Evidence: `ui-evidence.md` (this folder).

## Interaction design

- **Queue stays default.** Enter and the Send button queue exactly as today. Idle agents never see steering affordances.
- **Split Send control.** When the composer targets an agent that is working, Queue remains the primary action and its attached menu contains only *Queue message* (Enter) and *Steer @agent now* (⌘/Ctrl+Shift+Enter). Healthy-state explanatory copy is omitted; a concise accessible reason appears only when steering is unavailable or disabled.
- **Cmd/Ctrl+Shift+Enter** is classified before the existing Cmd/Ctrl+Enter newline branch. If steering is ready it steers; otherwise it inserts nothing and announces the reason in the composer status line. Cmd/Ctrl+Enter, Shift+Enter, Tab and the mention/skill pickers are unchanged.
- **Reviewed target.** The token displayed when the user acts is the reviewed target. Before submitting, the UI refreshes eligibility. If the refreshed result is ineligible, in another scope, or carries a different token, nothing is sent. The draft stays and the user must act again against the new turn. The UI only submits the reviewed token, never a refreshed one.
- **Steering body** is plain text. Mentions don't route; the token is the only target.
- **Fresh steer outcome.** The intent (request id, token, body) is persisted before the POST.
  - Accepted, pending or uncertain receipt: the composer clears like a send, and the status names the receipt honestly. *Accepted* means accepted by the Runtime, not applied by the model.
  - `not_delivered` or a definitive rejection code: the draft stays with the reason.
  - A lost response or `unknown_outcome` keeps both the draft and the intent. The only follow-up is **Check status**, a receipt lookup that is never a re-POST. Send and Steer stay blocked for that same text until the outcome is known or the user explicitly dismisses it.
- **Pending messages (timeline, main and thread alike)** show delivery status in a compact control group immediately left of the message actions icon, consistently on normal, continuation and thread rows. Full timestamps remain in author metadata; continuation rows retain their usual gutter time. For the author, while the server says `editable`, they also show **Edit · Cancel**. When interactive, the status is a *Queued ▾* button; its popup fits its content with standard padding and offers **Steer @agent** for a supported one-agent pending message, using the existing message ID, expected revision and reviewed turn token. Eligibility is checked only while the popup is open. Unsupported content or unavailable/stale targets fail closed with a concise reason; no message-menu Steer action or inline steering button is shown.
  - **Edit** opens inline. The composer draft is untouched. The edit draft persists per message and keeps its base revision.
  - Save uses CAS. On `sealed`, the message was delivered before the save: the edited text stays as a draft beside it, with Copy and Discard. On `canceled`, the same. On `revision_conflict`, the user must explicitly rebase onto the latest revision.
  - **Cancel** asks for an inline confirmation and keeps a visible *Canceled* record.
- **Authored skill invocations** remain immutable and do not offer message actions. They state "Skill requests can't be edited yet." Existing skill sends are unchanged.
- **Steering messages** show receipt badges. If the outcome is pending or uncertain, the author also gets a lookup-only **Check status**.

## Composer eligibility matrix (first failing row wins)

| Condition | Steer offered | Shortcut result |
|---|---|---|
| Steering routes/capability absent | no | reason "isn't available" |
| No targeted agent is working | no | reason "not working; Send queues" |
| Targets ≠ exactly one agent | yes, disabled | "exactly one agent" |
| Eligibility loading / failed | yes, disabled | "checking…" / "couldn't confirm" |
| `canSteer:false` | yes, disabled | server reason text |
| `turnScope ≠ composer scope` | yes, disabled | "working in another conversation or thread" |
| Unresolved earlier steer | yes, disabled | "check status first" |
| Skill selected or `/skill` command | yes, disabled | "skill requests can't steer" |
| Images attached / uploading | yes, disabled | "can't include images" |
| Reply target set | yes, disabled | "replies can't steer" |
| Invalid recipients; empty or oversized body | yes, disabled | matching reason |
| Eligible | yes, enabled | steers the reviewed token |

## Pending message matrix

| delivery | viewer | UI |
|---|---|---|
| absent | any | today's row, no controls |
| queued/pending, editable | author | Queued ▾ · Edit · Cancel; delivery popup offers Steer only when eligible |
| queued/pending, authored invocation | any | Queued · "Skill requests can't be edited yet" |
| queued/pending, not editable | any | Queued |
| queued/sealed | any | no badge (no claim beyond today) |
| */canceled | any | Canceled, body muted |
| steering + receipt | any | pending · accepted · not delivered (reason) · outcome unknown; author gets lookup-only Check status if pending/uncertain |

## Frontend contract (accepted draft; web expectations)

Routes from the accepted draft. The backend supplies the client methods. The UI codes against `SteeringControl` in `packages/web/src/lib/steering-control.ts`, which enables controls only when every method exists and the capability flag is true:

- `steeringEligibility(conversationId, participantId)` → `SteeringEligibility`
- `submitSteering(conversationId, SteeringSubmission incl. participantId)` → `SteeringReceipt`
- `steeringReceipt(conversationId, requestId)` → `SteeringReceipt` (lookup only)
- `editPendingMessage(conversationId, messageId, { expectedRevision, body })` → message
- `cancelPendingMessage(conversationId, messageId, expectedRevision)` → message
- `conversationMessages(conversationId)` → viewer-specific `ConversationMessage[]` carrying `delivery`. The UI overlays only `delivery` onto public messages. Public messages and SSE stay free of `editable`.
- `LocalControlCapabilities.features.messageSteering` (eligibility/submit/receipt) and `features.pendingMessageEdits` (edit/cancel/projection). These flags are not in the backend yet. Each is true only when the durable routes are verified.
- Error bodies `{ error, code, current? }`, surfaced as `LocalControlClientError.delivery: MessageMutationError` (as implemented). The UI also accepts top-level `code`/`current`. Any other failure on submit is treated as an unknown outcome (lookup only).
- Target tokens must be stable for the same turn across eligibility refreshes. Otherwise the pre-submit check fails closed with "target changed".

Until the branches combine, `steering-contract.ts` mirrors the core types exported in the backend worktree. On integration, replace the mirror with imports from `@minu/channels-core`.

## Split

- sol-med owns core/control types, client methods, routes, capability flags, events and projection.
- Opus UI owns `packages/web` only: the composer, timeline, page, the new steering lib/component files, query keys, unit tests and one browser spec.

## Files

New: `packages/web/src/lib/{steering-contract,steering,steering-control}.ts`, `packages/web/src/components/steering-controls.tsx`, `packages/web/test/steering.test.ts`.
Changed: `conversation-composer.tsx`, `conversation-timeline.tsx`, `conversation-page.tsx`, `lib/query-keys.ts`, `test/conversation-timeline.test.tsx`.

## Verification

- Pure logic in Vitest: key classification order, eligibility matrix, reviewed-token comparison, error/receipt mapping, pending action matrix, persisted-attempt parsing.
- Static markup for delivery rows.
- `pnpm web:check`.
- One browser spec, one worker, once real routes exist in the combined branch. It covers main-conversation steer plus one pending edit conflict, and thread scope via the shared composer path. No viewport or action cross-product.
