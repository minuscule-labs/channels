# Crew execution host enrollment

Crew can deliver directly addressed text to an agent on another machine. The connector opens an outbound WebSocket to the hosted service at `/api/device/v1/connect`. Keep the service behind HTTPS with WebSocket upgrades enabled. Plain HTTP is for loopback tests only. The device needs no inbound port.

## Run a device agent

On the server, add `--connected-agent laptop=codex` to the normal hosted command. List any server agents explicitly with `--agent builder=codex` as well. Use a new key for each placement. Reusing a server slot as a device slot or changing its adapter is rejected. Approval never transfers an existing native session.

On the device, use a dedicated OS account with access only to the files and tools you intend to share. Install the matching harness and sign in there. A workspace participant can trigger work with the permissions of that OS account. The working directory is a starting location, **not a sandbox**. The policy digest binds the configured origin, adapter, resolved directory and full-access mode.

1. Initialize a fresh private directory outside the project. Give Crew only the printed public request.

   ```sh
   minu-crew-hosted connect init --data-dir "$HOME/.crew-laptop" --origin https://crew.example.org --cwd "$HOME/project" --adapter codex --label Laptop
   ```

2. Open **Workspace settings → Devices → Pair device**, paste the public request and choose **Create challenge**. Download `challenge.json`, then run the following on the device.

   ```sh
   minu-crew-hosted connect prove --data-dir "$HOME/.crew-laptop" --challenge challenge.json
   ```

3. Paste the entire printed proof into **Device proof** and choose **Verify device**. Select a matching workspace agent and request an assignment. If you closed settings, choose **Assign an agent** and paste the output of `minu-crew-hosted connect policy --data-dir "$HOME/.crew-laptop"`. Ask a workspace admin to confirm the owner and policy fingerprint, then approve the assignment. The device owner can now download `assignment.json`. Keep the private device directory on this machine.
4. Run one connector for this directory. The explicit flag acknowledges full OS account access.

   ```sh
   minu-crew-hosted connect run --data-dir "$HOME/.crew-laptop" --assignment assignment.json --allow-full-access
   ```

5. Add the agent to a conversation and choose **Start**. Direct a new text message to that participant. Start sets the initial history boundary. Messages sent afterward wait while the device is offline. Broadcasts, attachments, agent handoffs, child tasks and remote stop or steering are outside this first connector.

The connector sends the addressed text to the local harness. Its final answer is shared with the conversation. Avoid including secrets in either. Work that may have started is checked by its original turn ID after reconnect. Missing or ambiguous results stay uncertain and block further work on that route. Inspect the device before intervening. Crew never retries that work on another agent.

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

The connector saves the next credential privately before attempting rotation. A lost acknowledgement can be reconciled only when the signed proposal matches the committed successor. The server checks the current assignment, membership, administrator, configuration, generation and delivery lease before admitting work or publishing a result. A last-seen time alone cannot establish reachability. Revocation blocks future admissions and results. Work already started on the device may continue.

If a credential expires, the private device directory is lost or the configuration changes, revoke the old assignment and request fresh approval. [Restoring a Crew backup](crew-data-recovery.md) clears enrollment, assignments and delivery routes. Re-enroll devices and start agents fresh.
