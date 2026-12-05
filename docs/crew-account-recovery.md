# Account settings and no-email recovery

Open **Team & sign out → Account settings** to change your display name, change your password, or sign out other sessions. Account names remain fixed. Display names update existing conversation rosters; account IDs, memberships, roles and history stay the same. Refresh account to reconcile a display-name save whose acknowledgement was interrupted.

Changing a password requires the current password and signs out every session, including the current one. Sign in normally with the new password. If the response is interrupted, try the new password before retrying. Signing out other sessions keeps the current session.

Email recovery is not configured in this first version. Ask the person running the server for a reset link. A workspace owner or admin has no global account-reset authority merely because of that workspace role.

## Installation operator

Stop the hosted process. Run this command as its service OS user with the **existing dedicated hosted directory** and the exact account name:

```bash
minu-crew-hosted recover-account --data-dir /srv/minucrew/state --account owner
```

The command prints a reset link to its standard output. Treat that output as a temporary password: copy it privately to the account owner and do not put it in logs, tickets or agent prompts. Avoid capturing operator stdout into service logs. The link carries its proof in a URL fragment; the browser removes that fragment before rendering and keeps the proof only in page memory. Reopen the original complete link if the page is refreshed before completion.

Restart the normal hosted command with its original data directory, origin, workspace and agents. The link works after restart and expires after **15 minutes**, measured from issuance. Issuing another link replaces the earlier outstanding link for that account. Issuance itself leaves existing sessions valid. Completion requires a new password, consumes all outstanding reset proofs for the account, and invalidates all of its sessions. It does not automatically sign in. Opening the link or a GET request does not consume it. If completion is interrupted, try normal sign-in with the new password; request another link if needed.

The offline command takes the same data-directory lock as the hosted process, refuses active use, and verifies existing owned profile, databases, private authentication key and matching service authority. It never creates a new key/account, adopts local data, migrates schema, starts an agent, changes membership/roles or re-enables a disabled account. Missing or mismatched state requires investigation using preserved existing files; this command is not database restore. For new-directory recovery of both Crew databases and attachments, see [manual data backup and restore](crew-data-recovery.md).

Reset completion uses one private database transaction for credential replacement, proof consumption and session revocation. Password login verification and session creation use that same write boundary, so an old-password login cannot create a surviving session after a reset. Public display names live in a separate database: the private account display name is canonical, and an authenticated profile refresh repairs an interrupted projection without restoring disabled identity status.

If a reset link is used while this browser is signed into a different account, that other account is not signed out automatically. The confirmation offers continuing as the current account or explicitly signing out to use another account.

## Workspace roles and ownership

In the Team member list, a current owner can switch another active teammate between **Member** and **Admin**. The teammate must have an existing active MinuCrew account in that workspace. Account names appear beside display names so people with the same display name can be distinguished.

**Transfer ownership** is a separate action. Its confirmation names the teammate and their account name, and explains that you will become an admin. Confirming promotes that teammate to owner and changes your role to admin together in one database transaction. There is no intermediate state without an owner. Other existing owners keep their roles. Former owners immediately lose owner-only role controls.

| Role | Workspace administration |
| --- | --- |
| Owner | Manage member/admin roles, invite admins or members, remove allowed teammates, explicitly transfer their ownership. |
| Admin | Invite and remove ordinary members using the existing Team controls; cannot change access roles or transfer ownership. |
| Member | Use their granted workspace access; no membership administration. |

Workspace roles do not authorize global password resets. Offline account recovery remains an installation-operator task.

Role actions check the current original session, active account, workspace and membership at admission. Stale member snapshots are rejected. If a response is interrupted, the action might have committed: choose **Refresh access** and inspect the current roles before choosing another action. Role controls remain disabled until a successful authoritative refresh, and the app does not automatically repeat a grant. Work admitted before logout can finish; a completed logout prevents later role changes.
