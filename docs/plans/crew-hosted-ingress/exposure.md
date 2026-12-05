# Hosted ingress exposure inventory

Status: HTTP/SSE accepted into pilot integration via PR #154 at `9fdffd3`, after focused review/verification and all required current-target CI passed. The isolated source branch is `codex/crew-hosted-http` from pilot `0e48546`. Accepted policy foundation remains PR #153. The installed local service and main Conversation UI are not changed by this factory-only composition.

## Public account boundary

`createHostedServer` accepts real TeamAuth, TeamMembership and ConversationService instances over the exact same public store. It binds to loopback behind the configured HTTPS origin; exact Host/Origin and bounded request inputs are enforced. Protected requests use actual team session cookies plus expected `x-minu-team-account` and `x-minu-team-service` headers. These headers prevent stale-account requests; they never authenticate a caller. Actors/roles are derived server-side. No local launch credential, internal bearer or arbitrary actor header establishes hosted authority.

All collaboration paths below have prefix `/api/crew`. Public handler support is an explicit allowlist, with unknown methods/fields/query keys rejected. Existing `/team/*` password/setup/invitation/member UI/API and built assets share the listener through the extracted access handler.

| Method/path | Input and policy | Response/freshness boundary |
| --- | --- | --- |
| GET `/workspaces` | Verified current account only | Current active workspace membership and fresh projected roles; final pinned-session check |
| GET `/workspaces/:id/conversations` | Current workspace read | Actual conversation/workspace relationships checked after list I/O, then current workspace guard |
| POST `/workspaces/:id/conversations` | Required caller-stable typed `id` and `participantIds`; optional `name`/`folderId`; acting human supplied by server | Current owner/admin at final core create admission; response rechecked |
| GET `/workspaces/:id/messages/search` | `q`, optional `conversationId`, `participantId`, `since`, `until`, `cursor` | Current workspace and scoped/hit conversation/parent relationships checked after query before output |
| GET `/conversations/:id` | Workspace-visible conversation read | Metadata only; pinned actual resource checked after read |
| GET `/conversations/:id/messages` | Either `afterSequence` or `beforeSequence`; `limit` 1–100, default100 | Bounded message page, current resource guard after I/O |
| POST `/conversations/:id/messages` | `body`, optional `id`, `to`, `replyTo`, `attachmentIds`; required idempotency key; derived human author | Active human participant at queued core admission and before private response |
| GET `/conversations/:id/threads` | Workspace-visible parent read | Current parent resource guard after read |
| POST `/conversations/:id/threads` | `rootMessageId`; derived human actor | Active participant at actual core commit admission; response rechecked |
| POST `/conversations/:id/read` | `sequence`; derived human | Current participant at read-cursor storage admission |
| POST `/conversations/:id/attachments?filename=...` | Bounded binary image/type; active human uploader | Guards before bytes persist and after content I/O before staging; rejected bytes cleaned up |
| GET `/conversations/:id/attachments/:attachmentId/content` | Current workspace/conversation read, existing staged-uploader restriction | Last guard after content I/O, before headers/bytes; no-store/nosniff and sandboxed content |
| GET `/conversations/:id/events` | One pinned account/session/conversation; no replay query or Last-Event-ID | Guard at setup, each queued event and idle heartbeat; bounded serialized queue/backpressure and cleanup |

## Team-access boundary

Protected team metadata also rechecks pinned account and current workspace/role after I/O. Pending invitation recovery is authorized by its same-account pending claim, without requiring pre-join membership. Domain grant state/deadlines are revalidated after awaited workspace/issuer reads; invitation issue/revoke recheck current issuer/session at private write admission with transaction-local revalidation of an initially provider-verified pinned session. Intentional sign-out can return success after revoking its own session. Public invitation preview remains an expiring/revocable bearer-grant preview; it is not a workspace session.

## Closed surfaces

No proxy exposes `/local/*`, local launch exchange, private configuration/libraries, service-wide identities/workspaces, internal delivery/admission/task transitions, credential administration, raw Better Auth handler, filesystem picker, terminals or preview proxy. Native agent start/stop/recovery and shared-agent execution require explicit MC-08 policy and MC-09 composition. Existing independent agent/API-key actors retain their separate boundaries; this browser-session factory does not grant them account authority. Generic external API/MCP capability expansion remains later work.

## Write and stream semantics

Core admission callbacks are repeatable authorization guards: they run when queued work starts and after validation/I/O immediately before the exposed storage mutation. The final guard is the write-admission boundary; earlier checks are provisional. They must not consume one-time grants. Authentication and collaboration stores are independent: admission is a fresh authorization decision, not a distributed transaction or rollback guarantee. A write already admitted before revocation can complete. An error response can conservatively flag `outcome: unknown` once guard evaluation has begun; this is never evidence of a commit. If access loss suppresses a later write response, the caller must reconcile its stable ID/idempotency key after reauthentication; it must not blindly resend uncertain non-idempotent work. Conversation creation can be looked up by the required caller ID; thread creation reconciles against its root message; message retry uses the same immutable payload/key.

SSE readiness returns `resync: reload`. Clients must reload authoritative metadata/messages on initial connect and reconnect. Unsupported replay cursors are rejected rather than silently ignored. Only public conversation events are sent. Private queues are bounded by event count/bytes while checks are pending; authority loss, malformed/mixed-resource events, overflow, disconnect and shutdown close/clear the stream. Heartbeat checks remain active under transport backpressure; resumed writes recheck access. Complete client Conversation UI wiring and genuine hosted agent turns are separate acceptance steps.

## Read-only Notes reference

Sibling Notes revision `ae69598a3ccf5260ce1b58530d20839e7f14488a`: `src/api/middleware/authentication.ts` separates session/API-key/OAuth actors; `src/api/lib/collaboration-access.ts` derives current resource grants/ownership; `src/api/routes/attachments.ts` resolves the actual attachment owner/resource before storage access. Crew reuses those principles with its own workspace/participant model and adds explicit post-I/O/admission/stream checks. No Notes files were modified.

Stream defaults: 128 queued frames / 1 MiB, 15-second heartbeat; configurable bounds cap at 4096 frames / 16 MiB / 60 seconds. The factory permits at most 64 concurrent live streams, imposes a 15-second pre-stream HTTP deadline, and bounds each stream authorization check to 15 seconds. Runtime/delivery subscribers require MC-08 execution grants before MC-09 composes a runnable hosted service. The accepted HTTP fixtures use a bare ConversationService with explicit temporary attachment storage.
