# Focused verification

Date: 2026-12-04. Node v22.23.0, macOS. Source targets and final file hashes are
recorded in [implementation.md](implementation.md) and
[source-inventory.json](source-inventory.json). Focused passes are not a full-suite,
CI, release or installed-product pass.

## Backend author evidence

The backend agent ran `pnpm exec tsc -b packages/core packages/storage-drizzle
--pretty false` and explicit affected test files. Passing cases:

| File | Passed | Scope |
| --- | ---: | --- |
| `packages/core/dist/test/agent-context.test.js` | 3 | Internal-only transport/strict bounds, deterministic disconnect before final revision admission, final multi-target authorization after target removal. |
| `packages/storage-drizzle/dist/test/agent-context.test.js` | 7 | Both adapters: access before pagination, thread inheritance, visibility/continuation, exact-revision edit/removal races, byte limits; SQLite reopen preserves history/seals and revoked access. |
| `packages/storage-drizzle/dist/test/message-search.test.js` | 13 | Existing human search compatibility, both adapters and HTTP. |

The existing human HTTP case and native HTTP tests initially encountered sandbox
loopback EPERM and were rerun with loopback access. A first error-message assertion
was corrected to the actual fixed generic contract. No failed check is counted as
passing without its affected rerun. Native reopen and final authorization tests
ran separately with explicit name filters rather than repeating passing suites.

## Root control and Relay evidence

`pnpm exec tsc -b packages/control --pretty false` passed. This compiles affected
dependencies, not every workspace package. The explicit native control files
passed 34/34 before the final admission-pool correction:

```sh
node --test packages/control/dist/test/native-conversation-tools.test.js \
  packages/control/dist/test/native-thread-tools.test.js \
  packages/control/dist/test/native-thread-tasks.test.js
node --test --test-name-pattern='relay routes Workspace-local handles' \
  packages/relay/dist/test/relay.test.js
```

The Relay case passed 1/1. New control coverage includes main reads with delegation
disabled, denied targets and forged authority, configuration/membership/lease/
replacement revocation during held reads, target-roster removal after source
admission, turn retirement during the final binding read, ordinary-thread Stop
revocation, and focused-task actual-operation/lease reads. Existing delegation
context, retry, policy revocation, stop, native-limit and deadline cases remained
passing. Diagnostics/adoption and bounded untrusted native input are covered.

The first control run passed 29/32; three new fixture assertions were wrong: a
workspace search correctly also matched the newer caller question, and binding
mutation used an insert-only fixture method. Corrected them to search-result
membership and actual lease takeover/session replacement operations. The three
affected cases passed on filtered rerun; the subsequent combined 34/34 run also
passed, including the two new authorization race regressions.

Final review then found that four waiting task callbacks could starve child reads.
Only `native-thread-tools.ts` and its focused test changed after that combined run.
Affected control compilation and that file passed 7/7, including four held task
calls, a successful child read, fifth-task rejection and bounded read capacity.
The other 28 native context/delegation cases remain applicable by unchanged
authority/operation code. No broad suite was repeated by habit.

## Runtime author and independent static evidence

Runtime author compilation:

```sh
pnpm exec tsc -b packages/pi packages/codex packages/claude-code --pretty false
node --test packages/core/dist/test/host-tool-invoker.test.js \
  packages/pi/dist/test/host-tools.test.js \
  packages/codex/dist/test/host-tools.test.js \
  packages/claude-code/dist/test/host-tools.test.js
```

37/37 passed, zero skipped. Coverage includes read replay after host denial,
pending duplicates, conflicting arguments, physical cancellation/reconfiguration,
six-tool declarations, byte/schema caps and adapter private-policy projection.
Independent static review found no actionable Runtime defect; see
[runtime-review.md](runtime-review.md). Final Runtime pin d5a2e10 adds docs only
to tested/reviewed code commit 7cb8581; those code results remain applicable.

Independent Channels static review found no remaining actionable finding after
the capacity fix. It inspected all 24 changed/new non-doc code/test/script files,
including untracked files and the acceptance script, and ran no tests/builds.
See [review.md](review.md). No global atomic transaction across collaboration and
private host databases is claimed; each release boundary rechecks its authority.

## Independent control execution

A local verifier who did not author the control/Relay or backend implementation
ran affected control compilation, the 10 native-conversation cases, all seven
callback transport cases, two selected delegation/context-policy cases and the
single affected Relay guidance case: **20/20 passed**. The verifier had authored
Runtime and the acceptance script; that authorship is explicitly outside this
independence claim. No backend/Runtime/model/broad checks were repeated.

The Relay case first hit sandbox loopback EPERM before assertions, then passed
on the exact scoped rerun with loopback access. No source/assertion fixes were
made. Pre/post inventory was unchanged at 24 code files fingerprint
`b005fbc34fc1359156f5e8b3d959cc43fdad8e92f2642258625c66f9c09c9eb1`,
or 25 including the final pin at
`54fd01942e9c68b84f68b368ff316c6ea16d49fed85c4f0014bf41222f11fedf`.
Exact commands and released artifact ownership are retained in
[independent-verification.md](independent-verification.md).

## Genuine native model acceptance — root execution

Root inspected and ran the new script against each installed authenticated
harness with fresh synthetic data, a scratch working directory and a single owned
main worker. Existing auth was used through supported native paths; none was read
or printed. All three flows passed on their first attempt:

```sh
MINU_RUNTIME_ROOT=/private/tmp/runtime-native-agent-tools \
  MINU_NATIVE_TOOLS_KEEP_EVIDENCE=1 \
  node scripts/smoke-native-agent-tools.mjs pi
# Same command with codex and claude-code, each with its own disposable fixture.
```

| Actual adapter | Discovery | Search | Full reads | Thread list | Inspect | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Pi | 2 | 5 | 3 | 1 | 1 | 12 |
| Codex | 2 | 5 | 3 | 1 | 1 | 12 |
| Claude Code | 2 | 5 | 3 | 1 | 1 | 12 |

Each real model received topic clues without target IDs or answer tokens. It
followed one-item discovery/search/full-read pagination, recovered three random
answers placed beyond search excerpts (including a thread reply), and returned
their exact persisted message links. Trusted callback receipts established actual
tool use and active-operation correlation. Same-Workspace denied and foreign
canaries were absent from results and final answers. Per-read assertions checked
no unexpected posts, resources, human acknowledgments, cursor or binding-identity
movement. Each flow started one worker, reported zero host/cleanup errors and
confirmed test-owned worker destruction before writing synthetic evidence.

[native-model-evidence.json](native-model-evidence.json) retains sanitized counts
and source metadata only; raw native diagnostics/authentication are not included.
Runs used Channels base20b8661 plus then-current source and Runtime7cb8581; the
recorded Channels pin still showed c94c0e9 while the script deliberately selected
the reviewed new Runtime via MINU_RUNTIME_ROOT. Final pin d5a2e10 names identical
Runtime code plus docs. Later product-code deltas were the separately verified
task/read pool correction and delegation-eligibility guard; the unchanged valid
main-read model flows were not repeated for those admission-only corrections. Main-session model evidence does not substitute for the
deterministic ordinary-thread/focused-task, revocation or old-session checks.

## Remaining evidence boundaries

Required CI and release/install gates are separate. No production data, keys,
workers or installed application changed. No full workspace/web/browser suite,
release check, tag dry-run or packaging smoke ran. No new UI behavior or migration
was introduced, so browser/layout checks were unnecessary. Genuine main-session
model calls were verified for all three adapters on this host; real-model
thread/focused callers, cross-platform acceptance and installed old-session
adoption are not claimed. Source-level thread/focused/adoption paths are covered
by the explicit control tests above.

## Final eligibility delta and CI

Runtime exact-target CI47467381627 passed both Linux/macOS verification at
d5a2e10. Channels1af899e CI had Linux verification green while other jobs
continued; those results are not substituted for corrected-head CI. Root added
one dispatch eligibility guard and one regression after that target. Affected
control compilation passed; native main-read plus unsupported-delegation cases
passed2/2 with an explicit name filter. The new case confirms read success while
unsupported delegation rejects before any source write, even when task policy is
Allowed. Existing native context/delegation coverage now comprises36 unique
cases including this addition. Independent narrow static review passed with no
additional findings: eligibility-review.md. All other source data/authorization/
adapter code is unchanged; no extra paid model runs or broad local suite was
needed. Current final inventory is source-inventory.json. Required Channels CI
runs on the new head; installed/release acceptance remains separate.
