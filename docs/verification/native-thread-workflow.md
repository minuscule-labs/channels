# Native focused-task verification

Source follows manual reports #123 (`13b2396`) and pins Runtime #35
(`53893365fe482e1c44f6eb406c0d93fb4af51ebc`). Installed v0.0.48 is unchanged.

Focused checks cover strict brief/result fields, default-deny policy, current
membership and policy on retries, independent child context, atomic five-open
quota, multiple tasks on one root, one seed/result/report, human idle-only Close,
SQLite reopen and legacy migration preservation. V1 assumes one local controller;
separate-process stress testing and advanced recovery are deferred. Controlled native integration
checks same-session parent continuation, result retry, Stop and policy revocation.
Browser interaction covers policy, brief/start, progress/result/Close and unknown
creation across reload. Only one browser worker runs per fixture.

The original real-agent wiring check (before the public-context default change)
uses the local authenticated Pi model
`openai-codex/gpt-6.1-sol`. A main agent invokes the native tool, its separate child
runs the specified test, a single linked result reaches main, and the original
main session continues. That historical brief-only run excluded parent, sibling
and private Runtime sentinels. It does not verify the new public-context default,
Opus or another adapter's native invocation support.

The first real-agent attempt exposed an ambiguous result type: a child returned
an object for `testedState`. The strict boundary returned Blocked. The final
private task instruction specifies field types; it does not silently coerce a
malformed result into a passing check. Public messages show readable task/result
content while structured accepted data remains in task metadata.

Artifacts and reproducible scripts live in
`/Users/davidkennedy/Workspaces/minuscule-labs/artifacts/native-thread-workflow-20261129/`:
`real-agent-evidence.json`, `real-agent-check.mjs`, Testkit screenshots, accessibility
snapshot, `ui-evidence.json`, source/CI/merge receipts when available. Screenshot
fixtures perform collaboration writes but run no model; they are separate from
the actual-agent evidence. All verification data is disposable.

Focused passes are not a full-suite pass. Required combined PR CI supplies broad
integration, browser shards and packaging verification. No local release check,
tag, install, service restart or production update is part of this source delivery.

The default-context follow-up is verified by the existing normal-thread snapshot
checks, memory/SQLite task persistence and retry/reopen checks, and controlled
native execution proving public parent context reaches the child while sibling
and private Runtime history remain excluded. Required follow-up CI supplies the
combined integration and packaging gate; no new genuine-model run is claimed.

Follow-up local checks passed: `pnpm exec tsc -b packages/control --pretty false`,
`pnpm web:check`, and the existing `threads.test.js` (Core), `thread-tasks.test.js`
(Storage Drizzle), and `native-thread-tasks.test.js` (Control). The SQLite case was
rerun after normalizing its test expectation for omitted optional JSON fields.
Browser behavior remains in the existing focused-task spec for required CI.
