# MinuCrew implementation plan: shared workspaces and connected agents

Status: hosted-pilot delivery in progress. The first milestone integrates on `codex/crew-hosted-pilot` in the dedicated worktree; see [the delivery workflow](../crew-hosted-pilot/plan.md). Naming is merged to main; MC-05 through MC-07 are accepted on pilot integration after required CI. Shared-agent execution grants, runnable hosted composition and recovery remain pending. This plan is the roadmap, not a claim that hosted functionality is shipped. Canonical requirements remain [the MinuCrew specification](../../minucrew-spec.md).

## Specification checklist and delivery dependencies

- [x] Define MinuCrew's purpose as a shared environment for agent-assisted work, with rich UI and optional external entry points rather than general messaging replacement.
- [x] Specify one collaboration authority per workspace, authority-scoped accounts/libraries, multiple execution locations and optional local/hosted client connections.
- [x] Specify generic work submission, scoped message writes, results/events, follow-up and escalation with distinct requester/integration/host identities.
- [x] Describe a Slack-style connector using public operations only, personal/shared bindings, authorized intake and controlled engineering escalation.
- [x] Specify multi-agent parent/child work, explicit routing and capability limits without claiming current cross-harness parity.
- [x] Scope the MinuCrew rename with a compatible CLI alias and preserved installed storage/service/distribution/wire identities.
- [x] Land the independent MinuCrew/Conversations naming slice in main (PR #142).
- [ ] Complete the Phase 1 public account/resource boundary and same-server pilot through scoped PRs into the hosted-pilot integration branch, then one milestone PR to main.
- [ ] After Phase 1, deliver the generic work API/events (Phase 4 foundation) and the first remote Runtime host (Phase 2) as independently reviewable work. Phase numbers below identify work areas, not a requirement to delay all external integrations until three-host support is complete.
- [ ] Use the first real consumer to validate the generic integration contract, then combine supported remote agents and delegation for the three-person pilot.

## Naming slice — MinuCrew

- [x] Change user-facing branding to MinuCrew in web title/welcome/loading surfaces, CLI/service human messages and maintained product documentation. Preserve historical verification/commit references.
- [x] Standardize MinuCrew work discussion labels to Conversation/Conversations across navigation, creation, settings, empty states and accessible text. Keep external Slack channel terminology accurate and preserve existing routes/broadcast aliases.
- [ ] Track optional `conv_` IDs separately: generate the short prefix only for new resources after explicit compatibility tests; retain existing `conversation_`, `channel_` and otherwise supported legacy identifiers without database key rewrites. Inspect `packages/core/src/ids.ts` and ID/URL/storage/API/MCP consumers; the prefix is beyond a UI-only rename.
- [ ] Add preferred `minu-crew` command as an alias of the same product entry/state/lock; retain `minu-channels`. Preserve the installed distribution package/artifact identity for this first slice.
- [ ] Preserve data roots, service registration, local hostname, existing browser/session keys, API/MCP identifiers, key formats and environment variables initially. Do not automatically move files or start a new empty installation. Any later alias/migration needs explicit precedence and conflict handling.
- [ ] Review npm/artifact/installer/updater identity together before a later distribution rename; repository/internal package renaming is a separate choice.
- [ ] Verify both command names use the same selected data directory and service, old-install open/update behavior still works, human-facing branding is consistent and focused UI/CLI/service/updater checks pass. Required packaging evidence belongs at the release gate.

## Decision

Build one authoritative shared Channels installation first, initially with its Runtime workers on the same server. Add connected execution hosts and external-service adapters to that shared installation in subsequent slices. Hosting the existing application and building the shared collaboration experience are successive steps toward the same product.

People sign into the shared installation from a browser. A Channels client may also open its local workspaces and connected hosted workspaces. Each workspace has one authoritative Channels service/store; connecting an execution computer never imports or synchronizes its local Channels database. A desktop-style client shell is optional packaging and does not change this ownership model.

exe.dev is the initial pilot deployment target, subject to proving the actual packaged application, installed harnesses, streaming, persistence and recovery there. Keep application accounts and authorization in Channels. Provider access controls can be additional ingress protection. Provider administration access is separate from permission to use Channels.

## Client, workspace and account model — refinement from discussion

One client can show **Local / Personal** and **Hosted / Team** workspaces together. A workspace selects its collaboration authority, not the physical location of its agents:

| Workspace | Authoritative conversation/configuration storage | Eligible agents |
| --- | --- | --- |
| Local | Local Channels service and its local database/attachments | Explicitly enrolled local hosts, remote/cloud hosts and permitted external services |
| Hosted | Hosted Channels service with its server-local database or a compatible hosted database provider | The same agent connection types, explicitly enrolled/granted to this workspace |

A service may store multiple workspaces in one database with workspace/resource enforcement; this model does not require a database per workspace. Clients use the authorized application API, never database credentials or direct SQL access.

The connection types share authorization and delivery semantics across local and hosted authorities. Their network routes still need to work: a remote connector must be able to reach the local authority through an approved private route or authenticated tunnel/broker. Connecting a client to a hosted workspace does not make the local workspace internet-reachable. Prove remote hosts against the hosted authority first; remote access to a local authority can follow without a second execution protocol.

### Conversation updates and local caching

Hosted conversation writes go to their hosted authority; local conversation writes go to their local authority. A local client can cache hosted results for display, but it does not maintain another independently writable collaboration database for that hosted workspace.

- [ ] Use authorized event streams/cursors for live updates, reconnect and catch-up; reload authoritative state if the cursor is outside retention.
- [ ] Retain existing confirmed/unconfirmed write handling. A timeout does not prove the write failed; use operation IDs and reconciliation rather than blind resend.
- [ ] For the first client connection slice, permit cached hosted reads only under an explicit retention policy, show unavailable/disconnected state honestly, and require a live authorized connection for new writes. Offline editing and queued cross-device writes are deferred.
- [ ] Scope cached data and connection state by stable service identity, workspace and authenticated account. Drop/withhold private state on logout or observed authority loss; do not claim to recall data already retained by an offline device.

This is client-to-server refresh/caching, not a local/hosted database merge. Explicitly moving/importing a local workspace into a hosted authority remains a separate workflow.

### What account-wide setup means

| Scope | Owns | Portability rule |
| --- | --- | --- |
| Client/device | Saved connections, selected workspace, local UI preferences | Device state; credentials remain private and specific to the connection |
| Personal account library | Agent templates, reusable skills and workspace presets | Private to that account on its authority; explicit copy/export/import across authorities initially |
| Workspace | Membership, shared skills, agent configurations, conversation access, execution assignments and integration grants | Shared workspace policy; copying a template does not copy permissions or join a host |
| Execution host | Installed harnesses, provider logins/API keys, repositories, native sessions and execution policy | Stays on the host; independently granted to each workspace |

Current account-library ownership is `ownerIdentityId` in the local restricted store (`packages/relay/src/account-library.ts`). Existing templates already create separate workspace agents, and selected account skills retain immutable launch snapshots. Preserve those same-authority behaviors. Account-wide currently means the authenticated human's library in that installation; it is not already a globally synchronized account service.

- [ ] Model a connection as trusted service identity plus authenticated account, with endpoint URLs as routes. Namespace workspace, identity, library, query/cache and pending-operation keys by that authority/account. Identical IDs or account emails on two services do not merge them.
- [ ] Introduce a connection-scoped API/client context. Current `packages/web/src/lib/api.ts` exports singleton clients and account-library query keys assume one local identity; changing the selected workspace must not reuse a foreign connection's requests, streams, permissions, cached content or late mutation results.
- [ ] Keep separate account sessions per authority. One client can sign into local and hosted services without requiring global account federation for the pilot.
- [ ] Initially reuse a personal template/skill across authorities through an explicit reviewed copy/import with source provenance and complete dependency handling. Do not leave foreign account-skill IDs in a destination configuration. Destination policy and adapter/model availability are revalidated; no credentials, running sessions or host grants are copied.
- [ ] Keep team-published skills/configuration usable under workspace ownership when their contributor leaves. Do not automatically publish a private account library or silently convert existing private references into shared assets.
- [ ] Give each workspace independent agent configuration and session bindings. Reusing one host or personal template across two workspaces needs separate grants and isolated session/context bindings; it must not mix transcripts or let one workspace control the other's worker.

Acceptance for the client/account slice: one client opens a local and a hosted workspace with intentionally colliding fixture IDs; switching/logging out cannot leak history, account-library data, credentials, pending writes or late responses. New hosted conversation updates appear in two clients and survive reconnect. A cross-authority template copy preserves reviewed content while replacing foreign references and omitting host secrets/permissions. A shared workspace skill survives contributor removal according to workspace policy.

Sequence this foundation with Phase 1: establish authority-scoped API/auth/cache contracts before making a global client/sync service. Deliver the shared-server browser pilot first, then the minimal local/hosted workspace switcher using that contract. A central portable-account library, automatic library sync and a native desktop wrapper are later choices.

## Intended product

```mermaid
flowchart TB
  People[Three people using Channels] --> Shared[Shared Channels service]
  Shared --> State[Accounts, membership, conversations, attachments and delivery state]
  Server[Server execution host] -->|Authenticated host connection| Shared
  David[David's execution host] -->|Outbound authenticated connection| Shared
  Coworker[Co-worker execution host] -->|Outbound authenticated connection| Shared
  Third[Third execution host] -->|Outbound authenticated connection| Shared
  Server --> Hosted[Installed harnesses and Runtime workers]
  David --> Codex[Codex through Runtime]
  Coworker --> Claude[Claude through Runtime]
  Third --> Other[Supported harness with chosen model]
  External[External agent service] <-->|Scoped API or service adapter| Shared
```

These are logical boundaries, not a requirement for separate services or VMs. In the first pilot, Channels and its server execution host are co-located; the authenticated remote-host transport arrives later.

### Agent connection types

| Type | Execution and private state | Channels connection | Expected control |
| --- | --- | --- | --- |
| Server-hosted Runtime agent | Shared server or separate cloud execution host | Existing Runtime ports, then the shared host contract | Advertised Runtime capabilities |
| Personal Runtime agent | Owner's computer; native credentials and checkouts stay there | Outbound host connector with explicit workspace/agent assignment | Advertised capabilities plus host-owner execution grant |
| External service agent | Service-owned environment | Scoped Channels API/MCP where the service can call tools, or a service-specific adapter | Message exchange first; lifecycle controls only where actually supported |

An external service needs a usable authenticated interface or tool integration. It does not automatically support Channels because it calls itself an agent. API/MCP access does not imply Runtime ownership. A service adapter may receive callbacks, consume events, or invoke a service API according to that service's contract.

All types use stable public agent identities, explicit conversation participation, addressed delivery and attributed replies. Connection credentials identify a host/integration and do not permit arbitrary choice of message author. No special foreman role or client is introduced.

### Harness and model distinction

Channels currently selects Pi, Codex and Claude Code adapters in `packages/control/src/local-runtimes.ts`. Verify the pinned Runtime artifact and native harness on the chosen OS before claiming hosted compatibility. A Gemini model through a supported harness and the Gemini CLI are different integration requests. Discovery must confirm the former; the latter requires its own adapter/acceptance if not supported. Do not make three-harness parity or native Gemini CLI support a prerequisite for the first shared-server pilot.

## Current foundations and gaps

- [x] Inspect the current shared Runtime port in `packages/relay/src/relay.ts` and lifecycle integration in `packages/control/src/agent-host.ts`.
- [x] Confirm local browser sessions in `packages/control/src/session.ts` bind to a single `currentHumanIdentityId`; this is not a multiuser account/session implementation.
- [x] Confirm the web composition in `packages/control/src/local-web-server.ts` is a loopback composition with internal-service proxying, not a ready public account boundary.
- [x] Confirm the external API/MCP currently provides inspection, scoped message reads/search and thread creation; external message posting and hosted access remain missing.
- [x] Confirm current `local-runtimes.ts` deliberately gives installed local agents full native access. A shared-server or personal-host grant must explicitly account for this; selecting a working directory does not provide filesystem isolation.
- [x] Review the earlier hosted design and plan in the separate `mcp-local-hosted` checkout. Reuse its principal/resource policy, outbound connection, revocation and uncertain-delivery principles; this plan narrows the delivery order around the requested small-team pilot.

Do not turn on a public reverse proxy over the existing local owner session or expose the internal collaboration service token to clients. The old local-login work is reference material, not a ready multiuser patch; reconcile against current source and migration history before reuse.

## Phase 1 — Shared hosted application with server-local agents

This is the first implementation milestone. Complete it before building a remote connector or expanding hosted MCP.

- [x] Resolve an authenticated Channels account to its stable human identity on every request. Bind authorship on the server rather than trusting identity fields supplied by clients.
- [x] Implement sign-in/out, durable sessions, owner bootstrap, expiring single-use invitations and member removal. Start with owner-shared invitation links; outbound invitation email is not a dependency. Keep the identity-provider boundary replaceable. Reuse reviewed local-login work where appropriate without importing its singleton-user assumptions.
- [ ] Start with one team workspace and explicit owner/admin/member permissions. Members can read/join the team's approved conversations, post and address shared agents; owner/admin manage membership and shared configuration. Keep execution administration separate from ordinary conversation access.
- [ ] Make sharing a runnable agent an explicit grant of access to that agent's configured tools. The first pilot is for a trusted team using a dedicated service OS account. Do not claim member-level filesystem isolation from a shared full-access worker. A later need for stronger execution isolation requires separate OS/container/sandbox boundaries.
- [x] Create a closed hosted HTTP composition with trusted principal propagation and current resource checks. Cover reads/writes, search, streams, attachments, identity discovery, settings and lifecycle operations; deny internal/legacy bypass routes. Revalidate long-lived streams and pending operations when membership changes.
- [ ] Preserve the standalone local composition and its current launch/session flow. Select local versus hosted composition explicitly.
- [ ] Establish authority/account/workspace-scoped client contracts and preserve current account-library semantics as described above. Follow the shared browser pilot with a minimal local/hosted workspace switcher; hosted conversation state remains server-authoritative.
- [ ] Use one application writer and durable local SQL/attachment storage initially, subject to transaction, restart and backup/restore acceptance. Do not require a new database vendor or multiple application replicas for this pilot.
- [ ] Run Channels and an existing supported Runtime adapter together on the pilot server, using installed/authenticated harnesses and server-local checkouts. Browser closure must not stop the background service.
- [ ] Keep operation logs redacted and correlated with public work IDs; expose safe agent/work status to members and host diagnostics to authorized operators. Back up collaboration state, required control state and attachments consistently; distinguish provider snapshots from a tested application restore.
- [ ] Document installation, persistent paths, service supervision, TLS/proxy configuration, streamed response behavior, update/restart procedure and recovery. Deployment is a separate concrete action after the application changes are reviewable.

Acceptance:

- [ ] Two independently signed-in people see the same conversation, retain distinct authorship, address one shared agent and receive one attributed result.
- [ ] A member cannot impersonate another human, administer credentials/hosts, or select an arbitrary execution folder. An unrelated account cannot access workspace content, attachments or events. Use a second workspace in fixtures even though the pilot UI starts with one.
- [ ] Removing membership blocks subsequent requests and stream delivery. Test representative authorization loss during in-flight work without falsely claiming that an already-started tool side effect was undone.
- [ ] Restart the hosted application and restore a disposable backup; history, identities and authorized attachment bytes survive. Reconcile known work without blindly repeating uncertain turns.
- [ ] Complete one genuine installed-harness task on the exact pilot platform. Closing both clients leaves the service running. A third user can join through the same invitation flow.

## Phase 2 — One remote execution host

- [ ] Introduce a host execution boundary around existing Runtime/lifecycle operations. The server-local host and a remote host share operation semantics; Runtime itself remains a local harness abstraction.
- [ ] Add stable host identity, device-key-bound enrollment, short-lived one-use approval, rotating scoped credentials, last-seen state and revocation. A label or pairing code alone does not prove host identity.
- [ ] Connect outbound over authenticated HTTPS/WebSocket. Reuse existing transport infrastructure if suitable; do not require inbound SSH or an exposed Runtime worker endpoint on a member's computer.
- [ ] Require workspace administrator approval of the agent assignment and host-owner approval of execution policy. Personal-host participation does not give other members general machine administration. Host-local approved roots constrain configuration admission; they are not a substitute for native process isolation.
- [ ] Persist delivery intent, claims and result commits. Use stable delivery/turn IDs, connection/assignment generations and bounded leases. Notifications wake delivery; durable state is authoritative.
- [ ] Resume from a durable cursor after reconnect. Receipt, turn admission and result commit remain separate. Reject duplicate/stale commits; reconcile Runtime state after an uncertain dispatch instead of moving or rerunning work automatically.
- [ ] Expose sanitized host/agent availability, assigned host and work state. Keep public conversation history distinct from host-private transcripts, credentials and filesystem paths.
- [ ] Verify existing native tool callbacks/delegation across the remote boundary where advertised, or explicitly mark them unavailable. Do not assume message delivery alone proves all local features work remotely.

Acceptance:

- [ ] One person uses a browser to address an agent on another machine and sees its attributed result and safe activity.
- [ ] Sleeping/disconnecting that machine leaves history and new human messages available. Unstarted assigned work waits; uncertain running work is shown truthfully.
- [ ] Disconnect before receipt, after admission and around result commit; verify deduplication, stale-generation rejection and absence of blind tool replay.
- [ ] Revoke the host while connected and disconnected; reject new work and late revoked commits. A confirmed stop is reported only with evidence from the host.

## Phase 3 — Three people, three personal agents, plus hosted agents

- [ ] Generalize the accepted remote-host slice to multiple concurrently connected hosts and agents with explicit assignments. Retain one Channels conversation authority.
- [ ] Add workspace Execution hosts management and a host-owner view for personal assignments/revocation. Surface supported actions from live/verified capabilities rather than guessing parity.
- [ ] Put three humans and three independently hosted agents in one conversation. Add a server-hosted agent to that same conversation without a different collaboration model.
- [ ] Preserve existing addressing/wake policy. Joining a channel does not make every agent answer every message; avoid uncontrolled agent response loops. Shared context is authorized conversation context, not access to everyone's machine state.
- [ ] Keep work attached to its assigned host/session. Sharing a repository name does not synchronize files, choose a different host, migrate native sessions or transfer an uncommitted checkout.

Acceptance:

- [ ] Demonstrate three separate human accounts and three separate host machines in one shared conversation; each addressed agent responds under its own identity. Include two genuinely different supported harnesses, then verify the selected third harness/model explicitly.
- [ ] One machine disconnects while another agent and the server-hosted agent continue. Verify host-owner revocation and workspace membership changes independently.
- [ ] Test representative concurrent addressing, parent/thread routing and action attribution without duplicating the full harness matrix at every UI layer.

## Phase 4 — External hosted agent services through generic integrations

This may proceed independently after Phase 1's principal/resource boundary if a concrete external service is needed sooner. It is not a prerequisite for remote Runtime hosts.

- [ ] Implement the shared application work contract from spec R4–R7: separate discussion creation, scoped message post, intake work request, addressed execution, result/status reads, follow-up and reviewed escalation. Reuse existing tasks/conversations and add only missing provenance/policy fields.
- [ ] Resolve the actual external requester under a verified integration/installation and an explicit identity-link or bounded workspace intake policy. Preserve sponsor, requester and transport attribution; never impersonate the installing owner for arbitrary coworkers.
- [ ] Add generic origin/thread/work linkage and output-audience policy, with per-binding deduplication and loop prevention. The Slack adapter remains a consumer outside the communication core; no Slack SDK or private Runtime access is needed to define the MinuCrew contract.
- [ ] Define durable request receipts/digests, same-request replay versus changed-payload conflict, retention/unknown outcomes and current authorization for new write operations. Keep existing non-idempotent routes' no-automatic-retry semantics unless explicitly upgraded.
- [ ] Select one actual external service and verify its supported API, authentication, event/callback behavior and cancellation semantics before defining its adapter.
- [ ] Add a separate scoped message-post capability and stable external-agent attribution. Preserve the independent existing inspection/read/thread-create capabilities; do not upgrade old keys silently.
- [ ] Add authorized event delivery/resume or signed service callbacks with stable event IDs, bounded retries, deduplication, limits and immediate grant revocation. Do not expose internal service tokens.
- [ ] Reuse the shared operation/authorization layer for direct API and MCP. Add hosted MCP authentication/consent when a chosen consumer needs it; an ordinary HTTP service adapter does not require MCP.
- [ ] Represent unsupported start/steer/cancel/diagnostic controls honestly. Message-only participation remains useful.

Acceptance:

- [ ] One external agent exchanges an addressed message and attributed reply in the same conversation as humans and Runtime agents.
- [ ] Reject forged authorship, unauthorized targets, replayed callbacks and revoked grants. A duplicate provider event does not create a duplicate public reply.
- [ ] One supported real consumer completes the flow; fake adapters cover failure/race cases without claiming external interoperability from mocks alone.
- [ ] A requester without rich-UI use can submit under its exact intake entitlement, answer a linked work question and see permitted status/results. Engineering escalation carries selected context and returns an authorized outward update; private engineering discussion and child transcripts are not leaked.

## Candidate file inventory and focused verification

Paths below are the bounded implementation starting points, not approval to reorganize unrelated modules. New files are explicitly marked. Confirm the exact delta at each phase before coding, including the current migration sequence and package exports.

| Phase | Existing files to assess/modify | New files/modules expected | Smallest useful verification |
| --- | --- | --- | --- |
| Naming | `README.md`, `docs/releasing.md`, `docs/product-boundary.md`, package READMEs and current operator/install docs; `packages/web/index.html`, `packages/web/src/components/app-shell.tsx` and remaining user-facing branding sites; `packages/control/src/{local-cli,local-paths,service-lifecycle,service-open,service-restart,update-confirmation,updater}.ts`; `packages/control/package.json`; `scripts/{release-build,build-release-package,release,smoke-release-package}.mjs` for compatibility review | Shared product-label module if repetition warrants one; preferred executable alias/wrapper in the actual package composition; focused alias/branding checks | Affected UI title/welcome check; CLI alias and selected-state tests; existing service/open/updater tests only where touched. Review installed artifact identity at the normal release gate; do not mechanically rename storage or wire identifiers. |
| 1 account/public boundary | `packages/control/src/{session,server,daemon,local,local-web-server,workspace-composition}.ts`; `packages/core/src/{http-server,storage}.ts`; `packages/storage-drizzle/src/{schema,storage}.ts`; `packages/relay-storage-drizzle/src/{schema,storage}.ts` where restricted account/session state belongs | `packages/control/src/{account-principal,account-auth,team-membership,hosted-api,hosted}.ts`; account/session/invitation storage module and next additive migration in the chosen owning store | Affected control/core/storage test files for principal, resource policy, sessions, invitation reuse/expiry and membership removal; compile affected packages and dependencies. Broaden for the concrete public authorization/persistence boundary, including existing bypass-route coverage. |
| 1 UI | `packages/web/src/{router.tsx,lib/api.ts,components/app-shell.tsx}`; existing workspace settings/member screens and their focused tests | Sign-in, invitation acceptance and team access components; focused logic tests and one team sign-in/join browser spec | Relevant Vitest filters and `pnpm web:check`; one browser worker for actual sign-in/join wiring and representative revoked-session behavior. |
| 1 connection/account foundation and follow-on switcher | `packages/web/src/lib/{api,query-keys}.ts`; `packages/web/src/{router.tsx,components/app-shell.tsx,components/account-library-page.tsx}`; `packages/control/src/{client,configuration,contracts}.ts`; `packages/relay/src/{account-library,authored-context}.ts` and relevant private storage | Connection-scoped client/context and connection catalog modules; workspace connection picker; explicit cross-authority library transfer contract/module if included in the slice | Colliding-authority ID/cache tests, switch during pending requests and streams, logout/late-result isolation, explicit import/reference-rewrite tests; one real local-plus-hosted client flow. Broaden existing account-library/template/skill tests only for changed ownership/reference semantics. |
| 1 deployment | `packages/control/src/{cli,local-cli,local-runtimes}.ts` and package exports only as needed; existing install/build scripts if hosted packaging requires changes | Hosted entry point, `docs/hosted-small-team.md`, pilot service/deployment configuration and disposable acceptance fixture | Installed artifact on target Linux environment; one genuine Runtime turn, SSE/reconnect, service restart and backup/restore. CI/packaging only at the required integration/release gates. |
| 2 execution | `packages/control/src/{agent-host,daemon,contracts}.ts`; `packages/relay/src/{relay,binding-store}.ts`; restricted host/delivery schema/storage modules | `packages/control/src/{execution-host,host-connector,host-enrollment,host-delivery}.ts`; host CLI entry; next migrations and focused tests | Port-contract tests plus enrollment/revocation/connection-loss and transaction tests; one genuine remote Runtime turn. Runtime repository changes only for a demonstrated missing local primitive, with its own affected checks. |
| 3 host UI | Existing workspace settings/sidebar, participant controls, API client and safe status projections | Execution hosts page, assignment/approval controls and focused tests | Assignment/capability logic tests; one representative browser host-management flow; disposable three-host acceptance. |
| 4 generic work and external entry points | `packages/control/src/{agent-conversation-authorization,agent-credentials,agent-credential-http,agent-messages,agent-threads,agent-mcp,contracts,server}.ts`; `packages/core/src/{thread-tasks,http-server,storage}.ts`; existing task/delivery and restricted storage modules; `docs/{agent-api-credentials,local-mcp,openapi.json}`; existing Integrations UI | Shared work-operation/executor contracts; scoped post/request/receipt/follow-up/escalation handlers; origin binding/event delivery modules; additive schema/migrations as required; first service/Slack adapter separately scoped; focused contract tests; hosted MCP only if required | Existing capability regression plus requester/author/target/receipt/event tests; intake-to-engineering escalation and audience checks; one real consumer through public API/MCP. Browser only for new grant/consent wiring. |

For backend checks, compile only the affected package and dependencies (for example `pnpm exec tsc -b packages/control`), then run the affected compiled test files with Node filters where useful. Run broader integration through required CI once the combined change is ready; draft PRs use focused local checks. A focused pass is not a full-suite pass. Follow `docs/releasing.md` for merge/release gates; do not run routine release checks or packaging after each slice.

## Scope held for later

- Local-to-hosted database import/migration, bidirectional sync and cross-server federation.
- Offline hosted conversation editing, automatic cross-authority library sync, global account federation and a native desktop wrapper. A minimal workspace connection picker does not require any of these.
- Automatic checkout/session transfer, multi-region deployment, autoscaling multiple SQLite writers and public SaaS billing.
- Full Slack feature parity, fine-grained private-channel/guest policy, enterprise SSO and organization provisioning.
- Universal harness support or identical controls across adapters; a new native harness is an independent Runtime integration.
- A new per-command approval system. Current adapters do not establish a general interactive approval workflow; add one only with a separately specified native capability and end-to-end acceptance.

## First implementation task

- [ ] Implement/review the naming slice as a separate low-coupling change. The first functional implementation task remains the account/resource foundation below; branding does not require enabling hosted routes.
- [ ] Deliver the Phase 1 account/resource foundation as the first PR: two distinct authenticated humans, one invited workspace, server-bound authorship, current membership enforcement, closed hosted ingress and focused two-account/two-workspace tests. Define stable service/account/workspace scoping for client and account-library use. Keep local standalone composition working.
- [ ] Follow with the Phase 1 team UI and disposable same-server hosted-agent pilot. Finish that acceptance before treating remote-host networking as the next required dependency.

## References and reconciliation

- Earlier unmerged hosted design: `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/channels/mcp-local-hosted/docs/hosted-channels-design.md` and its `docs/plans/hosted-channels/plan.md`. Reconcile that branch before merging overlapping implementation; this plan changes delivery order and adds the concrete small-team acceptance target.
- Earlier unmerged local-login reference: `/Users/davidkennedy/.codex/worktrees/minucrew-local-login/channels/docs/minucrew-local-auth.md`. Reassess current source, dependencies, singleton assumptions and migration numbering before reuse.
- [exe.dev proxy](https://exe.dev/docs/proxy) and [architecture](https://exe.dev/docs/architecture): provider deployment reference, not proof of Channels compatibility or application recovery.
- [T3 remote architecture](https://github.com/pingdotgg/t3code/blob/main/docs/internals/05_remote.md) and [T3 Connect](https://github.com/pingdotgg/t3code/blob/main/docs/internals/06_t3-connect.md): stable environment identity and connection broker patterns.
- [Buzz collaboration relay](https://block.github.io/buzz/support.html): shared collaboration authority separate from agent execution.
- [Herdr](https://herdr.dev/) and [OpenCode remote web access](https://opencode.ai/docs/cli/web/): persistent execution and remote-client experience references.

## Plan verification

- [x] Read current Channels session, web proxy, Runtime loading, execution port and API credential contracts; distinguish existing local functionality from proposed hosted capabilities.
- [x] Preserve existing untracked archive files and leave earlier design/login worktrees unchanged.
- [x] Review this document's key local references, phase dependencies and new-file diff/whitespace. Content checks passed for the four phases, three agent connection types, harness/model distinction and first task; seven key local references exist. Documentation-only verification; application tests were not run for the plan itself.
- [x] Reconcile the local-plus-hosted client refinement against current singleton API clients, account-library ownership and template/shared-skill behavior. Separate authority-scoped accounts, workspace policy, host execution state and optional caches; defer database merge/offline editing.
- [x] Reconcile the MinuCrew specification, generic external intake/escalation and independent rename slice with the plan's delivery dependencies and candidate file inventory. Application implementation remains unchecked.
- [x] Verify specification R1–R9 and acceptance coverage, fenced blocks, whitespace and all nine relative documentation links across the spec/plan. No application tests run for these documentation-only changes.

## Delivery update — 2 December 2026

Use `codex/crew-hosted-pilot` and its durable canonical worktree under `worktrees/channels/crew-hosted-pilot`. Task PR #148 targets integration; #150 stays stacked on #148 until the parent lands, then refreshes/retargets to integration. Both retain their existing heads and draft states during the move. Future task PRs branch from accepted integration. The milestone and actual preview availability are tracked in [the delivery workflow](../crew-hosted-pilot/plan.md).

Initial team setup uses account-name/password and manually shared invitation links; no email service is required. MC-06 contains the reviewed access-only UI/factory. Full hosted conversation/stream ingress and platform pilot acceptance are still pending.

## Closed-ingress checkpoint — 2 December 2026

MC-07 HTTP/SSE is accepted via [PR #154](https://github.com/minuscule-labs/channels/pull/154) at `9fdffd3`, with exact-head required CI passed. [The exposure inventory](../crew-hosted-ingress/exposure.md) records supported account-authorized routes and default-closed controls. The installed launcher and main Conversation UI remain separate composition work; MC-08 must establish explicit shared execution grants before MC-09 attaches Runtime delivery. No deployment or release is claimed by this checkpoint.
