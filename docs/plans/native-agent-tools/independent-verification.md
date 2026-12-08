# Native-agent-tools control: independent focused verification

Result: PASS for the assigned control/Relay execution scope. This is not full-suite, live-model, CI, release or deployment acceptance.

## Attribution and immutable source target

Verifier: local Runtime/read-tools subagent, executing root-authored Channels control independently. This agent authored the separate Runtime change and acceptance script; neither is represented as independently verified by this report. The backend/storage and paid-model results are reused only as separately attributed evidence, not rerun here.

Checkout: `/private/tmp/channels-native-agent-tools`, branch `codex/native-agent-tools`, HEAD `20b86614d1e2f459b55ad8d98ff2491c93aa1df2` plus tracked/untracked implementation.

Before/after source checks covered all 24 non-documentation implementation/test/script files, including untracked files, and `runtime-source.json` separately. Documentation excluded. Exact inventory: `/private/tmp/native-agent-tools-control-before.json`.

- 24-file code fingerprint (SHA-256 of sorted compact JSON path/hash records): `b005fbc34fc1359156f5e8b3d959cc43fdad8e92f2642258625c66f9c09c9eb1`.
- 25-file fingerprint including Runtime pin file: `54fd01942e9c68b84f68b368ff316c6ea16d49fed85c4f0014bf41222f11fedf`.
- Runtime pin: `d5a2e10df0670e89622b033f2cfe48711bddd569`.
- Runtime pin file SHA-256: `c1dbcc17ef0300bace618aec650866b8575539aa216ce307d7d66d7fe17ce1ae`.
- Source inventory/bytes and pin remained identical before checks, after initial checks, and after the isolated Relay rerun. No source edit occurred.

## Scope and commands actually run

Changed behavior: privileged native read callback wiring in main/thread/focused sessions; current identity/configuration/binding/lease/target/scope fences; strict schemas; old catalogue guidance; bounded callback capacity preserving child reads while parent delegations wait; retained delegation and truthful Relay guidance. The smallest useful checks were an affected control compile, the two native-tool files, two representative delegation cases and one modified guidance case.

All commands ran from the explicit checkout above:

1. `pnpm exec tsc -b packages/control --pretty false` — PASS (exit 0).
2. `node --test packages/control/dist/test/native-conversation-tools.test.js packages/control/dist/test/native-thread-tools.test.js` — PASS: 17/17, 0 failed/skipped, 2043.28 ms. Includes 10 native conversation cases and 7 native callback/task transport cases. Actual assertions include target revocation and final binding-read scope retirement, thread Stop revocation, focused-task native reads, independent read/delegation policy, and four waiting delegations retaining child read capacity.
3. `node --test --test-name-pattern='native main turn delegates|policy revocation while child' packages/control/dist/test/native-thread-tasks.test.js` — PASS: 2/2 selected cases, 0 failed/skipped, 747.31 ms. No repeat of the full delegation file.
4. `node --test --test-name-pattern='relay routes Workspace-local handles to stable agent identity ids' packages/relay/dist/test/relay.test.js` — first attempt failed before behavior assertions because its loopback fixture received `listen EPERM: operation not permitted 127.0.0.1`. Reran only this exact command with local loopback permission escalation: PASS 1/1, 0 failed/skipped, 146.68 ms. No source/test modification or assertion relaxation.

Total successful focused behavior checks: 20. The single sandbox-denied fixture attempt is disclosed and is not counted as a product pass or an unexplained flaky retry. No additional broad tests, paid model calls, browsers, fixtures against production data, dependency installs, merges/commits, service updates or release gates were performed.

## Remaining boundaries and handoff

The checks exercise controlled transport/Runtime fixtures and ordinary collaboration storage, not authenticated remote model behavior. Root's genuine Pi/Codex/Claude runs, backend/storage verification, Runtime author tests and independent static review remain separately attributed. A focused control pass is not a full CI or release pass. Documentation/release-pin provenance is root-owned; the unchanged pin was recorded, not independently release-approved.

All launched test processes completed and test-owned fixtures closed through their test teardown. Only ignored compilation artifacts and this `/private/tmp` verification evidence/inventories were written. Source/test/build artifact ownership is RELEASED to root. No further checks or source edits are active.
