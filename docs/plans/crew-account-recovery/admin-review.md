# Independent workspace administration review

Reviewed 4 December 2026 on corrected account source `481cccc` plus the Stage C change. No actionable finding remains at this checkpoint.

Checked the narrow Core/public-store operation, private account/session wrapper, closed HTTP paths, role/timestamp expectations and member UI. Only the current owner can change another active human's member/admin role. Explicit transfer promotes the active target and makes the actor an admin atomically, preserving an owner. Existing generic local membership/removal policy is unchanged.

The private transaction holds the original durable session/account and the active target Team binding/user/provisioning across the public write. Public workspace, actor/target identities and membership state are validated in its transaction; the admission callback rechecks private authority and expiry after awaited public reads. A transfer's successful response does not incorrectly require the former owner to retain owner permissions. Workspace authority does not grant global account recovery.

Reviewed original-session substitution, active account/identity/membership denial, stale-role/timestamp rejection, strict request fields/Origin, and rollback if the second transfer write fails. The coordinator independently ran the two focused rollback and final-session/expiry cases; both passed. Author's remaining focused backend and one real-cookie browser evidence is in [admin-summary.md](./admin-summary.md).

Visually inspected the settled members-only transfer confirmation and new-owner view. The confirmation identifies the immutable account name and explains the actor's resulting admin role. Screenshots exclude invitation proofs. Mutation controls remain pending until acknowledgement or authoritative refresh; uncertain grants are not automatically replayed. Notes access-list refresh/identity patterns were read as references, with different role/email semantics explicitly documented.

Documentation command/link/permission descriptions and whitespace were reviewed. Required exact-head/current-base CI remains pending; this is not deployment, release, SMTP or database restore acceptance.

The parent account CI fixture repair `ad590ae` was merged as `0278b5b` without a product change in this slice. The coordinator independently passed the one ownership browser case using the selected CI Team ports29432/29433 (one worker,3.0s). Source guards/assertions and default local fixture ports are unchanged. Parent CI and this slice's later exact-head/current-base verification remain required.

Author follow-up on combined source `44f3d48` after parent account refresh fix `8ab80a3`: profile saves alone refresh the child panel through `profileRevision`; role acknowledgements still refresh their own panel revision and parent role-key state. Sequential production web typecheck/build and only the ownership browser flow passed (one worker,29432/29433,3.1s). All role/transfer/former-owner assertions were retained. No source correction was required; this is author verification, with final exact-head CI still required.

Parent account test-only correction `c562be6` is included. Controlled current/accepted-baseline proof showed the existing sound case could send a gesture before app readiness. Reviewed the three-line loaded-screen barrier; product sound code and all original assertions/timeouts are unchanged. The parent's exact corrected case passed6.3s. No additional admin test run is needed for this test-only/documentation delta; fresh combined exact-head/current-base CI remains required.

Stage B is now accepted in pilot9e14d40: exact parent sourcec562be6 passed all seven required jobs in CI47451350442, attempt1. Merging that accepted pilot ancestry into this slice as54e1e2c produced no content change. PR171 now targets that accepted pilot; focused evidence remains applicable, with fresh required combined CI before its integration merge.
