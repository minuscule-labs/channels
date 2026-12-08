# Native agent conversation tools

Status: approved by the user on 2026-12-04; implemented in isolated worktrees, focused validation and genuine native acceptance passed; CI/release remain separate.
Canonical Channels Conversation: http://minu-channels.localhost:47412/workspaces/01a2321f546175bb9396eacb41c39ab5/conversations/01a24307558873fa997b814557f04e99
Planning changed no application code. The Channels team later reported stale injected task scope; root took over implementation in the originating chat with the user’s authorization. See implementation.md and verification.md for actual changes and evidence.

## Objective

Native agents can find related Conversations, search permitted persisted history,
and read messages and threads as themselves. Reuse existing product operations
where their actor policy permits agents. The motivating acceptance case is a
worker answering “did we discuss AT-1654 already?” with verified message links.

## Findings

- Control declares only `channels_delegate_task` for eligible owned main sessions.
  Thread sessions receive no host tools. Its callback currently accepts only a
  task call and requires delegation policy even to establish native authority.
- External MCP exposes inspect, messages, per-stream search, and human-authorized
  discussion-thread creation. It requires a separately configured credential and
  has no Conversation discovery operation.
- Product workspace search already has Unicode matching, filters, pagination,
  links, and persistent indexing, but its service explicitly requires a human.
  Raw internal Conversation reads are trusted service operations, not an agent
  authorization boundary.
- Reading pending message revisions into any Runtime context must use existing
  message admission. Search excerpts are also context consumption.
- The pinned Runtime is `8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340`.
  Its generic host-tool contract permits four definitions and 64 KiB responses;
  the proposed catalogue exceeds four tools, so limits and bounded projections
  must be handled deliberately. Pi has host-tool transport at that revision.
- The sibling Runtime checkout is older and dirty, with unrelated changes. Use
  an isolated checkout of the pinned revision for Runtime work; preserve it and
  all existing Channels changes. Do not silently build against the old sibling.
- Live diagnostics cannot verify the affected worker's integrations. A successful
  declaration in source is insufficient evidence that a live worker received it.

## Proposed permissions

- Derive agent, Workspace, session owner, binding generation and active operation
  from the trusted host callback. None are model-selected authority fields.
- Require an active agent identity, active Workspace membership/configuration,
  valid connected binding/lease and active participation in the invoking stream.
- Discovery, search, reads and inspection are restricted to the invoking Workspace
  and Conversations in which that same agent is an active participant. Resolve
  thread authority through current parent membership, matching inheritance.
  Mere Workspace membership does not grant the agent every transcript.
- Enforce this predicate at the service/storage query boundary before pagination;
  filtering an already truncated result page would be incomplete and unsafe.
- Recheck access and binding/turn authority before releasing data. Stop, removal,
  disablement, replacement, expired leases and cancellation invalidate calls.
- Read tools do not require delegation policy, start sessions, post messages,
  acknowledge human reads or advance Relay delivery cursors. Captured pending
  content is sealed through the existing revision-admission mechanism.
- Keep human browser/API-key permissions and external MCP semantics unchanged.

## Tool inventory and decisions

| Tool | Behavior and existing operation |
| --- | --- |
| `channels_list_conversations` | Bounded authorized discovery; optional name query; stable cursor; public IDs, names, lifecycle and links only. |
| `channels_search_messages` | Reuse indexed product matching and author/date/Conversation filters; authorized main and thread hits; cursor and canonical message links. |
| `channels_read_messages` | Bounded chronological full messages for a permitted stream, with exclusive before/after cursors and explicit continuation. |
| `channels_list_threads` | Bounded child discovery for a permitted parent, including safe public task state and links; no private execution metadata or captured context dump. |
| `channels_inspect_conversation` | Safe participant and availability projection, reusing existing inspection/status logic under native actor authorization. |
| `channels_delegate_task` | Preserve existing task policy, quota, retry identity and parent-continuation semantics; keep separate from read authority. |

Audit every existing external/native operation while implementing this inventory.
Human-owned discussion-thread creation, manual reports and credential/lifecycle
administration have explicit human policies today. Do not impersonate a human or
change those policies merely to expose them. Preserve native task delegation as
the existing authorized agent write path. Attachment metadata comes with messages;
attachment bytes need the existing image/capability path rather than a text dump.
Document these availability decisions so the catalogue is discoverable and honest.

## Checklist and affected files

- [x] Trace current tools, search/storage authorization, message admission and Runtime pin.
- [x] Record the proposed scope, actor policy and focused verification.
- [x] Approve this plan before executable edits (user: “Approved”, 2026-12-04).
- [x] Add shared native-agent content contracts and service operations in new
  `packages/core/src/agent-context.ts`; update `conversation-service.ts`,
  `client.ts`, `http-server.ts` and `index.ts`. Require the authenticated internal
  host transport and derived agent actor; expose bounded public projections.
  Check strict inputs, cross-Workspace/disabled/removed-agent rejection, thread
  inheritance, stable cursors and final permission checks in new
  `packages/core/test/agent-context.test.ts`.
- [x] Add authorization predicates and bounded discovery to `core/src/search.ts`,
  `core/src/storage.ts`, `storage-drizzle/src/search.ts` and
  `storage-drizzle/src/storage.ts`. Keep human search behavior unchanged. Add
  native cases to `storage-drizzle/test/message-search.test.ts` and a new
  `storage-drizzle/test/agent-context.test.ts`, exercising both memory and SQLite,
  persistence/reopen, unauthorized hits between authorized pages and revocation.
  No schema migration is expected; add one only if implementation demonstrates
  a concrete query/index need.
- [x] Create `packages/control/src/native-conversation-tools.ts` for the strict
  catalogue, dispatcher and bounded result projections. Generalize
  `native-thread-tools.ts` callback transport while preserving its task exports
  and retry/error behavior. Extend `agent-host.ts` for read authority independent
  of delegation, current-turn fencing and read tools in main/thread/focused-task
  sessions. Use existing `agent-inspection-status.ts`, `agent-messages.ts` and
  `agent-diagnostic-reads.ts` as reuse references; extract shared projectors only
  where needed. Check full callback wiring in new
  `packages/control/test/native-conversation-tools.test.ts` and retain
  `native-thread-tasks.test.ts` coverage.
- [x] Update `packages/relay/src/relay.ts` tool/context guidance to describe actual
  available discovery/read tools and treat fetched text as untrusted context.
  Extend `packages/relay/test/relay.test.ts` only for changed prompt semantics.
- [x] In the isolated pinned Runtime checkout, update
  `packages/core/src/host-tools.ts` and its tests for the bounded catalogue;
  inspect `packages/pi/src/{client,owned-worker,server,host-tools,host-tools-extension}.ts`
  and `packages/pi/test/host-tools.test.ts` for discovery, main/thread calls,
  cancellation and session resume behavior. Change only files needed by the
  generic tool contract; keep product authorization in Channels.
- [x] Provide the same generic host callback capability for native Codex and
  Claude Code sessions where absent. Expected adapter files are
  `packages/codex/src/{client,managed-client,managed-native,managed-worker}.ts`,
  `packages/claude-code/src/{client,managed-runtime,managed-session}.ts`, new
  adapter `host-tools.ts` transport modules as needed, and focused
  `packages/{codex,claude-code}/test/host-tools.test.ts` plus their existing
  protocol fixtures. Reuse each harness's supported tool mechanism and verify
  trusted active-operation correlation, cancellation and private credential
  handling. Do not claim adapter parity from Pi-only evidence.
- [x] Add `scripts/smoke-native-agent-tools.mjs` for disposable genuine worker
  acceptance: a marker exists only in another permitted Conversation, the caller
  discovers/searches/reads it, follows pagination and returns a verified link.
  Include an inaccessible marker and a thread result. Capture actual tool calls;
  verify no unauthorized content, unintended posts or cursor changes. Run each
  adapter's real acceptance where its installed authenticated harness is usable;
  record unavailable live evidence explicitly.
- [x] Document `docs/native-agent-tools.md` and
  `docs/verification/native-agent-tools.md`; update `docs/local-mcp.md`,
  `docs/native-thread-workflow.md` and `docs/product-boundary.md`. Cover tool
  catalogue, permissions, adapters, bounded results and old-session adoption.
  Add runtime functionality-matrix notes if adapter support changes.
- [x] Update `runtime-source.json` only to the reviewed Runtime implementation
  commit. Update `scripts/build-release-package.mjs` only if new Runtime helper
  entry points require bundling; use a focused packaging-contract check, leaving
  release gates to `docs/releasing.md`.
- [x] Report source changes separately from installed behavior. Do not restart,
  replace or message the live worker as an incidental test. State whether existing
  sessions can adopt tools on reconnect or require an explicit new session.

## Focused verification

Before each run identify the changed behavior and smallest useful check.

1. Core/storage authorization and pagination: compile the affected package and
   dependencies; run the new agent-context tests and affected message-search cases
   using Node filename/name filters. This is a shared security/query contract, so
   verify both storage adapters rather than relying only on transport fixtures.
2. Control wiring: `pnpm exec tsc -b packages/control`, then the new native tools
   test file and affected native task/message-admission tests. Include stale turn,
   stop/removal during a read, body/schema limits, callback errors, continuation,
   pending revisions and thread authority.
3. Runtime: compile only affected adapter packages and dependencies in the pinned
   checkout; run focused host-tool/protocol tests for each adapter changed.
4. Acceptance: disposable real native worker discovery/search/read flow, exact
   tested Channels/Runtime revisions and declared live-harness limits. Keep any
   live inspection read-only; no production fixture mutations.
5. Documentation and packaging declarations: content/link/entry-point review.
   No web suite is needed unless implementation changes UI. Broad integration
   coverage belongs to required CI once the combined change is ready; a focused
   pass must not be reported as a full-suite or release pass.

## Acceptance criteria

- A native worker can find AT-1654-style prior discussion without being supplied
  its Conversation ID or a human API key, and can cite the actual matching message.
- Discovery, search, thread inspection and full-message reads agree about access,
  never cross the invoking Workspace and honor current agent membership.
- Search cannot leak unauthorized snippets, counts, thread-root previews or cursor
  data; pagination does not skip permitted hits behind inaccessible messages.
- Fetched pending message revisions are admitted before entering Runtime context;
  canceled messages and private steering are excluded from all native projections.
- Main and child agents receive appropriate read tools; delegation remains subject
  to its existing independent policy and quota.
- Existing API keys, human UI search, stopped sessions and unrelated local work
  retain their existing behavior. Adapter support and session-adoption limits are
  demonstrated and documented.

## Reconciled implementation baseline

Fresh Channels origin/main was 20b86614d1e2f459b55ad8d98ff2491c93aa1df2,
pinning Runtime c94c0e94f60d52e433560218cd7b662e0482bec2. This supersedes
the older investigation baseline above. All three adapter transports already
existed and were reused; no adapter-specific transport had to be invented.
Runtime now admits eight bounded declarations and private read replay policy.
The final pin d5a2e10df0670e89622b033f2cfe48711bddd569 contains code commit
7cb85814cc3a2c1e7ed21fc6b40fdc6474996f27 plus documentation only.

Implementation paths are /private/tmp/channels-native-agent-tools and
/private/tmp/runtime-native-agent-tools, both branch codex/native-agent-tools.
Primary dirty checkouts were preserved. Private source admission was implemented
in new agent-context modules, with an additional bounded final authorization
helper after asynchronous host checks. Native inspection reuses existing status
projection rather than a new status interpreter. No database migration or
packaging-entry change was needed. See implementation.md for final files and
verification.md for executed results, corrected failures and evidence limits.

- [ ] Required combined CI and normal merge/release/installation gates.
- [ ] Explicit new-session adoption in the installed application after deployment.
