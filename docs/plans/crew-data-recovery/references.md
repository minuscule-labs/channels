# Recovery source references

Crew source baseline: accepted pilot a10e3ee; Runtime pin c94c0e9. The existing `backupLocalLibSqlDatabase` is the single-database snapshot primitive; `local-paths.ts` supplies the lifetime product lock. Existing `recover-account` supplies same-account no-email password recovery. `snapshot-dev-data.mjs` is a UI-review copy and deliberately omits authority; it is not this recovery format.

Read-only Notes references at `ae69598a3ccf5260ce1b58530d20839e7f14488a`:

- `docs/implementation/trash-and-recovery.md`: retains content/history while revoked public share links stay revoked after content restoration. Crew's restored login/reset/invitation/native credentials need their own explicit invalidation; Notes trash is a different operation and no API authority is inherited from it.
- `docs/implementation/version-history-restore.md`: favors straightforward snapshots and inspectable history. Its content-version retention recommendations are not a database backup policy for Crew.
- `docs/implementation/integration-authorization-release-runbook.md`: requires verified provider backup/restore evidence around authorization changes. Notes uses a provider-specific Turso procedure; no portable two-database/attachment operator implementation was found in these references or copied into Crew. No provider or retention choice follows from this reference.

Packaging was reviewed directly in `scripts/build-release-package.mjs`: bundled CLI at `dist/bin/minu-crew-hosted.js`, migrations in `dist/assets/migrations/{channels,agent-host}`, metadata in `dist/release.json` and package `minuRelease`. Recovery must work with those paths without depending on a source checkout or loading Runtime. A targeted bundled-layout check addresses this contract; routine full release/packaging smoke is deferred to required CI.
