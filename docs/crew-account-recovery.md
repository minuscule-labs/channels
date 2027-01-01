# Account setup, settings and recovery

The first owner opens the private setup link and enters an email and password, then a display name and username, then a workspace name. Crew suggests a username from the display name. You can edit it before choosing **Create workspace**. Crew checks the private link before showing the form. The link has no time limit and works only until setup completes or the operator replaces it. Opening the link does not extend it.

Keep the link private. If you lose it or share it accidentally, restart the hosted service before setup completes to replace it. Open the newest link to continue. After setup, use the regular sign-in page. Invitations and password reset links still expire.

New teammates open a shared invitation link, create their account and profile, then review and accept the invitation to the named workspace. Existing users can sign in directly. Use your email or username and password. Older accounts without an email continue to use their username.

Crew stores the email as a private sign-in identifier on this server. It does not verify ownership, send mail or use the address to grant workspace access. Confirm the person’s identity separately before handing over a reset link.

## Open Conversations

After saving your recovery code, you can **Set up your first agent** if the new workspace has no agents. Choose an installed harness, name the agent and select **Create agent**, or **Skip for now**. A preconfigured workspace opens directly.

Owners and admins can add agents later under **Workspace settings → Workspace agents → Add agent**. Ask the operator to install and sign in to the coding tool on the server, then choose **Refresh list**. **Login unverified** means Crew found the tool but could not confirm its login. Pi needs a provider or model to check, so confirm its login on the server before starting work.

Accepting an invitation opens the workspace you joined. On a normal sign-in, Crew remembers your last workspace and conversation for this account in this browser. Shared conversation, message and thread links take priority. Crew checks that the destination is still available. If you have no workspace yet, open the invitation link from your administrator.

In an empty workspace, choose **Create first conversation** and select teammates and any configured agent under **Participants**. Members can ask an owner or admin to create a conversation and add them.

In the conversation, open **Participants** and choose **Start agent** under the agent’s name. Type **@** to mention it in your message. If you address an agent that hasn’t started or is paused, Crew shows a reminder below your draft. You can still send the message. Starting the agent is a separate action.

**Queued for agent** means a message addressed to an agent is waiting for pickup. Teammates can already see it. **Waiting for agent** means an addressed agent is offline and has outstanding work. Crew makes a short series of attempts to reconnect an existing session. Restarting the service also checks saved work. An intentional Stop still requires Start. For a brand-new agent, start it before sending the request. Earlier messages provide context when its first session opens.

Open the menu beside **Conversations** for **Members & invitations** or **Workspace agents**. Owners and admins can share invitation links. A server operator installs and configures the agent harnesses.

## Recover a forgotten password

After account creation, save your recovery code in a password manager. Invited teammates save their code before accepting the invitation. Anyone with the code and your username can reset your password. Keep the code out of chat, logs, screenshots and agent prompts.

1. On the sign-in screen, choose **Forgot your password?**
2. Enter your username or sign-in email, the code, and a new password of 12–128 characters. Confirm the new password.
3. Save the replacement code. The old code and outstanding reset links stop working, and Crew signs this account out on every device.
4. Choose **Go to sign in** and use the new password. If you started from an invitation, you can finish joining after sign-in.

Crew shows a code only once. If you already have an account or missed the code, open **Account settings → Recovery code**, confirm your current password and choose **Generate recovery code**. This replaces the previous code immediately. If the response is interrupted, sign in with the new password after a reset and generate another code if needed.

If you have neither a working password nor a code, ask the installation operator for a private reset link. Resetting a password never grants workspace membership or reactivates a disabled account.

## Account settings

Select the gear or your display name at the bottom of the sidebar to change your display name, change your password, or sign out other sessions. You can also open the standalone team page at `/team`. Usernames remain fixed. Display names update existing conversation rosters without changing account IDs, memberships, roles or history. Refresh account to reconcile a display-name save whose acknowledgement was interrupted.

Changing a password requires the current password and signs out every session, including the current one. A password change or an operator-assisted reset invalidates your saved recovery code. Sign in with the new password and generate a fresh code in Account settings. If the response is interrupted, try the new password before retrying. Signing out other sessions keeps the current session.

The server stores only a hash of the random 128-bit code in the private verification table. A saved code stays valid until it is replaced, used, or invalidated by a password change, operator reset or database restore. Code redemption, password replacement, session revocation and issuance of the replacement code share one transaction.

## Installation operator

Stop the hosted process. Run this command as its service OS user with the **existing dedicated hosted directory** and the exact username. For example, to reset the user named `owner`, run the following command.

```bash
minu-crew-hosted recover-account --data-dir /srv/minucrew/state --account owner
```

The command prints a reset link to its standard output. Treat that output as a temporary password: copy it privately to the account owner and do not put it in logs, tickets or agent prompts. Avoid capturing operator stdout into service logs. The link carries its proof in a URL fragment; the browser removes that fragment before rendering and keeps the proof only in page memory. Reopen the original complete link if the page is refreshed before completion.

Restart the normal hosted command with its original data directory, origin, workspace and agents. The link works after restart and expires after **15 minutes**, measured from issuance. Issuing another link replaces the earlier outstanding link for that account. Issuance itself leaves existing sessions valid. Completion requires a new password, consumes all outstanding reset proofs for the account, and invalidates all of its sessions. It does not automatically sign in. Opening the link or a GET request does not consume it. If completion is interrupted, try normal sign-in with the new password; request another link if needed.

The offline command takes the same data-directory lock as the hosted process, refuses active use, and verifies existing owned profile, databases, private authentication key and matching service authority. It never creates a new key/account, adopts local data, migrates schema, starts an agent, changes membership/roles or re-enables a disabled account. Missing or mismatched state requires investigation using preserved existing files; this command is not database restore. For new-directory recovery of both Crew databases and attachments, see [manual data backup and restore](crew-data-recovery.md).

Reset completion uses one private database transaction for credential replacement, proof consumption and session revocation. Password login verification and session creation use that same write boundary, so an old-password login cannot create a surviving session after a reset. Public display names live in a separate database: the private account display name is canonical, and an authenticated profile refresh repairs an interrupted projection without restoring disabled identity status.

If a reset link is used while this browser is signed into a different account, that other account is not signed out automatically. The confirmation offers continuing as the current account or explicitly signing out to use another account.

## Workspace roles and ownership

In the Team member list, a current owner can switch another active teammate between **Member** and **Admin**. The teammate must have an existing active MinuCrew account in that workspace. Usernames appear beside display names so people with the same display name can be distinguished.

**Transfer ownership** is a separate action. Its confirmation names the teammate and their username, and explains that you will become an admin. Confirming promotes that teammate to owner and changes your role to admin together in one database transaction. There is no intermediate state without an owner. Other existing owners keep their roles. Former owners immediately lose owner-only role controls.

| Role | Workspace administration |
| --- | --- |
| Owner | Manage member/admin roles, invite admins or members, remove allowed teammates, explicitly transfer their ownership. |
| Admin | Invite and remove ordinary members using the existing Team controls; cannot change access roles or transfer ownership. |
| Member | Use their granted workspace access; no membership administration. |

Workspace roles do not authorize global password resets. Offline account recovery remains an installation-operator task.

Role actions check the current original session, active account, workspace and membership at admission. Stale member snapshots are rejected. If a response is interrupted, the action might have committed: choose **Refresh access** and inspect the current roles before choosing another action. Role controls remain disabled until a successful authoritative refresh, and the app does not automatically repeat a grant. Work admitted before logout can finish; a completed logout prevents later role changes.
