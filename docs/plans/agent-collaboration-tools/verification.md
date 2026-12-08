# Trusted agent autonomy verification

Implementation based on Channels `8d2912d` and Runtime `4ba4b34`. Runtime dependency: PR [45](https://github.com/minuscule-labs/runtime/pull/45), commit `65815a2a28526dc53378b12c13c89c3c598b0062`.

## Behavior and source review

One optional Workspace membership boolean, `manageChannels`, is default false. Only an active human owner/admin can change it; storage rechecks that administrator when approval commits. No capability matrix or per-channel exceptions were added. Existing participant reads and legacy Allowed delegation remain compatible. Approved agents receive broader Workspace reads and native collaborative writes; approval supersedes the old conversation task flag. Cross-Workspace actions, human impersonation and permission administration remain unavailable to the agent.

Reviewed source checks cover active identity/member/Workspace, inherited thread access, exact pending read revisions, current approval at each write/replay, recipient membership, deletion/lifecycle/task closure, owned Runtime operation/binding/lease and safe receipt projection. Read filtering precedes pagination; recent activity includes public thread replies and excludes canceled/private steering rows. Agent writes neither join a roster nor invoke human autostart. Task creation is still bounded and same-agent, with no recursive focused delegation. Saved catalogue generation is 4; existing sessions require explicit New session with context.

## Focused local checks

- `pnpm exec tsc -b packages/control packages/storage-drizzle`: passed, including dependencies.
- Eight affected native/context/thread test files: 59/59 passed. Subsequent approval HTTP-boundary, SQLite reopen and transport-capacity additions passed in their focused runs (62 unique affected cases across those files plus the new core file). Native approval covers real callback dispatch, attributed post/thread/report, exact retry, changed-payload rejection, no joining/startup, and revoke. SQL/memory tests also exercise approved task creation without an Allowed flag.
- Selected Relay Workspace-local routing/prompt check: passed with the new autonomy and recent-review guidance.
- Additional shared human thread/report/membership persistence checks: 17/17 passed.
- `pnpm web:check`: passed.
- Focused browser coverage: existing task navigation and legacy result/Close checks passed. New approval/human-task flow passed, including persistence, chosen agent/title, source message, a committed-but-lost start receipt, frozen retry payload and exactly one task. Fixture exercises actual UI/client/control/core wiring; it deliberately executes no model worker. Representative desktop/mobile dialog screenshots were captured for inspection. No whole browser suite or local packaging/release suite was run.
- Runtime affected core/Pi/Codex/Claude builds passed; four explicit host-tool test files passed 38/38. Nine declarations reach each adapter, count 13 and oversized declarations reject, and existing byte/concurrency/cancellation/revalidation behavior remains covered.

## Genuine model acceptance

`MINU_RUNTIME_ROOT=/private/tmp/runtime-trusted-agent-autonomy MINU_NATIVE_TOOLS_KEEP_EVIDENCE=1 node scripts/smoke-native-collaboration-tools.mjs <adapter>` passed for Pi, Codex and Claude Code. Actual native calls: Pi 13, Codex 13, Claude 12. Each used all nine tools, reviewed a channel where the agent was absent from the roster, retrieved a random persisted decision and source link, posted as itself, created/read/reported an ordinary discussion thread, and completed/reported one focused task without enabling a conversation flag. Each started exactly two disposable workers (main plus one explicit focused child). No host or cleanup errors; all workers destroyed. Foreign-Workspace canaries remained absent. Sanitized counts are in `native-model-evidence.json`; provider diagnostics and raw transcripts are not committed.

These real flows used the same authorization/execution implementation, before metadata-only pin/documentation/test additions and the subsequent native thread-origin presentation correction. The latter received focused memory/SQLite and browser verification; paid model flows were not repeated for the label-only correction. They are source-checkout model acceptance, not installed-product or release acceptance. Revocation and malformed-authority races are deterministic checks, not a claim about a revoked model forgetting delivered content.

## Corrected findings during verification

Initial focused tests found a duplicate target in final post authorization and a missing SQL projection of the approval field; both were fixed and rerun. Native thread attribution uses the existing API source plus native transport, actual agent identity and captured public name, preserving the existing SQLite source CHECK. A final presentation review added the native-name label; the affected memory/SQLite and browser checks passed again, including a non-participating creator. The new Runtime cap required updating an old eight-tool expectation; the affected Pi checks then passed. The browser fixture uses a loopback URL with the original host for intercepted requests because Node DNS does not resolve the test localhost alias. Its controlled checkbox assertion waits for confirmed asynchronous state. A first Pi acceptance attempt mistakenly treated an interim tool post as final; the harness now waits for the response to the actual trigger and all three final flows passed.

## CI migration-fixture correction

The first combined Linux CI run exposed 12 historical migration cases that seeded old schemas through the current DAL or compared all columns without allowing for the new default-off membership field. Corrected historical membership seeding to use original SQL columns; the complex legacy-task fixture supplies the new field only while seeding and removes it **before** the real production upgrade. Pre-feature snapshots retain equality checks for the old columns and separately assert `manage_channels = 0`. All 12 failing upgrade cases passed locally, including refused/atomic legacy-task upgrades and restart history preservation. Production authorization/migration logic was unchanged by this correction.

Runtime Linux and macOS CI passed after a retry was requested for a macOS runner-capacity failure. Channels Linux verification and package/install smoke passed at `a6423ce`. Broader browser checks then identified five existing menu/link expectations affected by the new action; all five passed after updating the expected task entry and removing the duplicate Agents link. macOS also exposed an existing Unicode-search test whose short `cafe` term could match a generated link ID; a non-hex word now scopes that assertion, and both affected memory/SQLite cases passed. These final corrections received focused browser and type checks; final-head CI remains the integration gate.

## CI and limits

Ready PR CI is the broad integration/platform gate. No merge, tag, release, install, production approval change or live session replacement is part of this implementation. Primary dirty checkouts are preserved. This report contains author verification and source review; no independent review is claimed.
