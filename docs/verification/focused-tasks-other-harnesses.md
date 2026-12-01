# Focused-task delegation across harnesses

2026-12-01. Source implementation and focused local verification in isolated
Channels and Runtime worktrees, both on `codex/focused-task-harnesses`.
Channels baseline: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`.
Runtime baseline: `8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340`.
Runtime is proposed in [Runtime PR #38](https://github.com/minuscule-labs/runtime/pull/38),
commit `7e5362766a977757eae02019d7ef54a372a373f8`. Its required Linux/macOS CI passed.
At the owner's request, the dependent Channels PR #140 is ready for review and
pins that published Runtime PR commit so combined CI verifies the implementation.
Runtime must merge first; reconcile the pin with the exact merged commit before
Channels merges. The earlier draft retained the old pin and skipped its runner jobs.
PR preparation fast-forwarded Channels to main `0ff12c3`; the affected control
build and all 18 callback/coordinator checks passed again on that base. No merge,
release, package installation or service restart occurred.

## Result and native duration decision

Both Codex and Claude Code completed a genuine disposable Channels workflow:
the native main agent called the delegation tool, a separate same-agent child
ran `node --test check.test.cjs`, one durable linked report returned, and the
original main Runtime session continued. Main sessions received the declaration;
children did not. Both child tool outputs show one passing Node test, not merely
a model's success assertion. The synthetic test file's SHA-256 is
`6eeca4e8666b81ee673f78722d5cc8153ee4cdfe00e9d588dcb59ca20f008004`.

- [Codex native evidence](focused-tasks-other-harnesses/codex-native-evidence.json):
  codex-cli 0.167.0, recorded model `gpt-6.1-sol`, high effort. Command execution is
  corroborated by the owned child native history and output. One report and two
  distinct Runtime sessions were asserted.
- [Claude native evidence](focused-tasks-other-harnesses/claude-native-evidence.json):
  Claude Code 2.1.311, SDK 0.3.321, observed model `claude-opus-5-5`; reasoning was
  not verified. The owned child Runtime tool history corroborates Node exit 0,
  tests 1, pass 1, fail 0. The original parent session continued after one report.

Claude's MCP path has a mandatory native maximum of 2,147,483,647 ms, about 24.9
days per tool call. The owner explicitly approved **Proceed with the documented
limit** on 2026-12-01. Workspace deadlines and cancellation still apply;
Indefinite removes the Channels/Runtime deadline but not the native ceiling.
Channels includes this limit in Claude's tool description. No extra permission
switch or per-task approval was introduced. The bridge requires the verified
Claude engine floor of 2.1.311 for host tools; older engines fail before prompt
dispatch rather than ignoring required metadata or deadline behavior.

## Boundary checks

The shared HTTP helper owns upstream sockets through cancellation. The shared
invoker retains bounded matching native-call responses, rejects conflicting reuse,
and fences execution end, callback revocation and caller abort. Callback targets
remain volatile and exact-owner/generation scoped; no administrative key is
installed in the model or persisted in native declarations.

Codex's asynchronous server-request handler keeps notifications and control
requests draining while a callback waits, correlates exact native thread/turn/call
to the Runtime operation, and preserves unknown-approval refusal. Tests cover lazy
allocation, owner rejection, live consumer reconnect and supported Darwin managed
cold resume without creating a second native thread.

Claude's real SDK/native engine was separately tested with a local synthetic
provider. The metadata key `claudecode/toolUseId` is matched to the ordered
observed top-level tool call. Original JSON schemas are preserved and validated.
Full native permissions do not bypass host denial. The session-specific server
name stays stable across cold resume; callback authority is freshly configured.
Bounded native-call tombstones reject a delayed ID reused by a later turn.

The Channels callback now clears its four-minute timer after parsing. Controlled
timers demonstrate long execution without sleeping, while incomplete bodies
still expire. Revocation cancels only the relevant binding's active calls.
Existing coordinator checks cover Workspace deadlines, permission revocation,
context boundaries, retry/report identity, main continuation and no nested tool.
A known native maximum allows registration with disclosure; a finite-only adapter
with no valid maximum starts normally without advertising an unsupported task tool.

## Checks actually run

| Repository | Check | Evidence |
| --- | --- | --- |
| Runtime | `pnpm exec tsc -b packages/runtime` | Final combined public exports and all adapter dependencies passed. |
| Channels | `pnpm exec tsc -b packages/control` | Passed after the final declaration/capability wiring and opt-in test source. |
| Runtime | `node --test packages/claude-code/dist/test/host-tools.test.js` | Final 11 passed: schema, native metadata/authority rejection, stale ID reuse, revocation, limit declaration, old-version refusal, real SDK/native continuation, read-only and full native modes, interruption, managed reconnect/cold resume. |
| Runtime | `node --test packages/claude-code/dist/test/managed-store.test.js packages/claude-code/dist/test/managed-session.test.js packages/claude-code/dist/test/worker-bridge.test.js packages/claude-code/dist/test/runtime.test.js` | 96 passed. Broadened to these affected files for shared persistence/ownership contracts; reused for subsequent host-tool-only hardening. |
| Runtime | `node --test packages/codex/dist/test/host-tools.test.js` | Final 7 passed on Darwin, including the new managed cold-resume case. That case is explicitly platform-gated elsewhere by the existing adapter eligibility. |
| Runtime | Core invoker and Codex RPC files | 5 and 9 passed respectively, still applicable after test/doc and capability-type additions. |
| Runtime | Affected Codex managed-store, pending-worker, worker-bridge and runtime files | 430 passed at normal runner concurrency. This was justified by changed shared manifest/RPC/lifecycle contracts; passing suites were not repeated for test/doc-only deltas. |
| Runtime | Pi `test/host-tools.test.js` | 8 passed after extracting the unchanged HTTP helper, including existing worker/extension/native SDK checks. |
| Channels | `node --test packages/control/dist/test/native-thread-tools.test.js packages/control/dist/test/native-thread-tasks.test.js` | Final 18 passed, including known/unknown native-limit behavior and normal task/report/continuation. |
| Both | Genuine acceptance launchers in disposable fixtures | Codex and Claude each passed; linked JSON above includes model, session/result references, actual child output and test-file hash. |
| Channels | New `native-thread-harnesses.test.ts` | Compiled. Default execution intentionally skipped both genuine-model cases. The corresponding preliminary acceptance launchers supplied the actual model evidence above; the new opt-in test was not rerun merely to repeat those passing model flows. |
| Both | `git diff --check`; relative documentation links | Passed. |

The genuine runs preceded final native-ID tombstone hardening and the conservative
Claude version guard. Those deltas have focused regression coverage; normal calls
with the recorded unique IDs and supported version are unchanged. These records
do not claim exact final packaged-artifact acceptance. Final source hashes are
recorded locally at `/private/tmp/focused-task-harness-source-hashes.json`.

## Corrections and limits

The first Claude managed cold-resume check exposed stale duplicate tool names
when the server namespace was generated afresh. It was fixed by deriving the name
from the actual native session identity; the passing check verifies exactly one
native tool declaration and the same native history across cold resume. A related
TypeScript default-parameter type was corrected before the passing build.

A separate genuine Codex cold-resume probe was refused because its disposable
registration had already been explicitly fenced by cleanup. No model turn was
sent by that probe; it is not reported as passing. The controlled supported
managed-resume check supplies the new-feature resume evidence. The real Codex
main/child/report/continuation check remains a distinct passing observation.

Initial acceptance-launcher path corrections occurred before Claude model input.
The first Codex implementation also corrected an internal callback-target request
type before its passing checks. Installation used frozen dependencies/local cache;
Claude makes the already-cached MCP SDK an explicit dependency for exact JSON
schema registration. No credential values were included in the evidence files.

No browser behavior changed, so no browser suite ran. No workspace-wide test run,
release check, tag dry-run or routine packaging smoke was used. Required combined
CI, merged Runtime source/pin, package/release gates and installed-session adoption
remain pending. Focused passes and genuine development fixtures are separate from
those gates.

## Reproduce an explicit genuine check

After building the reviewed Runtime and Channels control packages, opt in to one
adapter using its installed login (this makes real model calls):

```sh
MINU_RUNTIME_ROOT=/absolute/path/to/built/runtime \
MINU_REAL_FOCUSED_TASK_ADAPTER=codex \
node --test packages/control/dist/test/native-thread-harnesses.test.js
```

Use `claude-code` for the other adapter. The test creates an ephemeral in-memory
Channels conversation and a temporary working folder; it does not post into a
user's saved Channels conversations. Ordinary CI/default tests do not opt in.

See the [implementation plan](../plans/focused-tasks-other-harnesses/plan.md).
