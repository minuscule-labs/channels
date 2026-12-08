# Native agent tools — independent static preflight

Reviewer: identity_11902c7a924e4bff84727ee3ce391d75. Date: 2026-12-04.

This is reviewer analysis of existing committed contracts, not author evidence,
test acceptance, or review approval of an implementation. No application source,
tests, dependency files, build artifacts, installed service, or production
transcripts were modified or accessed. Only this task review evidence was written.

## Exact sources and limits

- Approved plan read from `/Users/davidkennedy/Workspaces/minuscule-labs/channels/docs/plans/native-agent-tools/plan.md`.
- Channels source reviewed through `git show` / `git grep` at
  `20b86614d1e2f459b55ad8d98ff2491c93aa1df2`, the locally available `origin/main`
  ref. Ref remained unchanged at the end of source inspection. Reviewer did not
  fetch; Builder must establish fresh upstream state before choosing its base.
- That Channels revision pins Runtime
  `c94c0e94f60d52e433560218cd7b662e0482bec2`; Runtime source was read directly
  from this commit, never from the dirty sibling working files.
- Primary Channels HEAD is `aec1e445afa898d8ff3e9247f6647e15608a5b52`;
  primary Runtime HEAD is `b635afc09060be40db3d23a54d865bd972822f3e`.
  Neither is the review baseline. Existing dirty/untracked work was preserved.
- Read the supplied AGENTS.md, local required MinuCrew spec/hosted planning
  documents, and native plan. No hosted/naming work or Notes updates performed.
- Exact tested revision: none. Builds, tests, live workers, installed binaries,
  and CI were not executed. Future exact-target implementation review remains open.

## Corrections and implementation blockers

These are concrete reuse hazards in the approved design's baseline. They are not
claims that unsubmitted Builder code already contains these defects.

### 1. Native search needs its own authorization and visibility predicate before LIMIT

Evidence (Channels): `packages/core/src/conversation-service.ts:284-312` requires
an active human, then requests `size + 1` results and projects them. The storage
query contract in `packages/core/src/search.ts:60-65` has no native actor/access
predicate. SQLite `packages/storage-drizzle/src/search.ts:40-56` filters Workspace,
optional Conversation/author/date/terms/boundary, then LIMIT; it does not enforce
agent participation or exclude canceled/steering messages. Memory
`packages/core/src/storage.ts:379-400` likewise collects all Workspace matches and
then slices. `participantId` is an AUTHOR filter, not the invoking agent principal.

Correction: introduce an explicit internally derived native actor query contract;
apply current parent participation and native message visibility before ordering,
lookahead, LIMIT, continuation and counts in both adapters. Validate child and
parent Workspace relation. Do not relax human search or reinterpret its author
filter. Cursor parsing/fingerprints are mismatch checks, not authorization.

Required later evidence: inaccessible matches ahead of and between permitted hits;
only inaccessible matches; canceled/steering matches at page boundaries; stale
cursor after removal; thread access lost through parent roster; cross-Workspace
selectors. Verify permitted pages remain complete without leaking denied counts,
snippets, names, roots or cursor positions.

### 2. Search hits currently lose the revisions needed for admission, including root previews

Evidence (Channels): `packages/core/src/search.ts:29-44` carries body and
threadPreview but no delivery kind/state/revision or root revision. SQLite
`packages/storage-drizzle/src/search.ts:40-46,57-63` obtains root.body directly;
memory `packages/core/src/storage.ts:385-396` does likewise and can fall back to
the captured thread context. Existing bounded full reads explicitly admit the
selected pending revisions in `packages/control/src/agent-messages.ts:107-118`.
Admission compares exact revisions and rejects canceled/converted data in
`packages/core/src/storage.ts:222-228` and
`packages/storage-drizzle/src/storage.ts:212-230`.

Correction: retain a private read set for every returned content fragment and
admit its exact persisted revision before releasing the projection. A reply hit
with a root preview consumes two messages, potentially in two streams; admitting
only the reply is insufficient. Re-reading a current revision after fetching old
body text cannot validate the old text. Either omit root text from native results
or include it in the same admission discipline. Hide these bookkeeping fields
from public projections. Preserve existing human search behavior.

Required later evidence: edit/cancel/convert a pending hit or root between indexed
selection and admission; withhold/reconstruct the stale page. Check full reads,
snippets, thread listings and any content-derived previews. Admission seals
revisions; it must not advance Relay or human read cursors.

### 3. Runtime replay caching can bypass fresh read authorization

Evidence (Runtime): `packages/core/src/host-tool-invoker.ts:25-45` returns the
retained Promise for the same execution/callId/arguments at line 34 without
invoking the host again. Target reconfiguration clears the cache at lines 17-23;
Conversation membership/configuration changes are not inputs to that cache.
`packages/core/test/host-tool-invoker.test.ts:30-41` explicitly expects one HTTP
call across repeated invocation. Codex checks execution identity after replay in
`packages/codex/src/client.ts:315-327`, but not current product resource access.
Claude uses the same invoker (`packages/claude-code/src/host-tools.ts:41-53`).

Correction: define read-tool replay semantics explicitly. New read payload releases
must still receive current host authorization, for example through generic replay
policy plus host revalidation, or reliable access-change invalidation. Preserve
delegation's existing requestId/idempotency behavior. This concerns a new release
of a cached response; it does not claim already delivered context can be erased.

Required later evidence: retain one execution and callback target, complete a
permitted read, remove target membership/disable configuration, then redeliver the
same native call identity; no newly released read result. Cover pending duplicates,
changed arguments, cancellation and legitimate delegation replay separately.

### 4. Separate native read authority from task eligibility, and repeat the whole fence

Evidence (Channels): `packages/control/src/agent-host.ts:1975-1996` derives a
binding/operation scope but also rejects every thread and every parent whose
agentTaskPolicy is not allowed. Launch/activation at lines 963,978 and attachment
at lines 3121-3139 likewise select only main task-tool sessions. Its final binding
read at lines 1994-1996 repeats fewer checks than its initial read: runtime owner,
lease owner and lease expiry are not repeated. External authorization at
`packages/control/src/agent-conversation-authorization.ts:66-93` uses a human
administrator credential/grant, so it cannot serve as native identity authority.

Correction: use the trusted binding/session/active-operation scope for native reads
without the delegation policy or main-only restriction. Resolve invoking and target
thread participation through their current parent. Keep task checks in the task
branch. Immediately before serialization, repeat current binding generation,
session/owner/lease, active operation, Workspace, identity, membership,
configuration and target access checks; do not rely on captured records alone.
The internal HTTP service token authenticates transport, not model-selected actor
fields (`packages/core/src/http-server.ts:220-236`).

Required later evidence: read succeeds with delegation disabled; delegation still
fails; genuine main/thread/focused calls; stop/removal/disablement/replacement or
lease loss during delayed query/admission/status; stale operation and aborted
callback. Runtime operation identity must remain adapter-derived, never arguments.

### 5. Existing thread metadata is not a bounded safe native result

Evidence (Channels): `packages/core/src/types.ts:199-207,262-275` puts captured
message context on ConversationMetadata.thread. Both metadata implementations
retain this object (`packages/core/src/storage.ts:785-798`;
`packages/storage-drizzle/src/storage.ts:934-951`). SQLite listThreadSummaries
projects threadMetadata too (`packages/storage-drizzle/src/storage.ts:886-909`).
The existing inspector instead allowlists public participant/status fields in
`packages/control/src/agent-inspection-status.ts:48-57,113-126`.

Correction: explicitly construct native discovery/thread/inspection results;
never spread whole metadata, thread origin, bindings, configuration or diagnostic
records. Return only authorized public task state/IDs/links. Captured context,
private status reasons, filesystem/session identities and credentials must stay
out. Apply bounds in the query rather than materializing all Workspace metadata
and trimming it afterwards.

Required later evidence: sentinel secrets/private fields and large captured
contexts are absent from all native results and errors; unavailable probes show
uncertainty, not fabricated stopped/unbound state; bounded thread pagination.

### 6. Reconcile current adapter support and immutable session declarations

Evidence (Runtime): the current pin already has Pi transport
(`packages/pi/src/host-tools.ts:29-81`), Codex dynamic tools and turn correlation
(`packages/codex/src/client.ts:272-274,315-327`), and a Claude SDK MCP server with
observed native tool identities (`packages/claude-code/src/host-tools.ts:17-77`).
It also already contains each adapter's host-tools.test.ts. The approved plan's
Pi-only transport finding predates this pin; absence of codex/src/host-tools.ts
does not mean Codex lacks the capability.

Still-required changes: Runtime `packages/core/src/host-tools.ts:17-18,40-54`
allows four definitions, below the six-tool inventory. Preserve explicit declaration
and response byte limits. Existing full-read/inspection response bounds exceed
Runtime's 65,536-byte wire cap, so reuse requires native-specific serialized-byte
budgets, including JSON escaping and envelopes, and deliberate oversized-item
behavior. A raw body cap alone is insufficient.

Session adoption: Channels stores task tool version on activation and checks it
on attach (`packages/control/src/agent-host.ts:978,3122-3125`); the existing
transport returns refresh-required for old declarations
(`packages/control/src/native-thread-tools.ts:5-6,58-60`). Codex declares dynamic
tools only for new native threads, not thread/resume
(`packages/codex/src/client.ts:270-274`). Reconnecting/configuring a callback alone
does not prove that old native sessions acquired the new catalogue. Version the
full catalogue and retain an explicit new-session/adoption path without replacing
live workers automatically. Preserve Claude version/deadline constraints.

Required later evidence: focused protocol checks per adapter; cold resume and old
activation behavior; six-definition validation; exact serialized size/escaping;
genuine disposable worker calls for each claimed live harness. Source transport
presence and inspected test declarations are not independently executed parity.

## Handoff

Builder should incorporate these corrections while reconciling the approved plan
against fresh upstream and its selected Runtime pin. Foreman should supply immutable
Channels and Runtime implementation commits plus any dirty diff and artifact
ownership handoff before final review/independent verification. This preflight
neither blocks authorized read-only investigation nor approves an unseen change.
