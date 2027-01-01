# Crew execution host enrollment

Crew can record a device and approve it for a specific workspace agent. The hosted service exposes authenticated management routes and an in-process credential exchange. The device connector, remote job delivery and settings screens are separate work. Approving a device does not start an agent, change the server's existing execution route or move a native session.

## Management API

These routes use the existing hosted Crew login and account and service headers. Mutations also require the approved origin. The [request types](../packages/control/src/host-enrollment-contracts.ts) reject extra fields.

| Request | Caller and result |
| --- | --- |
| `GET /api/crew/execution-hosts` | A signed-in owner sees their enrolled devices and assignments. |
| `GET /api/crew/workspaces/{workspaceId}/execution-hosts` | A workspace owner or admin reviews assignments, including device labels, owners and policy digests. |
| `POST /api/crew/execution-hosts` | A signed-in user sends one of the actions below. |

1. The device owner sends `begin` with a label and the device's Ed25519 public key (the base64url JWK `x` value). The response includes a random one-use challenge valid for five minutes. This time limit applies only to device pairing.
2. The device signs the [enrollment payload](../packages/control/src/host-proof.ts) locally. The same owner submits `complete` with the host ID, challenge and signature. The private key stays on the device.
3. The owner submits `request-assignment` with a workspace, configured agent and SHA-256 digest of the device's approved local execution policy. The connector must bind the digest to the actual allowed source root and tools and enforce them locally. Crew stores the digest and pins the current server configuration and agent availability revision.
4. An administrator of that workspace separately submits `approve-assignment` for that exact proposal. Each agent configuration can have one active approved device assignment. A person holding both roles still completes both steps.
5. A host owner or workspace administrator can submit `revoke-assignment`. The host owner can also submit `revoke-host` to revoke all assignments on that machine. Removing a device leaves human membership intact.

## Connector contract

The private `exchangeHostCredential` method takes a signed request for one service, device, assignment, workspace, agent, adapter and policy. Requests must be within 60 seconds of server time. The initial claim uses generation zero. Each subsequent claim also presents the previous credential. A successful exchange replaces it with a random credential valid for 30 days and invalidates the preceding connection. The server stores a digest. The browser has no credential exchange endpoint.

The connector must protect and persist the new credential, then use the returned server-side `check` with the intended execution scope before admitting work or committing a result. An approval record and a last-seen time do not establish current reachability. Crew rechecks the device, assignment, owner membership, approving administrator and current configuration. Revocation cannot undo work that has already started on a disconnected device.

If a credential expires, is lost during rotation, or the approved configuration changes, revoke the assignment and request a fresh approval. [Restoring a Crew backup](crew-data-recovery.md) clears all pairing and assignment records.
