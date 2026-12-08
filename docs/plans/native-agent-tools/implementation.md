# Implementation handoff

User approved the plan on 2026-12-04. The Channels engineering agents completed
preflight/planning but were blocked by stale injected scope restrictions. The user
authorized implementation in the originating chat; root took over source/check
ownership and posted that transition in the canonical Conversation. Existing
production agents were not repurposed to bypass their restrictions.

## Source targets

- Channels: branch `codex/native-agent-tools`, isolated
  `/private/tmp/channels-native-agent-tools`, base
  `20b86614d1e2f459b55ad8d98ff2491c93aa1df2` after fetching current main.
- Runtime: branch `codex/native-agent-tools`, isolated
  `/private/tmp/runtime-native-agent-tools`, base
  `c94c0e94f60d52e433560218cd7b662e0482bec2` from that Channels pin.
- Runtime code commit `7cb85814cc3a2c1e7ed21fc6b40fdc6474996f27`; final pin
  `d5a2e10df0670e89622b033f2cfe48711bddd569` adds documentation only.
- Final 25-file non-documentation inventory is [source-inventory.json](source-inventory.json),
  SHA-256 `24bb67e2273dc1071e4b32b4838f28f593b0bc1b6fb46c5ccce458016e1051ee` (including the final two-file delegation-eligibility correction).
  The initial independent Channels review covered the 24 code/test/script files,
  with the final two-file correction reviewed separately below;
  the final runtime-source.json pin is the extra inventory entry.

Primary Channels and Runtime dirty checkouts were preserved. Dependencies were
installed from frozen lockfiles into the isolated worktrees with install scripts
disabled; no dependency, lockfile, schema-migration or packaging-entry change.

## Resulting behavior and files

`core/src/agent-context.ts` defines strict bounded native read contracts, safe
projections, source links and continuation. Core client/service/internal HTTP
routes expose reads and a separate bounded final authorization helper only to the
authenticated agent host, rejecting browser actor authority. Memory storage and
`storage-drizzle/src/agent-context.ts` apply current agent/Workspace/parent access
and native message visibility before pagination. Native indexed search extends
the existing search query with a distinct caller-access predicate, leaving the
human author filter and external API semantics unchanged. Atomic final admission
checks current resources and seals the exact selected message revisions.

`control/src/native-conversation-tools.ts` declares five read tools with private
revalidation policy; the existing main-session task tool remains separate.
`agent-host.ts` supplies the catalogue at main/thread/task session creation,
derives authority from the actual active binding and turn, repeats complete
private checks, and performs final source authorization of all returned streams.
Safe availability reuses the existing inspection/projector/probe limits. Focused
execution acquires/renews its own lease and owns/revokes its callback separately
from later ordinary thread delivery.

`native-thread-tools.ts` versions the immutable catalogue, preserves task retry
semantics, bounds parsing/response bytes and splits four waiting task slots from
four read slots. One call per binding and eight total keep physical work bounded
without starving child reads behind waiting parent callbacks. Diagnostics expose
recorded catalogue adoption, and Relay guidance describes tool availability,
pagination and untrusted fetched history without claiming absent tools exist.

Runtime's shared definition/invoker adds `replayPolicy: "revalidate"`, max eight
declarations with unchanged byte caps, and fresh settled-read callbacks. Pending
duplicates and conflicting argument reuse reject. Delegation retains its prior
cache semantics; Codex strips the private policy before native declaration. Pi
and Claude reuse their existing transport paths.

## Attribution and review

Backend code/checks were authored by the local backend agent; control/Relay code
and integration checks by root; Runtime code and the smoke script by the local
Runtime agent. Independent static review covered Runtime and the full Channels
delta. Interim review identified the stale-scope and target-revocation races;
both were fixed with deferred-read regressions. Final review identified task/read
slot starvation, fixed with independent bounded pools and a four-parent/child-read
regression. [review.md](review.md) and [runtime-review.md](runtime-review.md) retain
independent static evidence. Execution evidence is separately attributed in
[verification.md](verification.md).

## Availability and remaining gates

The implementation and genuine model evidence are working-source results. No
installed service, live worker, production permission, merge, tag or release was
changed. Old sessions preserve their saved tool declarations; explicit **New
session with context** adopts the catalogue after deployment. Required combined
CI, merge/release and installed-product adoption remain normal separate gates.

## Final delegation-eligibility correction

After the initial committed target1af899e, root identified an eligibility regression:
read callbacks now exist even for a harness intentionally lacking a supported
delegation wait. The native dispatcher now verifies task-tool eligibility before
any focused-task source admission. A regression uses an Allowed parent policy,
a successful native read, a rejected forged task request and a zero source-write
count. Affected control compile and two focused cases passed; independent narrow
static review passed in eligibility-review.md. Existing supported-harness model
and other exact unchanged authority evidence remain applicable. Required Channels
CI runs again on the corrected commit. Runtime source is unchanged and its
Linux/macOS CI run47467381627 passed.
