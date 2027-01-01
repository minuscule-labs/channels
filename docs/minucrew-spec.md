# MinuCrew: shared workspaces and connected agents

Status: proposed product and application contract, 2026-11-30. Requested by the product owner. This specifies the evolution of MinuChannels into **MinuCrew**; it does not describe hosted, multiuser or external-write features as shipped. The implementation checklist is [the staged plan](plans/hosted-small-team/plan.md).

## Product purpose

MinuCrew is a workspace where people and agents investigate problems, agree on an approach, delegate focused work, develop solutions and review results. People can work in the rich MinuCrew UI or submit/follow authorized work through an integration such as Slack. General workplace messaging can remain in existing tools.

The product name is **MinuCrew**. Workspace, conversation, thread, participant and focused task remain useful domain terms. MinuRuntime remains the independent harness execution layer. Neither an integration nor an optional coordinating agent becomes a special privileged client type.

Primary acceptance scenario: three engineers and three agents on three separate computers collaborate in one hosted workspace. Server-hosted agents and a compatible external service can participate alongside them. A product coworker can submit a scoped request from an external tool, receive questions/results there, and escalate into an engineering conversation without gaining general execution administration.

## R1 — Workspace and client ownership

One client can open local and hosted workspaces. Each workspace has one authoritative MinuCrew service and store. A service may contain multiple workspaces in one database; authorization always includes the actual workspace/resource relation.

- A local workspace uses the local service/database and local attachment storage.
- A hosted workspace uses the hosted service and either server-local durable storage or a compatible hosted database/storage provider. Clients use the service API, never database credentials.
- Local clients access hosted workspaces through authenticated APIs/events. Any local hosted-content cache is secondary and scoped to the connection/account/workspace.
- Workspace storage location does not determine agent execution location. Either workspace type can authorize local hosts, cloud hosts and external services, provided a working authenticated route exists.
- Connecting an execution host or adding a workspace connection does not synchronize local collaboration databases, move code or transfer native sessions.
- The first hosted client requires a live connection for writes. Offline conversation editing, automatic local/hosted database merge and federation are deferred.

Stable service identity is distinct from its endpoint URL. A saved connection binds that identity to an authenticated account; local IDs are qualified by service/account/workspace wherever clients retain data. Switching connection must cancel/detach old streams and prevent old responses, drafts, pending operations or query caches from entering the new context.

Acceptance: fixtures deliberately reuse workspace/conversation/identity IDs on two authorities. One client switches between them without mixing data or credentials. Two clients see the same hosted conversation updates; reconnect catches up or explicitly resyncs after a retention gap. Cached data is cleared/withheld on observed logout or access loss according to the cache policy.

## R2 — Accounts, membership and reusable setup

The pilot supports [email or username and password](crew-account-recovery.md) with operator-issued first-owner setup and manually shared invitation links. Email is a private sign-in identifier. Crew sends no email and makes no claim about address ownership. Explicit review/acceptance and current workspace authorization follow the documented Notes references. Delivery uses [the hosted-pilot integration workflow](plans/crew-hosted-pilot/plan.md); implementation on a task branch is not a shipped hosted feature.

| Scope | Authority and content |
| --- | --- |
| Client/device | Saved connections, workspace selection and device UI preferences; private credential handling per connection |
| Personal account | Profile and private reusable agent templates, skills and workspace presets on that account's service |
| Workspace | Members, shared skills/configuration, conversation access, configured agent participants, host assignments and integration grants |
| Execution host | Native harness installation, provider credentials, checkouts, Runtime session state and host-owner execution policy |

Authenticate each human separately and derive effective identity on the server. Initial shared-team roles are owner/admin/member, with explicit workspace permissions. Scope every hosted surface: conversation reads/writes, search, discovery, attachments, streams, private configuration and lifecycle operations. Internal service tokens and local browser-launch credentials cannot become public account authentication.

Preserve the current personal-library model within one authority: templates create separate workspace agents; skill/session snapshots are versioned and immutable at their established launch boundaries. Account-wide currently refers to a human identity's library in one installation, not a globally synchronized cloud account.

Initially transfer libraries across authorities by explicit reviewed copy/import with provenance, dependency resolution and destination validation. Foreign account-skill IDs cannot remain unresolved destination references. Copying setup does not copy membership, credentials, running sessions or host grants. Publishing a skill/configuration into workspace ownership is explicit; shared workspace assets can survive a contributor's departure under workspace policy. Existing private references are not silently converted into team assets.

Acceptance: invite two distinct humans into one workspace; test unrelated-account/cross-workspace access, removal and long-lived-stream revocation. Verify private-library isolation, independent workspace copies, destination policy checks and preservation of workspace-owned assets after contributor removal. Require explicit identity linking across services; matching display names/emails do not confer permission.

## R3 — Participants and execution hosts

An agent participant is the public identity/configuration used in a workspace/conversation. Its execution binding connects it to a specific authorized Runtime host or external-service integration. The public identity, originating human, host credential and native session identity remain distinct.

| Connection | Execution ownership | Contract |
| --- | --- | --- |
| Server-local Runtime | MinuCrew server's configured execution account | Existing Runtime ports and conversation-specific bindings |
| Connected Runtime host | Personal computer or separate cloud/server host | Authenticated outbound host transport, explicit assignment and host-owner execution grant |
| External hosted service | External provider's environment | Scoped public API/MCP or a service adapter; supported capabilities are explicit |

[Enroll a host](crew-host-enrollment.md) using key-bound proof, one-use expiring approval and workspace/agent-scoped credentials. A workspace administrator approves assignments; the host owner approves local execution policy. Revoke credentials/assignments independently of workspace membership. Online reachability is distinct from configured/runnable status.

A host or personal template can serve several workspaces only through separately authorized assignments and isolated session/context bindings. Work never changes machines because an identically named repository exists elsewhere. Source roots constrain configuration admission; they are not OS isolation for a full-access process.

Current local Runtime loading deliberately permits broad native access. Sharing an agent therefore grants use of its configured tools. The first shared-server pilot uses a trusted team and dedicated service execution account; stronger filesystem/credential isolation needs separately verified native sandbox/container/OS boundaries. Provider credentials stay on the execution host, while authorized task inputs may be sent to its configured model provider as part of execution.

Runtime stays responsible for local harness execution, not cloud identity, host networking or shared collaboration. Product composition owns remote transport. A managed tunnel or private route may expose a local MinuCrew authority to remote hosts; the hosted authority is the first supported remote-host target.

Acceptance: a genuine turn on the chosen server platform, then a genuine remote-host turn; stale assignment rejection, connected/disconnected revocation, native capability negotiation and separate workspaces without mixed transcripts. Pi/Codex/Claude Code loading in current source is not proof of every capability on every platform. Gemini models through a supported harness and a native Gemini CLI adapter require different acceptance.

## R4 — Shared work and multi-agent coordination

Reuse existing conversations, message threads, focused tasks, parent/child relationships and durable results. Do not create a second independent transcript or generic scheduler merely for integrations. Shared application operations coordinate work above the communication-only core.

A work request records the initiating principal, integration/transport where applicable, authorized target, submitted context, stable request identity, resulting conversation/task and public status. Reuse existing task records and add only the missing provenance/policy fields after reviewing current contracts. Define a truthful shared status projection over existing task, delivery and host state; do not treat all native session states as task states.

Distinguish these actions:

1. Create a discussion thread or submit an intake request.
2. Authorize addressed execution by a configured agent.
3. Delegate a focused child task under the parent's bounded context.
4. Return a durable result and optionally continue the parent.
5. Escalate/link work into an engineering target under an explicit audience/context policy.

Submitting a request or creating a discussion thread must not silently grant agent execution. A requester can be authorized to invoke a designated intake agent without receiving general lifecycle/configuration controls. Initial coordination uses explicit addressing/delegation and existing wake policy; agent membership does not imply answering every message. Preserve loop prevention, bounded child work, context isolation and capability-specific behavior. Native delegation is currently verified for eligible Pi sessions; cross-harness parity is an independent acceptance task, not an assumption.

Proposed normalized public work conditions: queued, working, waiting for host, waiting for a response, needs review, completed, failed and canceled. Map these to existing records before implementation. Do not report completed from receipt, canceled from a cancellation request, or a confirmed stop from an unreachable host. Native interactive approval remains unavailable unless the selected adapter and application flow explicitly support it.

Acceptance: three human accounts and three separately hosted agents share one conversation, complete at least one supported delegated task and retain parent/child results. Disconnecting one host leaves history and other agents usable. Verify exact addressing, no automatic cross-host retry and supported versus unavailable controls.

## R5 — Generic application operations for UI, API and MCP

The UI, HTTP API, MCP adapters and first-party connectors use the same operation/resource policy. They need not expose the same catalog or private administration operations. A connector gets no privileged database access, internal service token or arbitrary native Runtime control.

The following names describe logical operations/capabilities, not newly shipped endpoint URLs. Final wire naming belongs in the implementation/OpenAPI review. Keep existing routes, capabilities and credential formats compatible unless a separately reviewed migration is required.

| Operation | Current foundation | Proposed requirement |
| --- | --- | --- |
| Inspect conversation/agent availability | Existing inspection API and `conversation_inspect` MCP tool | Reuse with hosted account/resource enforcement and safe capability projections |
| Read/search permitted messages | Existing `conversation.read` and bounded message/search tools | Same content permission; authority-scoped history, links and attachment access |
| Create message thread | Existing independent `conversation.thread.create` | Preserve discussion-only behavior; no implicit message or worker start |
| Post message/reply | Missing external scoped write | Independent write grant, attributed actor, target checks and idempotent operation receipt |
| Submit work request | Existing internal task/delegation concepts; no generic external contract | Bounded context and explicit target/intake policy; receipt linked to canonical work; execution authority independent of read/thread-create |
| Inspect work/result and receive events | Existing task/status/event foundations | Authorized public work projection, resumable subscription and result links; status access does not imply unrestricted content access |
| Follow up / answer a work question | Existing conversation replies | Exact linked work target, current authority and attributed requester; no inferred approval from free-form text |
| Escalate/link work | Existing threads/tasks and links | Source-read/destination-write authorization, reviewed transferred context, engineering ownership and controlled outward updates |
| Cancel work | Adapter-specific interruption/lifecycle foundations | Separate work-control permission and verified capability; requested versus acknowledged/settled outcomes remain distinct |

For inbound external requests, distinguish the integration credential, sponsoring human/grant, actual external requester and output audience. A Slack sender or other external identifier is meaningful only within its verified installation/issuer. Authenticate that origin, map/link the sender explicitly or admit it under an explicit workspace intake policy, and authorize each action. Do not run every coworker's request under the installer's blanket owner authority or accept effective roles/author IDs from caller JSON.

Initial policy should support a designated intake target and selected agents rather than introducing a broad new global role. Requesters need not use the rich UI to follow their own authorized request. Workspace policy must specify who may submit, which agent may run, what request/result content they may access and whether escalation needs review. People without linked membership gain only the explicit intake entitlement; an installer cannot extend beyond their own delegation authority.

New capabilities are opt-in and independent. Old inspect/read/thread-create keys gain no posting, execution or content-export rights. Public grants do not expose private configuration, host paths, credentials or native transcripts.

For new writes, namespace operation/idempotency keys by authority, principal/integration and operation. Persist a request digest and receipt with the resulting resource when possible: same key/same request returns the existing receipt; same key/different request conflicts. Specify retention and an explicit expired/unknown result. A response timeout is an uncertain outcome, not permission to repeat a tool call. Existing non-idempotent APIs must retain their current no-automatic-retry behavior until explicitly upgraded.

Acceptance: run the same allowed/denied operation cases through the shared executor and representative HTTP/MCP adapters. Test spoofed requester/author, mixed-workspace targets, grant edits/revocation during I/O, duplicate writes, changed payloads, lost responses and receipt reconciliation. A real external consumer completes one flow through public operations only.

## R6 — Durable host and integration delivery

Persist accepted message/work intent and its delivery state transactionally in the owning store, or use an explicit recoverable reconciliation boundary where existing core/private stores differ. Do not claim a transaction spans separate databases. Event streams/notifications wake consumers; durable state is authoritative.

Use stable delivery, work and turn identities; fenced assignment generations/leases; bounded payloads and backpressure. Acknowledge receipt independently from Runtime admission and public result commit. Reconnect resumes a durable cursor and rechecks current permission. Duplicate notifications/commits must not create duplicate public replies.

Delivery is at least once; native tool/provider side effects are not promised exactly once. An uncertain dispatch is reconciled against known Runtime state or surfaced for review. No automatic host reassignment or blind rerun follows a network timeout. Revocation rejects future admission/late unauthorized commits, while a disconnected machine may still have an already-started process. Confirm stop only when established.

External subscribers receive capability/resource-filtered envelopes with a stable event ID, cursor/version, target, public state and approved content projection. Specify cursor retention/resync, size limits, retry policy and revocation. If webhooks are chosen, sign/replay-guard deliveries and keep secrets out of logs. Correlate diagnostics with safe work/operation IDs; never export raw native transcripts as routine status events.

Acceptance: injected disconnects before receipt, after dispatch and around commit; duplicate/stale deliveries; expired cursors; concurrent authority loss; restart recovery and disposable backup/restore of database plus attachments. Choose failure cases at the owning contract layer, followed by one real end-to-end reconnect flow.

## R7 — External collaboration entry points, including Slack

MinuCrew supplies generic operations and origin/link metadata; a Slack connector is a separate adapter over those operations. Slack installation, scopes, incoming events and message formatting remain connector responsibilities. The core product must not depend on Slack IDs or SDKs.

MinuCrew-side configuration binds a verified external installation and source channel/DM to one permitted workspace/intake target, accepted requester policy, allowed operations/agents, context-transfer policy and result-publication audience. Personal connections and shared connections differ in grant ownership/audience, not in privileged execution APIs. One installation may support several explicit bindings later; one connection does not expose all workspaces of the installing account.

Store source references generically: integration instance, external tenant, conversation/thread/message identifiers, stable origin event/request ID and canonical MinuCrew work link. Preserve both the initiating human and connector attribution. Do not infer identity or authority from display names, prompt text or an arbitrary URL.

Initial interaction: explicit request/mention submits bounded work, the connector returns a receipt/link, and questions/progress/results update the linked external thread. Publish only content authorized for that audience. Engineer-only discussion and child transcripts are not automatically copied outward. An escalation retains the original request link and transfers selected authorized context; replies from either surface reach the same linked work under current policy. Stop echo loops with origin/event identity rather than matching message text.

This permits product coworkers to stay in Slack while engineers and agents use MinuCrew. It does not require full message mirroring or replacement of general workplace chat. A local-only service can support a connector with suitable outbound/event transport; availability still depends on its host. The MinuCrew contract must not assume every service has a publicly reachable callback endpoint.

Acceptance: simulate a verified external requester, accept a permitted request, escalate to an authorized engineering target, complete agent work and deliver an audience-safe result to the original thread. Deny forged/mismatched identities, duplicate origin events, cross-binding routing and private-content export. Then validate one actual connector through public API/MCP without private-service access. Slack app implementation and installation are separately scoped; no Slack messages are sent by writing this spec.

## R8 — UI and operator experience

- Connection/workspace switcher labels local versus hosted authority; clear sign-in, disconnected and unavailable states.
- Team invitations/membership and owner/admin controls; personal libraries separate from workspace-owned setup.
- Agent participant view shows its assigned host/service, owner where appropriate, safe availability and advertised controls.
- Execution hosts view supports enrollment, pending approval, assignment and revocation without revealing credentials.
- Integrations view shows personal/shared ownership, targets, requester policy, permissions and origin bindings. Keep API keys and connected-app consent explicit.
- Work views retain initiating requester/origin, parent/child links, current status and result; engineering can choose approved outward updates.
- Operators can inspect correlated, redacted delivery/recovery evidence and perform documented backup/restore/update without access to unrelated members' secrets.

Acceptance: focused component/logic tests plus representative real wiring for invite/join, workspace switching, host enrollment and integration scope selection. Browser workers remain one per fixture. Do not multiply every action across every viewport/harness without a specific risk.

## R9 — Rename MinuChannels to MinuCrew

The approved naming direction is MinuCrew. Ship the rename as a small compatibility-aware change, independently of hosted functionality. A renamed local installation must not appear to be a new empty installation.

| Surface | Proposed treatment |
| --- | --- |
| Product title, welcome/loading text, documentation and human-readable CLI/service messages | Change to MinuCrew; keep technical domain terms such as conversation/channel where they describe behavior |
| User-facing conversation terminology | Use Conversation/Conversations for MinuCrew's own work discussions, replacing remaining Channel/Channels labels. Keep Slack channels and other external-provider terms accurate. Reuse existing Conversation domain/API names; handle the `@channel` broadcast alias separately and preserve its compatibility |
| Public conversation IDs | Current new IDs are `conversation_…`; legacy `channel_…` IDs remain accepted. Evaluate `conv_…` for newly created conversations/threads as a separate optional compatibility slice, with all existing IDs/links retained. Never rewrite existing primary/foreign keys for a naming change |
| Product CLI | Introduce `minu-crew` as the preferred command, retaining `minu-channels` as a compatibility alias to the same implementation/state/lock |
| Existing data paths, databases, host registrations, service identifiers, browser/session storage and local hostname | Preserve initially; change only through explicit migration/compatibility acceptance. Do not start a second owner service or discard sessions/history |
| API routes, MCP tool names, credential prefixes and `CHANNELS_*` environment variables | Preserve existing contracts initially; any new `CREW_*` aliases need documented precedence/conflict handling and focused tests |
| Internal `@minu/channels-*` packages and repository directory/remote | Retain initially; package/repository relocation is a separate decision, not necessary for the product rename |
| npm distribution name, tarball/checksum names, installer and updater | Keep the current distribution identity during the first branding/CLI-alias slice. A later package-name migration requires registry/name checks and an old-install-to-new-release upgrade bridge |

Current evidence: `packages/web/index.html` and `components/app-shell.tsx` contain the product title; CLI/service/updater modules contain both human labels and machine identifiers; updater/artifact code expects `minu-channels` names. Review these separately instead of applying a repository-wide string replacement.

Acceptance: MinuCrew appears consistently in product surfaces; both command names resolve to the same selected installation; existing data/service locks and browser launch/open behavior remain intact; current installed update checks/artifact verification continue to work. Use focused CLI/service/updater and UI checks; run packaging/release verification at its normal release gate.

Terminology acceptance: MinuCrew navigation, creation flows, settings, empty states and accessible labels say Conversation/Conversations; external Slack channels retain their real name. If the optional `conv_` slice is selected, ID generators/validators, typed inputs, URLs, storage round-trips and public API/MCP targeting accept new `conv_` plus existing `conversation_`/`channel_` and already-supported legacy IDs. Existing stored identifiers, bookmarks, memberships, task links and delivery records are preserved. The ID prefix is not a UI-only change and does not block the first branding release.

## Delivery order

1. **Naming slice:** MinuCrew-facing branding and the compatible CLI alias; retain distribution/storage/wire identities.
2. **First functional slice:** authenticated per-human principal, invitations/membership, server-bound authorship and closed hosted ingress. Establish service/account/workspace scoping and prove two-account/two-workspace isolation.
3. **Shared-server pilot:** two or three humans and one supported server-local Runtime agent on the chosen exe.dev environment; restart and restore acceptance. Follow with the minimal local/hosted connection switcher.
4. **Generic work API/events:** independent write/request/result/follow-up capabilities and origin-aware attribution. This enables an external connector pilot; it need not wait for all remote-host work.
5. **Remote Runtime host:** one key-bound outbound connector, assignment, delivery/reconnect and capability acceptance; then the three-person/three-machine scenario.
6. **Integration pilot and coordination:** one external service or Slack connector exercising the public contract, controlled escalation and a supported delegated engineering task. Sequence additional adapters by real use.

Keep the naming work separate from the first public authorization change. Do not delay a useful same-server pilot for all future transports, adapters, a native desktop wrapper, offline edits, global account sync, federation, enterprise administration or full messaging-product parity.

## Source references

Existing behavior: [product boundary](product-boundary.md), [API credentials](agent-api-credentials.md), [local MCP](local-mcp.md), [agent templates](account-agent-templates.md), [shared account skills](shared-account-skills.md), [thread workflow](thread-workflows-project-overview.md). These documents contain historical implementation/verification context; this proposed spec does not rewrite their shipped claims.

The [implementation plan](plans/hosted-small-team/plan.md) inventories candidate files and focused verification. Before each implementation slice, confirm current source, exact migrations/exports and the dependency order. No application tests are required for this specification-only change; validate content, local links and the documentation diff.
