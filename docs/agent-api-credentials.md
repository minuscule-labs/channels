# Agent API credentials

The first adapter is loopback HTTP. These credentials authorize only the separately wired Agent API, not legacy collaboration/service-token or human local-control endpoints. The [local stdio MCP adapter](local-mcp.md) reuses that HTTP boundary with the same keys and grants; message retrieval/search requires the separate opt-in `conversation.read` capability described below. Hosted access, general message posting, agent management and lifecycle operations are not included.

The original B2–B5 status/key boundary shipped in v0.0.48. The subsequent content slice reuses its authorization and credential store with explicit read permission; it is a source change until included in a packaged update.

## OpenAPI

The [OpenAPI 3.1 specification (`openapi.json`)](openapi.json) describes inspection, message list/search, delegated message-thread creation, routine operations and the six separate human-session credential-administration operations, including authentication, schemas, errors and limits. Import it into an OpenAPI-compatible viewer or client generator. It documents existing routes only; no hosted Swagger UI or documentation endpoint is added.

## Authority and storage

An active human Workspace owner/admin may create and manage their own delegated keys. Administration uses the existing authenticated human browser-session boundary, including Host/Origin validation. There is no bearer-key administration or API-key-to-browser-session exchange. A principal cannot transfer a key to another identity or Workspace; other administrators cannot read/rotate that principal's keys. Disabling/demoting the principal removes their delegated read entitlement, even if the credential remains recorded.

Grants must name known conversations/threads in the selected Workspace. Inspection and message reads do not require participation. Thread creation and routines require the authorizing owner/admin to participate in the top-level Conversation. `includeThreads` must be explicitly selected for a parent Conversation to include its existing/future threads. A direct thread grant is exact and requires `includeThreads: false`. No wildcard scope exists. Current principal and target authorization still apply on every read; a key's grant is a ceiling.

Keys contain a public credential ID and a 256-bit random secret. Only a SHA-256 verification digest is stored in the private Relay SQLite database; high-entropy secrets are not passwords. Raw secrets are returned once on creation/rotation, never in lists/reads or errors. Keep the local data directory private. No credential is stored in collaboration metadata or supplied as a model-visible tool argument.

Default expiry is 30 days, maximum 90 days from an explicit create/expiry update. Earlier expiry is supported. Rotation preserves expiry, increments the secret generation and immediately invalidates the previous secret. There is no overlap, grace period, silent renewal, or plaintext recovery. Expired/revoked credentials cannot be rotated/reactivated; issue a new credential after human review. Revocation remains possible after expiry.

## Workspace Settings UI

Open **Workspace Settings → Integrations** in an authenticated owner/admin session. The page lists the current human's keys and supports creation, access edits, rotation and revocation. Choose **Specific targets** for an explicit list, or **Single target** for one Conversation or thread. **Inspect status**, **Read messages** and **Create threads** are independent capabilities. Create threads starts unchecked and requires the key owner’s active parent participation in addition to owner/admin authority. Read messages starts unchecked and enables both scoped retrieval and search. Existing inspection-only keys retain their current authority. Parent grants can explicitly include existing and future threads; direct thread grants remain exact. Target choices load when an access dialog opens, with bounded thread reads; unavailable existing grants are retained for review.

Creation and rotation display the secret once. Copy it before closing the dialog. The secret stays in transient component state and is excluded from query caches, browser storage and URLs. The Connection example uses the actual loopback inspection URL advertised by the control server's authenticated `/local/capabilities` response. Older servers fall back to a `$CONTROL_ORIGIN` placeholder; use the control origin from the launch URL rather than the web page address.

Conflicts require a current-metadata review and a separate save. Keeping edits applies only fields the human changed; it preserves newer, untouched access settings. Concurrent target conflicts retain current access and identify what needs review. Mutations are never automatically retried. A lost response, timeout, or post-write authentication denial leaves a non-secret pending intent until the outcome is checked. These intents survive dialog close and route remount within the live page, but **do not survive a full page refresh**. After refreshing during an unresolved change, inspect the key list/current metadata before issuing another action. A lost secret cannot be recovered; explicitly revoke or rotate the reviewed key.

## Non-UI provisioning

Use the loopback control origin from the product's human launch URL. Redeem a fresh human launch URL once to obtain an HttpOnly session cookie, or use the existing authenticated human session. This administration boundary intentionally requires human authentication; later API use does not require a browser session or active agent turn.

For command-line provisioning, use a private cookie jar and private output files (`umask 077`). Do not put cookies, launch codes or keys in shell history, source control, screenshots, chat or logs. Do not automatically retry mutating requests.

```sh
umask 077
# Supply CONTROL_ORIGIN and LAUNCH_URL from your local product, not a remote server.
# LAUNCH_URL is sensitive. Redeem without following its redirect.
curl --silent --show-error --cookie-jar ./channels.cookies \
  --output /dev/null "$LAUNCH_URL"

# Populate create-key.json with reviewed non-secret configuration below.
# Response includes the one-time secret: keep this file private.
curl --silent --show-error --cookie ./channels.cookies \
  --header 'Content-Type: application/json' \
  --data-binary @create-key.json \
  --output ./created-key.private.json \
  "$CONTROL_ORIGIN/local/workspaces/$WORKSPACE_ID/agent-credentials"
```

Example configuration (substitute actual public IDs and a fresh client-generated request ID):

```json
{
  "requestId": "client_generated_unique_request_id",
  "name": "Conversation foreman",
  "capabilities": ["conversation.inspect"],
  "scope": {
    "mode": "locked",
    "conversationId": "conversation_public_id",
    "includeThreads": true
  }
}
```

Generic scope instead uses `{ "mode": "generic", "grants": [{ "conversationId": "...", "includeThreads": false }] }`. Supply an explicit UTC ISO `expiresAt` to choose earlier expiry. An empty capabilities array disables operations without changing scope.

## Headless HTTP inspection (B5)

Run the local product without opening a browser, for example `minu-channels run /path/to/workspace --no-open --control-port 47411`. Existing product startup/recovery policy is unchanged; inspection itself never starts agents. Provision the human-authorized key once using the non-UI instructions above. The product still includes its normal local web server; a new UI-free deployment package is not part of this slice.

The supported API origin is the **loopback control origin**, normally `http://127.0.0.1:47411`, or the control origin in the human launch URL. It is not the web SPA port or the internal collaboration service. The existing status operation is:

`POST /api/agent/v1/conversation/inspect`

Supply `Authorization: Bearer <API key>` via the HTTP transport. No browser cookie, selected conversation, active model turn, agent participation or Runtime caller binding is required. Cookies and legacy service tokens do not authorize this endpoint. No key appears in the JSON request, query string or model-visible tool arguments.

Create `inspect.json` with `{ "conversationId": "known_permitted_public_id" }`. Keep a curl configuration file containing the authorization header private (`umask 077`, mode 0600), rather than placing the secret on the command line or in shell history:

```text
# agent-api.private.curl — substitute the one-time secret locally, never commit/share this file
header = "Authorization: Bearer <one-time-secret>"
header = "Content-Type: application/json"
```

```sh
curl --silent --show-error --config ./agent-api.private.curl \
  --data-binary @inspect.json --output ./inspection.private.json \
  "$CONTROL_ORIGIN/api/agent/v1/conversation/inspect"
```

The entire raw JSON body, including whitespace, is limited to 1 KiB; extra properties, query parameters, unsafe target selectors and duplicate authorization headers are rejected. Request body parsing shares the operation's eight-request admission limit and five-second deadline. Slow/incomplete bodies receive a bounded unavailable response and the connection is closed. The client disconnect signal prevents later result release; actual Runtime slots remain occupied until real settlement.

A success is a complete B4 snapshot, never a lifecycle/diagnostic response. Errors are fixed-code JSON: 400 invalid_request; 401 unauthenticated; indistinguishable 404 target_unavailable for absent/inaccessible/out-of-scope resources; 503 inspection_unavailable for overload/deadline/inspection failure. Other methods return 405, unsupported `/api/agent/...` operations return 404 unavailable. All responses are no-store. There is no HTTP MCP/tool-discovery endpoint; the local stdio adapter exposes these authorized operations, and knowing lifecycle/admin names grants nothing.

Production resource policy is the approved **current active Workspace human owner/admin inspection entitlement**, including nonparticipants. It is checked for the selected target and any parent in addition to B3 scope/capability checks. Current Channels has no separate private/restricted-thread ACL; if one is introduced, this resource-policy port must narrow access rather than let thread inclusion bypass it.

For reproducible Runtime-boundary author evidence, build Channels control, then run `MINU_RUNTIME_ROOT=/absolute/path/to/an/existing/built/runtime node scripts/smoke-agent-api.mjs`. This uses disposable credentials/SQLite, a real Runtime-owned worker and real status HTTP, with a controlled final Pi RPC harness (no installed Pi/model invoked). Output identifies the actual Runtime HEAD/dirty state and compiled Pi/core JavaScript digest, and compares the Channels Runtime pin. A pin mismatch is reported, never silently presented as pinned-source evidence. Genuine installed-harness/workflow acceptance and required CI/release gates remain Q2/integration work.

## Explicit Runtime root for source development (I1)

For source startup and integration checks, set `MINU_RUNTIME_ROOT` to one clean built checkout of the commit in `runtime-source.json`. Build that Runtime with its frozen dependencies before running Channels. Do not repoint shared Runtime links or downgrade access policy to make an older copy load.

```sh
# RUNTIME_ROOT is an absolute path to the separately built, clean pinned Runtime.
export MINU_RUNTIME_ROOT="$RUNTIME_ROOT"
pnpm exec tsc -b packages/control --pretty false
node --test packages/control/dist/test/local-runtimes.test.js
node scripts/smoke-agent-api.mjs
pnpm test
```

The app's loader honors this root too, not just the smoke script. Selection order is: explicit per-adapter module override, explicit `MINU_RUNTIME_ROOT`, packaged adapter, then the existing development sibling fallback. With an explicit root, a missing module or empty root fails clearly; it never silently borrows another checkout. Without an explicit root, existing packaged behavior is unchanged. The loader does not build/fetch Runtime or rewrite the pin automatically; the smoke reports the actual source/artifact identity for comparison.

## Message retrieval and search

The updated source API additionally accepts:

- `POST /api/agent/v1/conversation/messages/list`
- `POST /api/agent/v1/conversation/messages/search`

Both require explicit `conversation.read`, current human Workspace owner/admin authority and the same resource/parent/grant checks as inspection. Current local policy permits that owner/admin to read explicitly granted targets without participation; no separate restricted-thread ACL exists. The resource-policy port must narrow this entitlement if restricted resources are introduced. A direct thread grant returns thread messages only, and parent inclusion is opt-in. `conversation.read` does not imply `conversation.inspect`.

The installed v0.0.48 API has no content routes. An updated source server and adapter are required until these changes are released. Existing keys gain no capability automatically; an owner/admin must explicitly enable **Read messages**. Permissions are stored in the existing private key definition, with no collaboration schema migration.

Example list body:

```json
{ "conversationId": "conversation_public_id", "limit": 20 }
```

Search adds `query`, nonempty literal text up to 256 characters. Matching uses locale-independent JavaScript Unicode lowercase and substring inclusion, with no regex or SQL wildcard syntax. At most 50 source messages are examined in a search call; it does not silently treat a bounded window as complete history search.

Use at most one exclusive `beforeSequence` (older) or `afterSequence` (newer) cursor. Defaults start with recent history, and messages within a page are chronological. Send the returned `continuation` fields with the same target/query to continue; null means exhausted. `moreHistory` means history remains to examine, not that another match is guaranteed. An empty matching page can therefore have a continuation. `scannedMessages` reports how many messages were examined.

Page size is 1–20, default 20. A 512 KiB response bound can shorten a page without truncating or skipping a message. The read projection includes message/author IDs, sequence, addressing, full body, reply reference, creation time and attachment IDs. No attachment content URL/bytes, authored execution linkage, private configuration or Runtime status is included. Reading/searching never acknowledges a read cursor, posts a message or rewrites message content. With [editable pending messages](steering.md), returned pending revisions are sealed before release to agent tools because their bodies can enter Runtime context. A concurrent edit/admission conflict fails unavailable instead of releasing stale content. Canceled and converted steering content is excluded from these context pages; browser history reads retain their normal presentation semantics.

Inputs are strict JSON up to 4 KiB. The five-second budget includes parsing and final authority checks. At most four content operations and four actual source promises are outstanding; cancellation ends the caller's wait while a source slot remains occupied until its promise settles. Source queries use the existing indexed sequence pagination with bounded row counts, not an unbounded text scan.

Responses are no-store. Fixed errors are 400 `invalid_request`, 401 `unauthenticated`, indistinguishable 404 `target_unavailable`, and 503 `messages_unavailable`; no raw source/network errors are returned. Cookies/service tokens do not replace the bearer key. Rotation, expiry, principal changes and grant revocation are rechecked before content release. [Local MCP setup](local-mcp.md) uses these same operations and permissions.

## Administrative contract

All paths begin `/local/workspaces/:workspaceId/agent-credentials`. JSON requests reject extra fields; bodies are capped at 64 KiB. These are administrative bounds, not the inspection request's 1 KiB bound. Responses use `Cache-Control: no-store`.

| Method/path suffix | Input | Result |
| --- | --- | --- |
| GET `/` | none | `{ credentials: [...] }`, own keys only |
| POST `/` | `requestId`, `name`, `capabilities`, `scope`, optional `expiresAt` | 201 `{ credential, secret }` |
| GET `/:id` | none | `{ credential }` |
| PATCH `/:id` | `expectedRevision`, one or more of `name`, `capabilities`, `scope`, `expiresAt` | `{ credential }` |
| POST `/:id/rotate` | `expectedRevision` | `{ credential, secret }` |
| POST `/:id/revoke` | `expectedRevision` | `{ credential }` |

Collection paths have no trailing slash. Summaries include public ID, issuing principal/Workspace, creation request ID, name, grants, revision, secret generation, timestamps and optional revocation timestamp. Neither the verifier digest nor the raw secret appears in a summary. Errors contain only a fixed code: invalid request (400), authentication required (401), forbidden (403), unavailable target/credential (404), request/revision/inactive conflict (409), or administrative failure (503).

## Conflicts and uncertain outcomes

Every successful update/rotation/revocation increments the credential revision. Rotate/revoke are explicit actions, not DELETE. After a 409, re-read and review the current configuration; do not silently rebase. Rotation preserves the reviewed grants and expiry. Inspection's final authorization must reject a captured old secret generation/revision after any relevant change (B3).

Creation request IDs are unique per Workspace/principal. A repeated create returns 409 `request_already_recorded`, never a second secret or replay. If creation's response is lost, list keys and find that request ID; explicitly revoke the recorded key and issue a new reviewed request if the secret was lost. A different payload with the same request ID also conflicts.

If rotation's response is lost, read metadata and compare revision/generation with the attempted operation. A changed revision alone does not prove which competing change won: review current metadata. The old secret may already be invalid. Explicitly rotate again using the reviewed current revision, or revoke; never automatically replay rotation. Likewise resolve an uncertain update/revoke by reading metadata. Generic errors do not guarantee the mutation failed before persistence.

## Shared inspection authorization boundary (B3)

`AgentInspectionAuthorization` is the inspection-only operation boundary for adapters. It is not an HTTP route or tool registry. Adapters supply the transport secret, a strict `{ conversationId }` request, the read-only status projector, and a synchronous response-release callback. Model-selected principal IDs, role names, caller bindings and extra request fields are rejected. Legacy/custom public IDs remain opaque but must be safe single path selectors.

Each invocation authenticates the key, checks `conversation.inspect`, resolves current Workspace/human owner-admin entitlement, checks generic/locked grants against the current target and parent metadata, and evaluates a **required** `canInspectTarget` resource-policy port. Thread inclusion never overrides denial on either the parent or selected thread; direct thread grants do not authorize parents or siblings. There is no policy/discovery bypass flag or cross-request authorization cache. The port is not a new stored thread ACL; B5 production composition applies the owner/admin resource entitlement described above.

After the asynchronous read, the boundary repeats target/policy/principal checks, rejects changed parent linkage or roster revision, then authenticates again and compares credential revision and secret generation. Expiry is checked again immediately before synchronous release. Revocation/rotation invalidate admitted reads; scope/capability edits also invalidate an admitted revision. Principal authority is checked again after potentially slow resource-policy reads. These are current boundary checks, not an atomic transaction across separate services.

The release callback must serialize immediately; it must not await further work or expose the read result before authorization finishes. B4 owns the response allowlist and status projection. B5 passes the whole-request deadline/disconnect signal; B3 abort stops waiting and prevents late release, but does not claim that an underlying port's I/O was cancelled. B4 must retain real Runtime probe slots until those calls settle. B3 adds no production route, Runtime probes or lifecycle effects.

## Bounded status snapshot (B4)

`AgentStatusInspection` composes B3 authorization with the existing local-control state interpreter. B5 registers its production route. Its public snapshot is `{ version: 1, conversationId, sampledAt, participants }`; participant fields are only public identity ID, handle, optional display name, type, normalized membership status and applicable `{ state, lastVerifiedAt? }` runtime. Humans omit runtime; agents/services always have an explicit state. Current disabled members remain present, removed members do not reappear through orphan bindings. Diagnostics, capability flags, activity payloads, messages, configuration and private Runtime identifiers are never serialized.

Inspection calls the same state interpreter as the UI while omitting capability queries entirely. Its only Runtime I/O is read-only status; activity/start/work observations are existing process-local read methods. No start, resume, recovery, reconnect or other mutation is invoked. Individual failures, missing verification and malformed Runtime responses yield uncertain; an unavailable binding directory leaves the full roster uncertain rather than falsely unbound. Invalid/incomplete/duplicate-ID/over-128 rosters and over-128-KiB UTF-8 results fail unavailable, never truncate. `sampledAt` is assembly time; valid source `lastVerifiedAt` is retained unchanged, never replaced by that clock. No status response cache is introduced.

The five-second whole-operation deadline starts before authorization and includes roster/status work and final authorization. New/waiting status work stops at an absolute monotonic four-second cutoff, checked before every Runtime call even if timer callbacks are delayed, reserving up to one second for final authorization; authorization can still fail unavailable if it cannot finish by five seconds. Every actual status call has a two-second monotonic result deadline, including synchronous call time; overdue results remain uncertain even if promise completion beats delayed timeout delivery. Four worker loops process the bounded roster, but only four actual inspection Runtime calls may remain outstanding across all inspector instances in the process. Timed-out calls retain those slots until actual settlement; saturated probes return uncertain without queueing more Runtime work. This inspection cap does not retrofit unrelated legacy UI calls. Eight inspections may be active process-wide; further requests fail immediately without an unbounded queue.

The same disconnect/deadline signal reaches B3; no late result is released after abort. A complete roster can legitimately contain many uncertain states, including unattempted probes. B5 supplies the loopback HTTP route, 1-KiB raw request-body limit, concrete resource policy and disconnect wiring. The smoke script supplies controlled-harness real Runtime-boundary evidence; independent installed-harness/workflow acceptance remains Q2.

## Verification boundary

Use disposable databases and HTTP fixtures. B2 checks migration from 0028, persistence/reopen, human/admin authority, strict grants, digest-only storage, one-time delivery, conflicts and atomic rotation/revocation. Full inspection authorization, bounded Runtime status and independent integrated API/Runtime acceptance are separate B3–B5/Q2 evidence, not implied by credential tests.


## Delegated message-thread creation

`POST /api/agent/v1/conversation/threads/create` accepts exactly
`{conversationId, rootMessageId}`. It requires explicit `conversation.thread.create`,
a direct parent grant, current active human Workspace owner/admin authority and
active parent participation. The actor is derived from the key; caller-supplied
identity, role, binding, seed and title fields are rejected. Read/inspection grants
remain independent. New read/write permissions do not upgrade existing keys.

Returns only `{version: 1, conversationId, threadId}` with HTTP 200. The existing
one-thread-per-parent/root identity supplies durable retry recovery, including
human/API races and restarts. Existing threads retain their original background.
The operation uses normal public snapshot/inherited membership/lifecycle behavior,
posts no child message and starts no agents. The external agent receives attribution,
while the human principal authorizes the operation. Native agent-created focused
tasks use their separate workflow; their five-open-child rule does not apply here.

Input is at most 4 KiB, output at most 2 KiB, and the parsing/admission budget is
five seconds. At most four active requests and four actual source writes are
outstanding; abandoned calls retain source slots until settlement. Core creation
has an expiring admission and transactionally checks current Workspace, principal,
owner/admin role, participation, roster, root, depth and lifecycle on creation and
replay. Conversation migration 0015 retains the human authorizing identity and human/API source. Migration 0017 adds the external actor snapshot for new actions. Legacy attribution is preserved, including on replay; existing background and message-thread identity stay intact.

Credential validation immediately before write admission is the credential
linearization point. Rotation/revocation/grant edits before admission prevent it;
after admission, an accepted write may complete. Private credentials and
Conversations live in different databases; no cross-database atomic revocation
claim is made. A post-admission failure/disconnect/timeout can have an unknown
outcome. Retry exactly the same parent/root after restoring access; it returns
the original reference without duplicate threads. HTTP/MCP never automatically
retry writes. Do not change the root to recover an unknown outcome.

Errors before admission are fixed 400 invalid_request, 401 unauthenticated or
indistinguishable 404 target_unavailable. Post-admission source failures, overload
and deadlines use 503 thread_create_unavailable; raw errors are withheld. The same
Host/Origin, bearer-only, no-query and no-store rules apply. See [MCP thread
creation](local-mcp.md#message-thread-creation). Installed v0.0.48 has no such route;
use an isolated updated source server until a packaged update.

## Delegated routines

In **Workspace Settings → Integrations**, grant only the operations needed. All three permissions start off. Each request is a JSON POST with a bearer key and a directly granted, existing top-level `conversationId`. The human key owner must be an active owner/admin and a participant. The API never creates a Conversation, inherits thread access, or allows selection of a different owner. Native Manage Channels is not a routine grant.

| Path under `/api/agent/v1/routines/` | MCP tool | Permission | Operation |
| --- | --- | --- | --- |
| `list` | `routine_list` | `routine.read` | Owner’s definitions including instructions and expiry. Pass returned `after` for the next five. |
| `runs` | `routine_runs` | `routine.read` | Latest 50 attempts in the Conversation; optionally supply `routineId`. |
| `create` | `routine_create` | `routine.create` | Schedule a message or background task for one participating agent. Returns ID and revision. |
| `change` | `routine_change` | `routine.manage` | Supply `routineId` and `change` with current `expectedRevision`. Actions: `edit`, `turn_off`, `turn_on`, `run_now`, `delete`. |

**Write permissions can post prompts under your name and wake eligible agents.** Grant them only to a trusted integration. They do not require or imply read access. The integration's public name appears in the prompt, never the key label. This is delegated authority, not per-call human confirmation.

Choose `mode: "message"` for the default visible prompt. Use `mode: "background"` to run a task in the participating agent’s existing session with its usual tools and permissions. Crew keeps the instructions out of chat. Anyone with scoped `routine.read` access can still read them. Omit `mode` in an edit to keep the current delivery choice.

The scheduled agent can stop its own routine when it verifies the goal. Crew pauses only the matching revision after the final report is posted. This gives the agent no additional permission to delete history or modify other routines. The coordinating integration can also use `routine.manage` to turn off the schedule at any time.

This example creates a paused monitor. Substitute current IDs, a new UUID and appropriate Unix millisecond times.

```json
{
  "conversationId": "conversation_example", "agentIdentityId": "identity_example",
  "requestId": "b409a535-c28b-4a1e-b5c0-00365e7ef206",
  "name": "Progress", "kind": "prompt", "mode": "background",
  "instructions": "Report a new blocker or confirmation that the release shipped.",
  "firstDueAtMs": 1893456000000, "endsAtMs": 1893459600000,
  "rrule": "FREQ=MINUTELY;INTERVAL=15", "tzid": "UTC", "paused": true
}
```

For example, resume with `{"conversationId":"conversation_example","routineId":"<returned UUID>","change":{"action":"turn_on","expectedRevision":1}}`. Edit supplies a full `change.definition` (name, kind, instructions, firstDueAtMs, rrule, tzid); the destination is immutable. Omit `endsAtMs` to preserve it or use null to clear. Expiry blocks even manual and catch-up sends. Extending an ended routine leaves it off. See [schedule formats](plans/scheduled-routines/plan.md).

After verifying the goal, an authorized agent can stop monitoring with `routine_change` or POST to `/api/agent/v1/routines/change`. Use the current revision from `routine_list` and check the instructions still match the goal.

```json
{
  "conversationId": "conversation_example",
  "routineId": "<returned UUID>",
  "change": { "action": "turn_off", "expectedRevision": 2 }
}
```

Turning off preserves the run history. To remove both the routine and its history, use `delete` with the latest revision. Existing conversation messages stay in place. For `running`, check `routine_runs` again for the final outcome. A `quiet` run finished with no update. A `reported` run posted an update. Neither outcome proves that the underlying goal is complete.

Scheduled delivery checks the current grant of the integration that created, edited or enabled the schedule. Rotation preserves the integration. Revocation, credential expiry or loss of the required permission or target blocks the next send and turns the schedule off when detected. A human edit alone keeps the grant check; explicitly turning it on in the browser switches to human authorization. Run now uses the caller’s current authority without changing the schedule. It works while off, uses a separate UUID in `change.requestId`, and returns an outcome. `sent` means the conversation accepted the scheduled prompt.

Requests are limited to 128 KiB, responses to 512 KiB, with four concurrent operations and a five-second budget. Missing access or wrong target returns 404. Stale revisions, repeated UUIDs or incompatible state return 409. A failed response may follow a committed write. Inspect list/history or ask the owner before retrying. Never replace a request UUID to resolve uncertainty; duplicate protection lasts while the routine exists. An accepted message cannot be recalled.

## External-agent attribution

Credentials have a separate public **Agent name** for new external actions.
New threads identify the external agent and retain the human key owner as the
authorizing principal. Rotation preserves the external identity, and historical
threads are not rewritten. See [external-agent attribution](external-agent-attribution.md).
