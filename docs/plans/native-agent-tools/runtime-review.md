# Runtime native read tools — independent static review

Result: no actionable findings in the reviewed seven-file change.

Target: `/private/tmp/runtime-native-agent-tools`, base `c94c0e94f60d52e433560218cd7b662e0482bec2`, branch `codex/native-agent-tools`, uncommitted diff SHA-256 `6d14405f225c526fdb0f8d581b0c9da577b2a7f90abfac7fbd51724296ea1a59`.

Reviewed the exact diff and relevant unchanged transport/manifest call sites. The shared invoker sends settled `revalidate` calls back to the current host; it rejects matching pending duplicates and changed arguments, retains the per-execution fingerprint bound, and checks execution/caller/reconfiguration cancellation before release. Default delegation replay retains its previous cached behavior. Raising the catalogue ceiling to eight preserves the declaration and request/response byte limits.

Pi already makes a fresh host request on every invocation. Claude uses the shared invoker and explicit SDK tool projections. Codex removes the trusted replay property from native declarations while retaining it in the invoker. All three persisted launch/manifest paths validate or normalize with the shared `hostToolDefinitions`; they retain replay policy for cold start/resume. Native tool projections do not expose the replay policy as a model argument.

Inspected added tests for host revocation after a completed read, pending duplicate rejection, fingerprint conflicts, six-tool limits/byte caps, Pi fresh callbacks, Claude native metadata plus replay, and Codex declarations. The reported 37 test passes are author evidence; this reviewer did not run tests or builds. `git diff --check` passed. No application source or repository documents were changed. Only this review report was written. This review does not establish genuine authenticated model acceptance, Channels authorization correctness, CI, packaging, deployment or platform parity.
