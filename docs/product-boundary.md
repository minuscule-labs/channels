# MinuCrew Product Boundary

**Status:** Accepted MVP direction

## Approved status API exception

The reviewed Channels Agent API delivery adds a narrow, loopback-only credential-authorized status API and authenticated human credential administration. This is an explicit exception to the older MVP authentication/API deferrals below, not approval for hosted deployment, monitoring, message retrieval, lifecycle control or a generic orchestration framework. See [credential contract and provisioning](agent-api-credentials.md). B2 supplies credentials; B3–B5 complete the separate inspection boundary. New keys must not unlock legacy human/service-token endpoints. Authorization on the new API does not retroactively make unchanged legacy APIs confidential. Preserve the communication-only core and separation of collaboration data, private execution state and secrets.

## Subsequent local MCP delivery

The local MCP delivery exposes the existing status API through one stdio tool and the same credentials/permissions. It can target the running v0.0.48 API and does not wait for hosted account work. The subsequent message-context slice adds explicit `conversation.read` and two bounded read/search operations with the same grants and final authority checks. Existing keys gain no content access automatically. The subsequent explicit `conversation.thread.create` capability exposes existing human message-thread creation as the key owner, with active owner/admin participation and transactional resource checks. It posts no message and starts no worker. Managed turn-scoped agent initiation, its policy and five-child capacity remain a separate feature. See [local MCP inspection](local-mcp.md). No hosted routes are exposed. Existing keys receive no additional authority unless their owner explicitly edits the permissions.

## BLUF

MinuCrew ships as one complete product from human UI through agent execution. Relay, private bindings, local control, and Runtime lifecycle are internal modular subsystems until real non-Conversations consumers justify extraction. MinuRuntime remains independently reusable; the public Conversations core remains communication-only and never executes agents directly.

## User mental model

Users install and operate one product:

```text
MinuCrew
├── Web UI
├── Conversations server
├── Workspace, Conversation, human, and agent administration
├── Private Workspace agent configuration and personas
├── Agent host (current Relay + control + private binding storage)
├── Runtime adapter integration
└── Local supervisor / packaged application
```

The product must coordinate these components. Users should not need to understand or manually launch internal packages.

Process placement is not a product boundary. A capability may run in one process, a loopback companion, a hosted service, or another machine without changing the UI/domain model. `/local` is a provisional internal route namespace, not a promise that Workspace configuration is conceptually machine-local.

Use precise data categories rather than an overloaded public/private split:

- **Collaboration data:** identities, handles, roles, Conversations, messages, and sanitized activity visible to permitted participants.
- **Restricted Workspace configuration:** personas and desired Runtime behavior used by administration and session startup but not shown in conversations.
- **Internal execution state:** Runtime session ids, bindings, generations, leases, process state, and recovery metadata.
- **Secrets:** credentials, provider tokens, and key material.

Local roots are host configuration rather than secrets, but should not be reflected into conversations or ordinary browser responses. Current unauthenticated Conversations APIs must not claim access-controlled confidentiality.

## Canonical work flow

Owned native agents can discover Conversations, search persisted history, read
messages, list threads and inspect safe availability using
[agent-scoped native tools](native-agent-tools.md). Authority comes from the
current agent/Workspace membership, parent participation and active Runtime
binding/turn. Internal service authentication is transport authority, never a
model-selected principal. Native read access does not grant human administration,
external API-key capabilities or agent execution authority.

```text
UI ⇄ Conversations Server ⇄ Agent Host / Relay ⇄ Runtime sessions
```

1. The current human sends a Conversation message or explicit command.
2. Conversations durably stores and emits the shared intent.
3. The internal agent host consumes addressed work and resolves the Workspace, Conversation, agent, persona, and isolated Runtime binding. A human message in a two-participant human-agent Conversation is implicitly addressed to that sole agent; larger Conversations require structured or textual mentions.
4. MinuRuntime executes the turn.
5. The agent host commits the sanitized response or command result through Conversations.
6. Conversations delivers it to every participant through the normal event stream.

Runtime A/B/C may be different harness adapters or isolated sessions of the same harness. The binding key remains `(workspaceId, conversationId, agentIdentityId)` so transcripts never cross Conversation boundaries.

The browser presents the familiar broadcast mention as `@channel`. Browser and server resolve it to the existing `@conversation` structured target and accept older `@conversation` drafts. Both spellings are protected against new participant-handle assignment. Existing `channel` handles retain direct routing until renamed; those rosters use `@conversation` as the explicit broadcast fallback. No stored identities or messages are rewritten. This is a mention alias, not a rename of the Conversation domain or APIs.

## Product ownership

MinuCrew owns:

- reusable human, agent, and service identities;
- Workspaces and named Conversations;
- membership, handles, public roles, and delegation profiles;
- private Workspace-level agent personas and Runtime preferences;
- assignment of agents to Conversations;
- one isolated Runtime binding per agent and Conversation;
- Relay wake, context, response, recovery, and fencing behavior;
- safe activity/status projections and command results;
- current-human browser authorship;
- the supervisor, setup flow, and complete user experience.

MinuRuntime owns harness-neutral execution, sessions, messages, stable turns, steering, interruption, and adapter implementations.

Conversations core owns durable communication, including structured local image attachments. Image bytes live in owner-private `attachments/` under the product data directory, outside message text and SQLite. Arbitrary Markdown images remain blocked; Stage 2 adds capability-gated image-byte delivery to Runtime ([image support](image-support.md)). Core does not import Runtime or execute agents. Product composition connects core to the internal agent host through explicit ports.

## Private configuration

Private personas, local roots, credentials, Runtime session ids, adapters, leases, and recovery metadata are product-owned but are not public Conversation data. They must not appear in public Workspace/Conversation metadata, messages, SSE payloads, or browser bundles. [`execution-configuration.md`](execution-configuration.md) is the canonical future contract for Workspace source roots, optional relative Conversation working scopes, reusable Workspace agents, and adapter-capability-driven Runtime launch profiles.

The product may store them in local private storage for a local deployment or an authenticated secrets/configuration service for a hosted deployment. The agent host receives them through an internal launch specification and passes persona instructions to Runtime with `appendSystemPrompt` by default.

For the local MVP, collaboration and private execution databases are separate local libSQL files. A hosted database is unnecessary for one user on one machine. Collaboration storage may later use the existing Turso adapter or new PostgreSQL/other adapters through the Conversations storage interfaces. Private execution state remains host-local unless a future authenticated agent-host deployment supplies an equivalent restricted store. Database portability is documented future work, not an MVP implementation task.

## Internal package direction

Current packages were intentionally separated while discovering contracts:

```text
packages/relay
packages/relay-storage-drizzle
packages/control
```

Before publishing, consolidate their product responsibilities behind an internal agent-host boundary while preserving browser/server and public/private dependency safety:

```text
packages/agent-host
  Relay processing and context
  private Workspace agent configuration
  Conversation-specific Runtime bindings
  lifecycle, leases, recovery, and diagnostics

packages/agent-host-client
  presentation-safe browser contracts where still required

apps/local
  supervisor, web/API composition, setup, and review/development modes
```

Exact package names may change during the live-agent vertical slice. Do not extract a separate Relay repository yet.

## Extraction rule

Extract Relay/agent-host as an independent product only when evidence exists:

1. A second real non-Conversations product needs it.
2. Multiple source adapters reveal a stable generic work contract.
3. It requires independent deployment, scaling, security ownership, or release cadence.
4. The extraction reduces rather than increases product complexity.

Potential future consumers such as MCP, Slack, Cowork, or other services are not sufficient by themselves to justify a generic abstraction now.

## MVP implementation guardrail

The lifecycle vertical slice is complete. From this point, prefer documenting future behavior over implementing it. MVP implementation is limited to:

1. one reliable foreground product command for startup, status/log visibility, and shutdown;
2. basic reusable identity and Workspace-member creation;
3. harness-discovered, per-agent skill selection applied to newly started sessions and **New session** replacements;
4. Conversation rename; and
5. defects or usability problems that block review, installation, or the core collaboration flow.

[`skills.md`](skills.md) defines the narrow MVP skill contract and records slash invocation, dynamic session mutation, Conversations-authored skills, executable skills, and installation as fast follows.

Do not expand the MVP with richer supervision policy, optional first-mention auto-start, Conversation working scopes, separately named launch profiles shared across agents, arbitrary provider-option schemas, pagination/virtualization, worktrees or Git automation, generic attachment infrastructure beyond the agreed local image slice ([image support](image-support.md)), hosted deployment/authentication, additional Runtime adapters, desktop packaging, TUI, advanced activity renderers, or new steering/interruption UI. Keep their intended contracts and safety constraints in documentation, but require evidence from real usage before implementation. This is a scope rule, not a rejection of those future capabilities. [`distribution.md`](distribution.md) is the canonical record for foreground npm/pnpm-dlx packaging, GitHub distribution choices, and the deferred T3-style background-service pattern.

Architecture consolidation is allowed only when required to ship the items above; it is not an independent MVP project. New lifecycle edge cases should generally be documented unless they expose data loss, duplicate execution, authorization failure, secret leakage, stale output, or inability to recover the shipped flow.

### Approved steering exception

The owner approved explicit steering and editing/cancellation of ordinary pending messages, and resumed implementation in isolated worktrees on November 29, 2026. This is a bounded exception to the steering UI deferral above; the implementation contract and support limits are recorded in [steering and pending messages](steering.md). Queue remains the default. Steering must target one verified working agent's exact current turn, with authenticated authorization, durable delivery outcomes and no automatic replay, retargeting or queue fallback. Pending content becomes immutable before it enters any Runtime context, including another participant's context or a stored thread snapshot. Account preference infrastructure, multi-agent steering, new slash commands and lifecycle changes remain outside this exception.

## Immediate implementation sequence

1. ~~Bind the browser session to the current human and remove per-message author selection.~~ Implemented with a presentation-safe `/local/session` projection; public Conversations authorization remains future work.
2. Consolidate Relay/control/private storage responsibilities behind the internal agent-host interface as needed by implementation—not as a standalone extraction project.
3. ~~Add authenticated private Workspace root, persona, and Runtime configuration with redacted reads.~~ Internal agent-host API, persistence, and administration UI are implemented.
4. ~~Add Conversation creation, participant assignment, and existing-Conversation membership mutation.~~ Implemented with named Conversations, selected active Workspace members, optimistic roster revisions, SSE refresh, and preserved historical author identity.
5. ~~Start and bind a live Pi Runtime session from the product.~~ Implemented through authenticated explicit start, private launch configuration, Conversation-isolated binding, durable cursor, lease, and Relay lifecycle.
6. ~~Prove `UI → Conversations → agent host → MinuRuntime → Conversations → UI` with a genuine response.~~ Verified through the authenticated product start endpoint with Pi returning `LIVE_PI_PRODUCT_FLOW_OK` as Conversation sequence 5 through the normal response commit path.
7. ~~Add explicit session replacement and stop with generation fencing, confirmation, and recovery-safe cursor behavior.~~ New-session replacement uses generation compare-and-swap; intentional Stop pauses and retains the managed session for explicit Start resume. Both are authenticated owner/admin lifecycle actions with safe cursor boundaries; verified against genuine Pi.
8. ~~Promote the working demo composition into persistent fresh local startup.~~ `pnpm local -- --cwd <path>` now initializes an empty local Workspace once, persists collaboration and private execution state under `~/.minu/channels`, reopens stable identities and Conversations, runs live Pi only after explicit Start, serves the production web build through one loopback product URL, logs in the foreground, and shuts down with Ctrl-C. Replacing the sibling Runtime build/lookup with an installed package remains distribution work.
9. ~~Add basic identity/Workspace-member creation.~~ Owners/admins create reusable agents on the Workspace Agents page, with stable handles and restricted Runtime/persona setup. Conversation participant dialogs select existing agents, automatically include the current human, and retain editable existing human/service participants; identity creation is not embedded in those dialogs. Identities remain globally stable records and handles remain Workspace-local. A dedicated Workspace Agents page now supports Workspace-local agent handle, public role, and delegation-guidance editing alongside private launch configuration. Cross-Workspace reuse/template cloning, global identity editing, human/service administration beyond this agent-focused page, access-role changes, and membership disablement remain deferred.
10. ~~Add Workspace-agent model/reasoning launch profiles.~~ Protocol v5 discovers configured adapter models through authenticated private control, persists private model/reasoning selections, passes them into newly started sessions and both **New session with context** and **Fresh session** replacements, and fails closed on unsupported Pi selections. Protocol v6 adds a persisted, adapter-scoped Workspace allowlist so administrators can limit model choices without moving harness credentials into Conversations. Genuine product proof returned `CHANNEL_PROFILE_OK` from `openai-codex/gpt-5.6-sol` with low reasoning.
11. ~~Add harness-discovered, per-agent skill selection.~~ Protocol v7 discovers sanitized skill metadata, persists validated per-agent selections, and applies them only to newly started Runtime sessions and both new-session modes as defined in [`skills.md`](skills.md).
12. ~~Add Conversation rename.~~ Implemented through the owner/admin-governed Conversation endpoint and management dialog, with live metadata refresh for connected clients.
13. Freeze MVP feature work after the items above, fix release blockers, and validate the product with real use before promoting documented future capabilities into implementation.

## Trusted Workspace agent autonomy

Native agents may be explicitly approved by a human Workspace administrator to manage Channels. One revocable Workspace membership approval permits public conversation discovery/history review without joining every target, attributed message posts, discussion threads/reports and same-agent focused tasks. Default-off migration preserves existing access. The grant does not confer cross-Workspace access, administrator authority, impersonation or destructive message operations. Read/write source authorization and owned-turn callback checks remain enforced.
