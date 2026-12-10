# Safe upgrades — independent review

Base: `7b40852042a975b00f0ef1026982788ec7cb7e70`; released main `f7f6fbce1b89483ede917b4deb1052579e5c2989`; Runtime `65815a2a28526dc53378b12c13c89c3c598b0062` remains pinned. Source review is complete with focused checks passing; required final-head CI is pending. This is not a source-acceptance or installed-host receipt.

## Design checkpoints

- Reuse the existing lifetime data lock across backup and paired selection. The lock-only path must not open or migrate the current application databases, so rollback is available after a newer schema fails.
- Restore with matching previous code into a nonexistent child of a newly reserved service-owned staging parent. Promote only that new restored directory; preserve the original state and failed artifacts.
- Check startup fences before data access. Keep receipts private; the nonsecret host-contract record must be readable by the service user while remaining root controlled.
- Version host helper/tooling compatibility separately from the selected application/Runtime/state. Refuse unsupported old layouts and experimental migration ledgers.
- Reconciliation must not select older binaries against data that newer code may have opened. Keep ambiguous states fenced for explicit operator investigation.

## Implementation review changes

- Corrected staged rollback lease routing so it validates the newly restored child before promotion, then reacquires the fresh selected state before publication.
- Ordinary apply now requires a candidate prepared from the exact current commit with proven forward ancestry. The restore path is the only downgrade path.
- Compare rendered host helper/unit bytes from the pinned Git archive against the installed host contract before unprivileged builds/publication. A CLI capability version alone does not establish host-helper compatibility.
- Bind restore staging/final directories to private service ownership, real paths and receipt-recorded device/inode identities. Refuse unknown existing artifacts.
- Use unique selector staging names per attempt and preserve abandoned entries, so a crash before selector rename does not permanently prevent reconciliation.
- Root no longer reads service-owned backup manifest/profile/restore-marker content. The service-user CLI returns exact manifest/workspace digests and a validated restore status over the bounded private pipe.
- Keep the nonsecret host contract root controlled but service readable, allowing the actual non-root launcher to validate it.

Focused state-machine, transport and real-data tests passed after these changes. Review alone is not verification; actual installed-host acceptance remains separate.

## Evidence collected so far

- Frozen root workspace dependency installation succeeded without lockfile or dependency changes.
- Initial affected Control compilation passed.
- Actual compiled `operator-contract` returned the expected maintenance capability version and four supported commands without loading an installed Runtime.
- The two existing hosted CLI help/bind-admission cases passed. Later new-protocol behavior still needs its own checks.
- The existing affected `offline backup and new-directory restore preserve history while revoking authority and require explicit fresh execution` regression passed (1.15 seconds). The initial sandbox run was blocked at its temporary loopback listener with EPERM before product assertions; the focused rerun with localhost access passed. This evidence covers the existing recovery behavior, not the new full maintenance state machine.
- Parent independently passed installer/renderer/launcher/root-control cases6 and the affected JavaScript/shell syntax checks. Author subsequently passed the new actual-Git prepare case: app-only successor published without selection, changed host source refused before build commands.
- Author passed six new focused maintenance cases, including actual cgroup-file parsing and actual Node subprocess readiness/release/malformed-output/timeout behavior. Root/systemd/EBS boundaries and distinct release binaries remain simulated.
- Parent independently interrupted actual temp-filesystem selection after staging the selector, reconciled the config/selector pair, retained abandoned staging, rolled back into a fresh state, retained the original and checked the actual contract1 launcher selection. Separate parent negative drill proved foreign current service identity blocks rollback and reconcile; only restored identity permitted aborting the unchanged operation. Lease/backup/root/systemd boundaries were simulated in these filesystem drills.
- Parent independently passed the actual compiled CLI/SQL maintenance rehearsal (4.21 seconds), overlapping the author's same case. A real writer lease excludes a second CLI writer, the actual backup digest binds the receipt, an unsupported newer column is retained in the original database, and rollback succeeds through matching-backup fresh restore. Actual HTTP checks prove retained conversation/PNG content, revoked old cookies/password, explicit account reset and disabled agents with no Runtime calls. This is one application-data case, not two independent cases for counting. Root/systemd/EBS and two different release binaries are explicitly simulated.
- Diagnostics maintenance-fence privacy case passed after the new assertion: installation unavailable, no accepted commit inventory and no raw fence content. Final JS/shell syntax and diff checks passed (author).
- Remote main/hosted heads match the recorded base; main milestone #152 remains open and draft.
- Original Channels retains nine untracked entries and no tracked changes; original Runtime retains eleven tracked changes plus nine untracked entries. Neither was edited by this task.

## Final source review

- Required final-head/current-base CI and scoped integration acceptance. Diagnostics-fence privacy, operator command/link review and independent source review passed; no known outstanding finding.
- Tracking receipts after required CI and source integration.

Actual root/systemd/cgroup/paired-release host proof, cloud provisioning, off-server recovery policy and go-live acceptance remain separate. No Docker rebuild, live service/database operation, AWS apply, provider authentication or release is authorized by this source slice.
