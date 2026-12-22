# Shared-agent execution policy

> Current single-server V1 policy: [Workspace agents](../crew-workspace-agents/execution-policy.md). The user approved admin-enabled workspace access on 3 December 2026; the per-agent consent/reapproval procedure below records the earlier MC-08 design and is superseded for workspace-owned server agents. Personal-host sharing remains later work.

Crew workspaces have two permissions to consider. Team membership controls access to conversations. Running a native agent also requires explicit approval of an operator-designated agent profile in that workspace. A member should be able to request designated work without receiving host administration or arbitrary execution configuration.

## Native permissions

The existing local harness configuration grants broad native access: Codex uses `danger-full-access`, Claude Code uses full permissions and Pi runs without an added filesystem restriction. Approvals are disabled in the local runtime defaults. This milestone does not change those harness defaults.

A working directory controls where work begins. It does not sandbox the process. An agent can use whatever files, tools, credentials and network access its operating-system user and harness allow. Run a shared pilot under a dedicated service OS account with only the repositories, credentials and tools intended for the trusted small team. Do not use a personal login account with unrelated secrets as the shared service account. Containers or VMs can provide a separate deployment boundary; a per-conversation cwd cannot provide one.

The owner/admin approval must state this native access explicitly. Do not describe sharing as restricted to one folder, imply that model prompts enforce OS permissions or let ordinary membership silently enable execution.

## Operator designation and workspace approval

The operator chooses eligible configured profiles at server composition. Profiles must bind one workspace and one exact agent configuration. Browser input may identify an already designated profile and expected revision; it cannot choose an arbitrary path, command, model, harness, credential or native session. A changed or disabled configuration requires fresh approval. Operator withdrawal must deny new execution even if an older workspace grant remains in the database.

Workspace grants retain audit identity and revision. Grant/revoke updates must reject stale revisions and support reading current state after an uncertain response. Replaying an old approval must not resurrect a revoked grant. A grant belongs to the workspace; it does not depend on the approving human retaining their role forever. Current invokers still need current workspace/conversation authority.

Configured agents coordinating with other agents use the same policy. There is no privileged coordinator client class or special bypass for an agent with a coordination persona.

## Runtime admission and revocation

Approval must be checked at the actual execution boundaries, including session creation, resume/wake, recovery, restored bindings, replacement/handoff work, native child tasks and new message turns. Authorization is an awaited policy step, separate from best-effort native tool setup. Both recoverable Runtime turns and legacy sends require admission after their asynchronous preparation. Denial must fence the operation rather than produce an endless automatic retry.

Revocation closes future execution admission. It cannot undo commands, filesystem writes or network operations from a turn already admitted to the native process. Operators retain stop/containment and read/reconciliation access. Stronger isolation or cancellation guarantees require the corresponding Runtime/deployment capability and must not be inferred from a database grant.

## Delivery boundaries

The generic local API keeps its existing behavior when no hosted execution policy is selected. A hosted composition must explicitly select the guarded execution path and fail closed for missing, unsupported or stale profiles. Do not mount the unrestricted local/native administration API into the hosted origin.

This task does not install or restart a service, provision a host, connect personal remote machines or deploy an exe.dev instance. MC-09 remains responsible for launcher/composition and genuine runtime acceptance. The implementation summary records which server/UI capabilities exist in this slice and which remain closed.

## Notes flow references

Read-only reference: sibling Notes revision `ae69598a3ccf5260ce1b58530d20839e7f14488a`. Consulted `src/frontend/components/folder-share-dialog.tsx`, `src/frontend/components/collaborator-access-list.tsx` and `src/api/lib/collaboration-invitations.ts` (no edits). Those flows separate current resource grants from invitations, make changes explicit and refresh current access after mutations. Crew uses that permission model with the no-email account/link setup already built in MC-06. Agent execution adds explicit native-permission consent beyond ordinary conversation access.

## Core composition contract

`createSharedExecutionPolicy` accepts the same trusted `ConversationClient` and `RelayBindingStore` used by `LocalAgentHost`, the private store's `sharedExecution` adapter and an operator-owned array of profile snapshots. Each profile specifies its workspace config, exact agent config, approved cwd and a short browser-safe label. The factory clones its inputs, resolves the cwd and hashes the full configured profile with the native-access policy version. It refuses duplicate config/agent designation. Current stored config and the resolved path must continue to match that snapshot.

Supply the resulting policy as `LocalAgentHost`'s `executionPolicy`. The policy-bearing Host requires matching client/store composition and managed-session ownership. Native session provenance is recorded privately and cannot be reassigned by upsert. Existing sessions without provenance, or sessions created under a different profile fingerprint, require explicit stop/replacement; reapproving a changed profile does not adopt their old configuration.

The core policy offers a safe catalog and revision-checked approval/revocation methods for trusted server composition. These are not authenticated HTTP handlers. The followup API must derive the actor from the verified pinned session, perform current owner/admin checks and accept only designated config IDs plus the expected fingerprint/revision. Never copy a caller-supplied actor ID into these trusted methods. The followup controls slice adds optional authenticated catalog/grant routes and a Team consent panel. Native lifecycle/configuration routes remain closed. See `../crew-execution-controls/summary.md` for exact delivery evidence.

Temporary native handoff summarization is disabled under shared policy. Reviewed steering without an explicit actor is denied. Both remain unchanged in standalone local mode. These limits avoid creating unapproved native work through auxiliary paths while the richer hosted controls are built.

Private authored-skill admission and shared-execution admission are separate checkpoints across independent stores. Shared-execution admission follows async preparation at the final dispatch boundary; an earlier private authored admission is not a cached execution grant. These checks are not a distributed transaction and do not promise rollback of already admitted native work.

## Sharing controls composition

Create the policy with `resources` set to the exact public storage used by TeamAuth and HostedServer, and use the private Drizzle store for both binding configuration and `sharedExecution`. The factory captures these references and actually reads authority from them. Construct `HostedSharedExecution(auth, policy)` and supply it through HostedServer's optional `sharedExecution` option. The wrapper and HostedServer reject mismatched public/private/auth authorities; absence keeps the routes closed. This is library composition, not an installed launcher command.

GET `/api/crew/workspaces/:workspaceId/shared-agents` returns current safe availability. Members see approved profiles; owners/admins can review unapproved, revoked and changed profiles. POST `.../shared-agents/:configId/grant` accepts only expected revision, current fingerprint, approval/revocation state and native-access acknowledgement. Actor/session authority is derived from the real pinned request. Grant CAS revalidates the initially provider-verified session under the private transaction without nested provider renewal. No path, command, model, credential, actor claim or native session ID is accepted.

The Team panel requires explicit full-OS-user consent before sharing. A new exact operator designation can be approved afresh; config that differs from its operator snapshot remains blocked pending operator correction. Unknown mutation responses retain a frozen intent and reconcile by current revision/fingerprint/state. An intervening revocation or profile change cannot turn an old retry into a fresh approval. Account/workspace keys and request generations prevent late responses crossing scopes.

The controls do not add a Start button or public native lifecycle route. Operators can compose the guarded Host for designated work; MC-09 still connects service startup and the rich Conversation lifecycle UI, and must verify a genuine supported harness. Browser acceptance here uses actual sessions, SQLite and a guarded Host with a fake Runtime.

Stale profiles retain revocation control according to the stored approval state. `canRevoke` is derived from that durable state independently of `canApprove`. A stale revocation is confirmed by revision and durable state even while operator correction is still needed; restoring the old exact config does not restore a revoked grant.
