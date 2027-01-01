# Manual hosted data backup and restore

This first version covers Crew's conversation database, private account/runtime database, attachments, hosted profile/key and workspace settings. It preserves account, workspace and conversation identities and authored/history records. It does not include project files, uncommitted work, native harness history, model-provider logins or external credential stores. Back those up separately.

Use the same Crew version to restore: the command requires the exact supported migration ledger and schema. A newer or older database is rejected rather than migrated during recovery. The manifest records product/Runtime metadata and file sizes/SHA-256 digests. Digests detect corruption; they do not authenticate an untrusted bundle.

## Capture a stopped service

Run as the service OS user. Stop Crew and wait for it to exit.

Stopping Crew and taking its backup lock do not terminate external harness workers that were already running. Before activating restored jobs, stop or isolate the original instance and its workers, and inspect any uncertain external effects. Restoring Crew neither cancels old external work nor guarantees exactly-once execution.

Choose a **new** private directory whose parent already exists:

```bash
minu-crew-hosted backup --data-dir /srv/minucrew/state --destination /srv/private-backups/crew-2026-12-04
```

The command holds the same lifetime lock as hosted Crew and refuses a running service, local/preview data, missing authority or redirected/unowned files. Both databases are captured at this stopped-writer cutoff together with attachment bytes and profile/key. Temporary upload files are excluded; published orphan objects and legitimate deletion tombstones are handled safely.

A completed bundle has `manifest.json` and a `data` directory. The data directory carries a backup marker and cannot be opened as a hosted service; restore it first. It contains passwords' hashes, authentication keys, private messages and other sensitive data. Keep it private and use encrypted storage/transport for any off-server copy. This command does not configure encryption, copying, scheduling or retention. Successful output contains only the destination, service ID and file count.

Existing destinations are refused, including empty directories. A failed operation may leave a directory marked incomplete. Preserve it for investigation; retry into a different new directory. Do not delete markers to make an incomplete backup or restore appear complete. File and directory synchronization precedes final completion publication; a power interruption may still require using the prior verified backup.

## Restore into new state

Keep the old service stopped. Restore or check out project source separately into an **existing, explicit replacement source folder**. The backup cannot supply these files. Then use a new nonexisting state directory:

```bash
minu-crew-hosted restore --backup /srv/private-backups/crew-2026-12-04 --data-dir /srv/minucrew/restored-state --cwd /srv/projects/recovered
```

Optional `--service-id <expected-id>` refuses a bundle from another service. Optional `--origin https://crew.example.com` deliberately changes the approved origin; otherwise the backed-up origin is retained. The destination parent must exist. Source/destination overlap, unsupported schema, damaged bytes, missing referenced images and inconsistent service/profile/account mappings fail closed. No existing directory is replaced.

Restore validates the bundle, copies it to reserved private state, rechecks copied digests, sanitizes and revalidates before publishing completion. It holds the destination lifetime lock throughout. Hosted startup checks completion again under that same lock before provisioning or native calls. A failed/incomplete restore cannot be started normally.

Relative conversation working-folder settings are retained. Missing project subfolders must be separately restored or checked out before Start; the existing path guards still reject missing or escaping paths. The source assignment is not a sandbox: agents retain the service user's existing file/command authority.

## Recover access, then start fresh agents

Restored access is deliberately reset. Old login passwords, saved recovery codes, cookies/sessions, reset and invitation proofs, and agent bearer credentials cannot authorize the restored service. Restore also removes pending device proofs, enrolled execution hosts and their assignments. Each device needs fresh pairing and workspace approval. Account names, IDs, memberships, roles and disabled states remain. There is no automatic login or new owner setup.

While Crew remains stopped, issue a reset for the existing active owner account:

```bash
minu-crew-hosted recover-account --data-dir /srv/minucrew/restored-state --account owner
```

Privately give that fragment link to the account owner, then start the normal hosted command using the restored state, exact replacement source root, approved origin and installed agents/runtimes. Complete the reset, sign in and generate a new code under **Account settings → Recovery code**. Repeat offline recovery separately for other active existing accounts when needed; disabled accounts remain disabled. Reset links expire after 15 minutes. See [account recovery](crew-account-recovery.md) for proof handling and interrupted-response behavior. Workspace admin status alone never grants global password-reset powers.

After the owner signs in, review the restored members, roles and agent availability against the team you intend to allow today before issuing further account-reset links. A backup contains past permissions, including changes that may have been revoked after its cutoff.

Old native bindings and pending execution batches are removed; runtime ownership and action credentials are replaced. Session history remains, with active sessions retired at the backed-up conversation cutoff and cleanup actions suppressed. Pending messages are canceled and pending steering is marked uncertain; unfinished focused tasks become blocked. No result is fabricated. Authored documents, accepted invocation/message links, diagnostics and past outcomes remain audit/history, but cannot reactivate old bindings.

Every restored configured agent is explicitly unavailable, including configurations whose availability previously defaulted to enabled. An owner/admin must deliberately **Enable** the agent; a workspace participant must then **Start** it. This creates a fresh native session, and restored cursor cutoffs prevent old queued work from replaying. Do not expect native harness history to appear unless separately restored and intentionally handled outside this workflow. Normal restarts of non-restored state retain their existing behavior.

## Recovery drill and operational decisions

The focused disposable drill verifies actual two-database/PNG roundtrip, stable accounts/history, old-access denial, inactive old agents and explicit fresh work through the browser. It is not chosen-host go-live acceptance. Before relying on a deployment, run the same drill on the selected host and decide backup frequency, retention, encrypted off-server destination, ownership and restore responsibility. Those settings and automation are outside this manual first version.
