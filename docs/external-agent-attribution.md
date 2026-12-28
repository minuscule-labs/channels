# External-agent attribution

API credentials now have a public external-agent identity, distinct from the human
principal who authorizes access. In Workspace Settings → Integrations, **Agent
name** controls the public name, such as Codex. **Key name** remains private.
Each integration has a stable actor ID; rotation, private key renames, process
restarts and credential storage reopen preserve it. Changing the agent name
applies to future actions, not historical thread records.

Legacy keys resolve a deterministic actor ID and the neutral name **External
agent** until renamed. This metadata read does not create a participant, change
membership or wake a worker. Private key labels are never used as public names.

For [delegated routines](agent-api-credentials.md#delegated-routines), Crew sends the prompt as the approving human with the integration’s public name in the message header. This does not grant general external posting or change the sender identity. Thread creation uses structured attribution instead. New thread metadata
records `createdBy.identityId` as the external actor ID, its public identity
snapshot, `authorizedByIdentityId` as the human principal, and the transport.
The thread banner says **Started by Codex via MCP**. The collapsed **Thread
origin** section in the Participants panel names the person who authorized access. MCP reports its transport using `X-Channels-Client: mcp`.
That label is client-reported provenance, not an authentication or model claim.
Other callers are labeled API.

The credential and current human principal still determine workspace, capability,
resource scope, role, membership and expiry checks. The MCP tool accepts no sender,
principal or attribution override. Core validates and projects trusted admission
metadata inside the existing thread commit path. Idempotent parent/root retries
return the original thread, preserving its original creator snapshot.

Migration `0018_external_agent_attribution.sql` adds an optional JSON field to the
Conversations database. Older thread records are not rewritten or assigned an
invented external actor. Existing human creation and legacy API provenance remain
available. The original creator column retains the authorizing human foreign key;
new public actor attribution is stored separately.

External integrations run outside Channels. They are managed through API-key
access, rotation and revocation; they are not added to the managed-agent roster
and have no Runtime Start/Stop controls. Read/search operations remain read-only.
External message posting, automatic participant enrollment, model/effort reporting,
token accounting and budget enforcement are follow-ups. No model or usage is
inferred from an integration name or its MCP connection.

## Future OAuth connections

Hosted OAuth can populate the same external-agent attribution shape automatically.
Resolve the actor from the server's authorized connection record and use the
registered client's public name as its initial label. Keep the approving human
principal separate. Client registration may use DCR or CIMD; neither a mutable
client name nor MCP handshake metadata should serve as the stable actor ID or
as proof of model/effort. Token refresh should preserve the connection's actor ID.

The current implementation supports API-key connections only. OAuth discovery,
registration, consent and token handling remain a separate implementation slice;
adding an Agent name does not enable those flows.
