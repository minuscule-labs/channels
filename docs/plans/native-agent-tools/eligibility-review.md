# Native delegation eligibility — narrow independent static review

Result: scoped PASS; no actionable finding in the two-file correction against `1af899e73a41282f8c66de9cf7ed6cda55b253f3`.

Reviewed only `packages/control/src/agent-host.ts` delegation branch and the added `packages/control/test/native-conversation-tools.test.ts` regression, plus the unchanged eligibility helper needed to assess the guard. Exact two-file diff SHA-256: `283f1591fd90228e6d79f58dea95eaefdaf520850ca0c6bfc336091725284b84`.

The dispatcher now applies the same `nativeTaskToolOptions(runtime)` eligibility policy used for declarations before it parses/admit-executes a delegation. A finite-only harness without a valid native maximum can still own the five read callbacks, but a forged delegation cannot reach `invokeNativeTask` or the source task-create operation. Missing Runtime also fails closed. Unbounded/legacy-default capability and finite capability with a supported maximum retain their existing helper result and therefore their normal delegation path. The read branch is unchanged.

The regression uses Allowed task policy, an active read-capable session declaring five tools, and a successful actual native message read. It then sends the otherwise-valid forged task through the real callback transport, requires 503 and verifies the source task-create counter remains zero. This distinguishes harness eligibility from policy denial and does not mask the defect behind a declaration-only assertion.

No tests/builds or source changes were performed by this reviewer. `git diff --check` passed. Root-reported focused executions, prior full static review, paid model acceptance and CI remain separately attributed; no broader new acceptance is claimed. Only this report was written; read-only ownership is released.
