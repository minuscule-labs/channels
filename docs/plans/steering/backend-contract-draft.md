# Steering v1 implementation contract

The shared types in `packages/core/src/message-delivery.ts` are authoritative. Web imports them directly. Product behavior and support limits are in [steering.md](../../steering.md); focused evidence is in [verification.md](verification.md).

## Browser routes

All use authenticated local control and derive the actor from the browser session:

- `GET /local/conversations/:id/messages`: viewer-specific messages and delivery metadata.
- `PATCH /local/conversations/:id/messages/:messageId`: `{ expectedRevision, body }`.
- `POST /local/conversations/:id/messages/:messageId/cancel`: `{ expectedRevision }`.
- `GET /local/conversations/:id/agents/:participantId/steering-eligibility`: same-scope eligibility, stable opaque target token and public trigger sequence.
- `POST /local/conversations/:id/steering`: `{ participantId, requestId, targetToken, body, pendingMessage? }`.
- `GET /local/conversations/:id/steering/:requestId`: lookup only.

LocalControlClient returns messages directly from edit/cancel, takes a numeric expected revision for cancellation, and exposes discriminated errors on `LocalControlClientError.delivery`. Feature flags are `messageSteering` and `pendingMessageEdits`; Runtime capability is verified separately per agent.

## Durable boundaries

Message revisions and atomic context admission share collaboration storage. Every revision entering Relay, captured thread background, handoff context or agent content tools is sealed before exposure. A conflicting read set fails or rebuilds before dispatch. Ordinary human messages may be edited until that boundary; generated messages and authored invocations remain immutable. Body edits retain recipients, attachments, id and sequence.

Steering persists an intent before side effects and claims it once. The opaque token names one reviewed binding/turn, with lease/generation and native expected-turn checks; it is not an authorization grant. Mentions never add recipients. Conversion atomically competes with normal admission and preserves the message id/order. Lost responses use receipts; abandoned claims become uncertain and never replay. Simultaneous same-id submissions serialize and still check the durable payload fingerprint.

Delivery metadata separates queued/steering kind from pending/sealed/canceled state. Editable is computed for the current authorized viewer, never granted from a shared event. Receipts distinguish pending, accepted, not delivered and uncertain. Accepted means adapter acceptance, not model application.
