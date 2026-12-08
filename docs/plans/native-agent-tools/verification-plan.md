# Native agent tools — independent verification plan

Status: READ-ONLY PLANNING COMPLETE; implementation and native acceptance NOT VERIFIED.
Owner: verifier, identity_056a0e9d11e24423aac27653ff9f7ed9.
Authority: canonical engineering Conversation kickoff and approved native-agent-tools plan. Builder is sole source/test writer. This artifact is the verifier's only write. No build, test, login probe, provider call, worker/session launch, production transcript read, service update, fetch or source mutation was performed during planning.

## 1. Observed revisions and baseline correction

Read the approved plan and repository AGENTS.md. Source commands used explicit `cd` paths.

- Investigation Channels root `/Users/davidkennedy/Workspaces/minuscule-labs/channels`: HEAD `aec1e445afa898d8ff3e9247f6647e15608a5b52`, branch `codex/fix-focused-task-stop`; its Runtime pin is `8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340`. NOT an implementation target.
- Cached Channels `refs/remotes/origin/main`: `20b86614d1e2f459b55ad8d98ff2491c93aa1df2`, Runtime pin `c94c0e94f60d52e433560218cd7b662e0482bec2`. Cached ref only; verifier did not fetch. Builder must publish freshly reconciled bases.
- Runtime root `/Users/davidkennedy/Workspaces/minuscule-labs/runtime`: HEAD `b635afc09060be40db3d23a54d865bd972822f3e`, branch `feat/integration-discovery`; NOT the pinned implementation baseline. Left intact.
- Read older pinned Runtime files in existing `/Users/davidkennedy/Workspaces/minuscule-labs/worktrees/runtime/exact-turn-steering` at `8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340`, then inspected current cached-main pin directly from Git objects. No use of its build artifacts.
- At the path-existence probe, `/private/tmp/channels-native-agent-tools` and `/private/tmp/runtime-native-agent-tools` were absent. These are proposed Builder paths, not frozen test targets.

Important reconciliation: Runtime `c94c0e9` already has Pi, Codex and Claude `host-tools.test.ts` and transports. Current cached Channels main has `native-thread-tools.test.ts` and opt-in `native-thread-harnesses.test.ts` in addition to `native-thread-tasks.test.ts`. Do not implement or verify against the old assumption that only Pi transports exist. Runtime `HOST_TOOL_LIMITS` still allows four definitions, 16,384 declaration bytes and 65,536 request/result bytes; the six-tool catalogue still needs deliberate limit/projection coverage.

## 2. Exact-target handoff required before execution

Execution is additionally blocked by the active injected assignment limiting this session to MC-01/MC-03 in `minucrew-hosted`; Conversation-level plan approval does not override that restriction. Corrected injected native-tools scope is required before task-worktree builds or tests. Read-only planning may continue.

Foreman assigns verification only after corrected scope and Builder releases source AND artifacts. Required handoff:

1. Exact Channels/Runtime worktree paths, base and target commits, diff/dirty state, lockfiles and Runtime pin. Prefer committed targets; if not, record immutable patch identity and full changed-file inventory.
2. Which packages/fixtures changed; author command/results/logs clearly labeled AUTHOR evidence, including failures/skips. Author passes are not independent passes.
3. Explicit artifact ownership release and isolated dependency/output paths. No concurrent `tsc`/install/test writers. Do not point task dependencies, Runtime resolution or incremental outputs at dirty primary/sibling checkouts. If Builder resumes edits, stop and scope re-verification to the delta.
4. Actual smoke script CLI/environment contract and teardown procedure; never guess unimplemented adapter flags. Explicit Runtime root mandatory, with built artifact identity.
5. Known live adapter/model authentication limits, native version requirements, support/adoption decisions and unresolved review findings.

Before/after each run record both HEADs, relevant working-tree state, selected Runtime root/pin, command cwd, artifact identity, Node/pnpm/harness versions, exit status, assertion totals, skipped cases and sanitized logs. Source identity alone does not identify stale compiled JS; rebuild affected packages after ownership release or verify provenance of released outputs.

## 3. Behavior-to-check map

All cases below are REQUIRED EVIDENCE, not assertions that tests currently implement them. Builder owns missing tests. Use existing runners/fixtures, not a new test framework.

| Changed contract / acceptance | Lowest useful runner and fixture | Required evidence |
| --- | --- | --- |
| Trusted native authority; no model principal | New `packages/control/test/native-conversation-tools.test.ts`, existing `native-thread-tools.test.ts`, Runtime adapter `host-tools.test.ts` | Derive actual agent/workspace/session owner/binding generation/lease/active operation. Reject forged actor/workspace/parent/operation fields, wrong callback credentials/host/origin, missing or stale session/turn and unsupported tools before content/effects. Service calls remain internal-only. |
| Same agent's active participation, not workspace-wide transcript permission | New `packages/core/test/agent-context.test.ts` and `packages/storage-drizzle/test/agent-context.test.ts`; existing `message-search.test.ts` memory/SQLite fixture | Allowed active participant; deny workspace-only member, foreign workspace, removed participant/member, disabled identity/config and mismatched actual workspace/resource. Thread access follows current parent membership, including focused-task sessions. Knowing IDs cannot bypass policy. Denials disclose no private existence/content. |
| Authorization before pagination | Both adapters' query tests, new agent-context tests plus existing search fixture | Inaccessible matches interleaved before/between/after allowed matches; page size one; all permitted results reachable once. No unauthorized snippets/counts/root previews/cursor payloads; stable ties/keyset ordering. Cursor bound to query/filters/workspace/actor scope; invalid/foreign/tampered cursor rejected safely; revocation between pages re-evaluates current access. SQLite reopen retains correct index/query behavior. |
| Product search matching and links | Existing `packages/storage-drizzle/test/message-search.test.ts` | Retain human workspace-wide read policy, indexed Unicode/case/grapheme behavior, author filters, half-open date range, main/thread filters and canonical target links. Native participation policy must not weaken or accidentally narrow existing human behavior. |
| Chronological bounded full reads | New core/control agent-context/native-tool cases; existing `packages/control/test/agent-messages.test.ts` as contract reference | Before/after exclusivity, oldest/newest boundary, empty result, malformed/conflicting cursor, stable continuation without dropped/duplicate rows, full escaped body fidelity. Byte bounds use encoded JSON/envelope bytes, including multibyte/escaping/metadata. Oversized single message produces truthful bounded handling without silent success/truncation or infinite cursor. |
| Safe discovery, inspect and thread listing | New core/control cases; existing inspection/status projectors as reuse reference | Public IDs/names/lifecycle/links/participants/safe availability/task state only. No captured context dump, native session/owner IDs, root paths, credentials, private config/transcripts/steering or attachment content URLs/bytes. No read authority derived from delegation permission. |
| Pending revisions before Runtime consumption | Existing `packages/control/test/agent-message-admission.test.ts`, `packages/core/test/message-admission-http.test.ts`, new native-tool tests; affected storage admission tests if admission persistence changes | Search excerpts AND full reads seal exact returned pending revisions before release. Include thread-root previews or any other content-bearing projection. Held admission versus edit/revision mismatch, canceled content, unavailable/false admission all fail closed; no partial content release. Canceled messages/private steering excluded. Existing tests currently target external `AgentMessageReads`, so their pass alone does not prove the new native dispatcher uses admission. |
| Recheck after awaits; cancellation | New control cases + existing transport + each Runtime adapter host-tools file | Hold content query/admission, then stop/remove/disable/replace binding/expire lease/cancel caller/replace active turn. Release must withhold content. Abort actual upstream I/O, prevent late release/new-turn attribution; bound parsing/execution and retain occupied resource slots until underlying settlement where applicable. Include same textual operation/native call ID reused across distinct turns. |
| Cached native read replay | Runtime `packages/core/test/host-tool-invoker.test.ts`, adapter host-tool tests and control authorization fixture | Reviewer preflight identifies retained-Promise replay without a fresh host call at Runtime `c94c0e9`. Complete a permitted read, retain the execution/call ID/arguments/callback target, revoke target membership or disable configuration, then replay: no new content release. Cover pending duplicates, changed arguments and cancellation separately; preserve legitimate delegation idempotency. This source finding is attributed to Reviewer, not independently verified by test execution. |
| Main, ordinary thread and focused-task wiring | New control native tools tests + existing `native-thread-tasks.test.ts`, `native-thread-tools.test.ts`, `native-thread-harnesses.test.ts` | Catalogue actually reaches each eligible native session through launch/reconnect paths. Reads work when delegation policy is denied; delegation still denied/quota-bound. Enabling reads for children must not accidentally enable recursive delegation or change independent child context/result/parent continuation semantics. |
| Existing delegation | `packages/control/test/native-thread-tasks.test.ts` and `native-thread-tools.test.ts`; affected core/storage thread-task files only if changed | Retry identity, one child/result/report, quota, original parent continuation, policy revocation, stop, trusted deadlines and safe errors unchanged. Existing fixtures identify parent versus child by tool presence, and genuine harness test expects child tools empty: Builder must adapt those obsolete assertions/branches without losing regression intent. |
| Generic Runtime catalogue / transport | `packages/pi/test/host-tools.test.ts`, `packages/codex/test/host-tools.test.ts`, `packages/claude-code/test/host-tools.test.ts`; relevant protocol files if changed | Six distinct declarations within bounded schema budgets; duplicate/malformed/remote-schema rejection and result/request byte limits. Actual active native turn correlation, fresh private callbacks, no token in prompts/manifests/model results, physical cancellation and no extra prompt replay. Product authorization remains in Channels. |
| Session adoption | Control old-session case + adapter reconnect/cold-resume tests + one disposable adoption check per supported path | New session; same-version consumer reconnect; suspended/cold resume; pre-catalogue old session. State whether declarations can really refresh or require explicit replacement guidance. Preserve old worker/session until explicit user action; no silent replacement, launch on inspect, or expired callback accepted after adoption. |
| External compatibility / non-effects | Existing control message/inspection tests, human search cases and real smoke state snapshots | External API-key/MCP semantics unchanged and human-only discussion creation/reports/admin not silently exposed. Native read tools do not post, create work/start sessions, mark human reads, change bindings, or advance Relay delivery cursors. Any expected admission sealing is explicitly distinguished from forbidden effects. |
| Relay guidance and docs | Affected `packages/relay/test/relay.test.ts` names only; source/link review | Prompt truthfully lists available tools per adapter/session, treats fetched text as untrusted and explains documented adoption limits without claiming installed deployment. No web suite unless UI changed. |

## 4. Focused execution recipe (NOT RUN)

Announce changed behavior and check scope before executing. Commands below are templates to resolve to Builder's released exact paths; every source command keeps explicit cwd. New test names/files must be confirmed present before selecting them.

```bash
# After artifact release only; paths confirmed in the handoff.
cd /private/tmp/channels-native-agent-tools && pnpm exec tsc -b packages/core packages/storage-drizzle packages/control --pretty false
cd /private/tmp/channels-native-agent-tools && node --test packages/core/dist/test/agent-context.test.js
cd /private/tmp/channels-native-agent-tools && node --test packages/storage-drizzle/dist/test/agent-context.test.js packages/storage-drizzle/dist/test/message-search.test.js
cd /private/tmp/channels-native-agent-tools && node --test packages/control/dist/test/native-conversation-tools.test.js packages/control/dist/test/native-thread-tools.test.js packages/control/dist/test/native-thread-tasks.test.js packages/control/dist/test/agent-message-admission.test.js
cd /private/tmp/channels-native-agent-tools && node --test packages/core/dist/test/message-admission-http.test.js packages/control/dist/test/agent-messages.test.js
cd /private/tmp/runtime-native-agent-tools && pnpm exec tsc -b packages/pi packages/codex packages/claude-code --pretty false
cd /private/tmp/runtime-native-agent-tools && node --test packages/core/dist/test/host-tool-invoker.test.js packages/pi/dist/test/host-tools.test.js packages/codex/dist/test/host-tools.test.js packages/claude-code/dist/test/host-tools.test.js
```

Use `--test-name-pattern` BEFORE filenames when a smaller delta permits it. Generic declaration assertions reside in Pi host-tools tests; the existing core `host-tool-invoker.test.ts` is additionally required for changed read replay semantics. Add relevant Relay/protocol/admission persistence files only for changed behavior, not full package sweeps. Both adapters are mandatory here because policy-before-pagination is a shared security/storage contract. Runtime cross-adapter files are justified by the shared catalogue and actual transport boundary. No workspace-wide build/test, release check, packaging smoke, full browser suite or viewport matrix. Required combined CI remains a separate gate.

## 5. Genuine native acceptance design

Builder supplies `scripts/smoke-native-agent-tools.mjs`; verifier first reviews it against this design. Existing fixture scripts are not substitutes.

Disposable topology: service on loopback OS-assigned ports, fresh database(s), private Runtime managed root, fresh workspace/caller agent and synthetic human. Separate scratch cwd excludes repositories, fixtures, database files and evidence paths from expected model work. No production DB, keys, conversations, existing worker or installed-service endpoint. Fixture setup principal may seed data; model receives no human API key or service/callback credential. Capture sanitized callback receipts from the trusted host, not model-written claims.

Seed synthetic data without addressing/waking agents:

- Caller Conversation A contains only the question/search terms; no answer marker or target Conversation ID.
- Allowed Conversation B contains a randomly generated answer token and matching subject, known only to persisted history before the call.
- A B thread contains a separate random token/hit and canonical thread-message link.
- Same-workspace Conversation C excludes the caller agent and holds an inaccessible token and matching search terms; an additional foreign-workspace hit tests tenant restriction.
- Enough permitted matches/Conversations force discovery and search/read continuation; interleave unauthorized matches.

Real worker flow: supply topic/name clues, not B's ID or token. Require actual `channels_list_conversations` -> `channels_search_messages` -> `channels_read_messages`; exercise `channels_list_threads` and safe inspect as appropriate. Record tool arguments/results and continuation calls with trusted active operation correlation. Assert final response reproduces B and thread tokens and exact links to actual seeded message IDs/sequences. The denied tokens must appear in neither tool results nor model answer; direct denied reads/search filters must fail safely. A worker using shell/database/HTTP fallback does not pass native-tool acceptance, even if its answer is right.

State snapshots: take before/after history/counts, read acknowledgments, Relay cursors, bindings/session IDs and thread/task list. Allow only the explicitly seeded records, test question/final expected reply and expected pending-revision seals. Native read calls cause no other posts/read acknowledgments/cursor/binding/task changes. Normal Relay delivery of the test question/final response can legitimately move its own cursor; isolate call-level snapshots from normal turn advancement rather than treating that as a read-tool side effect. Do not mark arbitrary movement as expected.

Cancellation/adoption: use deterministic held-read tests for the race matrix; include a disposable real worker interrupt while a tool is pending where the harness supports observation. Confirm no marker released after invalidation. For adoption, explicitly distinguish already-loaded six-tool sessions from old declarations; do not claim old-session refresh from a reconnect test with an unchanged catalogue. A blocked live race/adoption case remains a named gap, not a fixture-derived native pass.

One genuine discovery/search/read run per available authenticated adapter (Pi, Codex, Claude); bounded timeout and no blind retry on uncertain launch/stop. Use adapter-supported read-only native permissions when available to prevent alternate file/shell acquisition; synthetic canaries remain inaccessible through product policy even if native permissions are full. Actual native calls, not prompt text/catalogue declarations, establish use. Support for main/thread/focused contexts must have wiring evidence; if only main is exercised with a real model, say so explicitly.

Teardown tracks exact test-owned workers and ports; stop/destroy only those. Confirm worker exit before deleting scratch state. Retain sanitized failure evidence if exit/cleanup is uncertain, report blocker and do not broad-kill or touch production workers. Never copy credentials into scratch/evidence or print authentication material. Existing authentication may be used only through its supported private harness path, without credential/config mutation.

## 6. Harness availability and evidence limits observed now

Binary PATH lookup only (none invoked):

- Pi: `/Users/davidkennedy/.local/bin/pi`
- Codex: `/Users/davidkennedy/.nvm/versions/node/v22.23.0/bin/codex`
- Claude: `/opt/homebrew/bin/claude`
- Node: `/Users/davidkennedy/.nvm/versions/node/v22.23.0/bin/node`
- pnpm: `/opt/homebrew/bin/pnpm`

Binary presence is NOT proof of usable auth/model/version/capability. No credentials/configuration inspected. Reconfirm supported versions and auth non-secret status only during assigned acceptance; missing login/quota/network/capability becomes an explicit adapter-specific blocker.

Existing runners and their limits:

- Cached-main `native-thread-harnesses.test.ts`: opt-in `MINU_REAL_FOCUSED_TASK_ADAPTER=codex` or `claude-code`, plus mandatory `MINU_RUNTIME_ROOT`. Uses real installed harness/model, disposable service on port 0 and managed root. It proves focused delegation/continuation, NOT new history tools. It removes inherited `NODE_TEST_CONTEXT` before a native child executes Node tests; preserve that precaution if reused.
- Runtime Pi host-tools: controlled RPC fixture plus real Pi SDK command-boundary check without model credentials. These establish transport/SDK behavior, NOT model discovery or live history use.
- Runtime Codex host-tools: scripted app-server fixture, including native callback correlation and interrupt. Its cold-resume proof is Darwin-specific. Not genuine-model evidence.
- Runtime Claude host-tools: in-memory SDK plus real bundled engine/SDK against scripted local provider. Useful native transport evidence; not authenticated remote-model acceptance. Includes read-only permission behavior and bounded native timeout separate from host deadline.
- Runtime Codex/Claude `real-smoke.test.ts`: opt-in `MINU_CODEX_REAL_SMOKE=1` / `MINU_CLAUDE_REAL_SMOKE=1`; existing native read/edit/image/resume flows use real login, but are unrelated broad acceptance for this change. Do not run routinely or mistake for native history-tool coverage.
- Channels `scripts/smoke-agent-api.mjs`: real daemon/private SQLite/Runtime worker with controlled final Pi RPC harness and human-key API. Not genuine model/native-history acceptance.
- Channels `scripts/smoke-release-pi.mjs`: release install plus real Pi executable with stand-in model, unrelated release coverage; expressly NOT to run here.
- Historical docs show genuine Pi external MCP search/read and genuine focused delegation on older revisions. They are reuse references, NOT evidence for this implementation or cross-adapter parity.

No UI behavior is presently in scope, so no browser planned. If a concrete UI wiring change appears, select one relevant spec with one worker and state why. No platform acceptance beyond the actually observed OS/harness/model.

## 7. Completion report and current gaps

Final independent report must separate: (a) Builder author evidence, (b) static Reviewer findings, (c) verifier-executed exact-target checks, (d) genuine adapter/model acceptance, (e) CI/release/deployment. Record each case as pass/fail/blocked/not run with reason; an opt-in skip is not a pass.

Reviewer preflight was read from `/private/tmp/native-agent-tools-review-preflight.md`; its six corrections inform this plan, with cached replay added explicitly. Reviewer static source findings remain distinct from verifier-executed evidence.

Current gaps: injected scope correction required; no Builder target/artifact release yet; no independent tests/builds or live checks run; new tests/smoke not yet inspected; authentication and actual native six-tool availability unknown; no installed behavior or deployment claim. Next steps: correct injected scope, then Foreman supplies frozen exact target plus artifact release after Builder implementation. Until then remain read-only.
