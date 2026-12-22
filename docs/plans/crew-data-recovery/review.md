# Independent manual recovery review

Independent source and focused verification complete; required CI pending. This file is the coordinator's review record, not an acceptance receipt. The writer owns application/fixture/test source and `plan.md`; required exact-head/current-base CI remains a separate gate.

## Review checklist

- [x] Backup source is existing owned hosted state, protected by the product lifetime lock; no migration, adoption, authority/key creation, Runtime start or source credential mutation. Snapshot consistency assumes all Crew writers are stopped, not distributed cross-database transactions.
- [x] Strict bundle file/path allowlist, private file/dir permissions and real nonredirected state. Existing/overlapping destinations cannot be overwritten. Only a completed validated manifest makes a backup usable; interrupted restore cannot start hosted before sanitization/publication. File/directory flush ordering matches the completed receipt.
- [x] Validate actual database schema/ledger/integrity/foreign keys and service/profile/bootstrap/account/agent mappings. Check attachment IDs, bytes, size and hash; respect legitimate deleting/orphan/temporary-file semantics without accepting missing attached data. Treat a bundle as secret-bearing operator input, not a signed untrusted archive.
- [x] Restore preserves source and stable identity/membership/disabled state/settings/history. Old password/session/reset/setup/invitation/agent authority cannot regain access. Existing operator reset regains the same active account, not a replacement owner. Origin/project-root reassignment is explicit and historical authored content is preserved.
- [x] Old bindings, shared execution sessions, pending batches/cleanup and native ownership cannot cause native start/resume/attach/stop after restore. Every configured restored agent remains unavailable until deliberate Enable/Start; missing-grant default initialization cannot undo this. Retain audit/session history with cleanup neutralized, not falsely succeeded.
- [x] Restore message cutoffs/receipts, focused tasks, steering and authored invocation state cannot replay backed-up work after a fresh agent starts. Preserve completed history; interrupted/uncertain work is visible without fabricating success or loss of the original authored request.
- [x] Existing account recovery, ordinary hosted restart and standalone semantics remain. New CLI commands run before Runtime loading, expose no HTTP restore API, avoid secret diagnostics and describe omitted project/native files. No scheduler, cloud/SMTP, dependency/migration or installed-service changes.
- [x] Review author's focused backend/one-worker actual-cookie browser evidence and safe artifacts; independently run the smallest checks for remaining persistence/access/replay concerns. Required full CI is reused for broad verification, not duplicated locally.

## Evidence and findings

Source baseline is accepted pilot a10e3ee. Required checks and final source/base/CI/merge remain pending.

### Preliminary source checkpoint

The coordinator reviewed the initial uncommitted helpers while the writer was adding tests. These are open implementation findings, not accepted behavior:

1. Restore/startup serialization: the first startup guard runs before its lifetime lock, while restore did not yet hold the new destination's lock. A startup that passed the early check could otherwise reach copied state before sanitization. Hold the destination lock through restore publication and recheck completion after startup acquires its own lock. A controlled race/failure proof must establish no native/provisioning activity crosses this boundary.
2. Source/destination ancestry: reject either operation's overlapping source/destination trees, including a restore destination nested inside the backup. Merely refusing an existing final directory does not prevent modifying the original bundle by creating its child.
3. Copy/publication integrity: finish partial writes, close handles if a subsequent open fails, use nonredirected open descriptors and validate the actual copied payload against the manifest before sanitizing. A prior digest pass alone cannot prove the copied bytes are the same if input changes between validation and copy.

The writer has the findings and owns the minimum corrections/affected tests. No failing assertion or required gate is waived.

### Targeted bundled CLI verification

The coordinator passed a small esbuild CLI/asset-layout probe on the first compiled implementation. It creates only disposable owner state, bundles the CLI with installed dependencies, copies the actual shipped migration layout and synthetic package metadata, then invokes the real bundled `backup`, `restore` and `recover-account` commands. Both databases/profile/key were captured; schema assets and metadata resolved; identity/root reassignment, restored key rotation, unchanged source key and existing account-reset issuance passed. No Runtime assets were supplied or loaded. This is not a release build, tarball test, genuine model proof or chosen-host drill.

The first probe stopped before the recovery commands with setup403 because its virtual approved origin omitted the actual listener port. The private probe was corrected to use the same reserved loopback port for the origin/listener. Guards and product source were unchanged; the exact corrected probe passed. No application failure was waived.

Safe evidence: `/private/tmp/crew-db-recovery/packaged-layout.json`; compiled module fingerprint `28388067c11075e2e91a2549165bfef91555e5ff27f867a07a44095e44722eb4`. Its baseline Git head is the plan-only8b2ea7a with the reviewed uncommitted implementation; the fingerprint identifies tested compiled modules. Later source deltas are evaluated for whether they invalidate this specific packaging evidence.

## Final source review and independent checks

No actionable finding remains at source freeze. Initial findings1–3 are resolved: restore holds its destination lock across copy/sanitization/publication; startup rechecks completion under its lock; ancestry overlap is rejected; descriptor reads use no-follow/fstat, writes complete fully, handles close on failure, and actual copied bytes are checked before sanitation. Controlled lock/copy-drift/publication/stale-guard tests establish the boundary.

A further review identified that raw backup payloads contain historical authority and must not run directly. The final bundle hashes/validates a backup-payload marker, and hosted startup refuses it. An outer incomplete-marker check covers the pre-payload-marker creation window; the existing controlled boundary case proves it. Restore excludes this marker from runnable state. Active session audit records now get the restored conversation retirement cutoff, and raw SQLite handles close through nested finally paths.

The coordinator independently passed the final restore/startup lock/failure case (655ms), the account/history/PNG/focused-task/cursor and explicit fresh-work case (1095ms), and the existing operator-account recovery CLI case (623ms). Author's remaining recovery/disabled/corruption and existing hosted restart checks plus one production browser flow were reviewed and reused, not broadly duplicated. The focused-task fixture follows actual core sealing semantics; raw audit reads occur only before the live app starts.

After the payload guards, the exact targeted bundled CLI probe passed again: five captured files, supported shipped migration assets/product metadata, fresh-directory restore, stable identity, explicit replacement root, rotated restored key/unchanged source key and existing recover-account issuance. Current compiled fingerprint: `051ae1ad62b8ebb03042143350c07d06d1a3dd697a6eeace56f48ad5f5d69bfb`; safe evidence remains `/private/tmp/crew-db-recovery/packaged-layout.json`. This supersedes the first implementation fingerprint above for the final bundle format.

Visually reviewed the settled restored Conversation screenshot: retained original result/history, tiny existing1px image fixture, no credentials/proofs. Reviewed CLI flags, relative operator/account links and source/asset metadata paths. Guides explain separately backed-up project/native files, private secret-bearing bundles, per-account resets, original-worker isolation and manual Enable/Start. No Core/storage interface, migration, dependency, Runtime, new recovery UI, scheduler or provider change was introduced.

Required exact-head/current-base seven-job CI and feature-branch merge remain pending. This review is not a genuine model proof, chosen-host restore drill, main landing, release or deployment.
