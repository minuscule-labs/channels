# Focused-task delegation in Codex and Claude Code

Status: implementation and focused local verification completed on 2026-12-01
in isolated Channels and Runtime worktrees. Both harnesses passed a genuine
main/child/report/continuation check. Runtime merge/pin, combined CI and release
gates remain pending.

## Checklist

- [x] Inspect the Channels coordinator and the exact pinned Runtime source.
- [x] Identify native tool paths and the session/adoption contract.
- [x] Specify authority, cancellation, retry and same-turn return requirements.
- [x] Identify affected files and focused verification for each boundary.
- [x] Approve the implementation scope.
- [x] Verify native protocol/SDK prerequisites against supported installed versions.
- [x] Implement the shared transport/deadline slice and adapter-specific bridges.
- [x] Verify each adapter through Channels, including a genuine model/tool call.
- [ ] Merge Runtime, update the Channels pin, and pass required combined CI.
- [ ] Record packaged and installed availability separately from source completion.

## Implementation checkpoint

Both managed worktrees use branch `codex/focused-task-harnesses`:

- Channels: `/Users/davidkennedy/.codex/worktrees/focused-task-harnesses/channels`.
- Runtime: `/Users/davidkennedy/.codex/worktrees/focused-task-runtime/runtime`.

- [x] Extract Pi's authenticated HTTP request helper into Core without changing its extension path.
- [x] Add a bounded shared invoker with native-call replay, execution cancellation and volatile callback revocation.
- [x] Limit Channels' four-minute timer to parsing; cancel admitted calls when their binding is revoked.
- [x] Implement Codex dynamic tool registration, native turn/call mapping, asynchronous RPC return and exact-owner existing-worker configuration.
- [x] Preserve Codex declarations in managed manifests and forward callbacks through lazy allocation and live consumer reconnect.
- [x] Verify installed codex-cli 0.167.0 accepts a dynamic declaration, without sending a prompt/model request.
- [x] Verify Codex managed cold resume in a controlled fixture and genuine Channels task/report/continuation.
- [x] Implement Claude Code with proven native tool-use correlation, stable resume namespace and the approved native wait maximum.
- [x] Complete genuine model acceptance for both harnesses.
- [ ] Merge Runtime, update the consumer pin and run required combined CI.

Runtime is proposed in [Runtime PR #38](https://github.com/minuscule-labs/runtime/pull/38),
commit `7e5362766a977757eae02019d7ef54a372a373f8` on `codex/focused-task-harnesses`.
At the owner's request, both PRs are ready for review. Channels PR #140 pins that
published Runtime PR commit so required combined CI tests the implementation.
Runtime must still merge first; reconcile the pin with the exact merged Runtime
commit before Channels merges. Channels was fast-forwarded to main `0ff12c3`
(the compact-URL update) before PR preparation; the control build and all 18
affected callback/coordinator checks passed again. See the
[verification checkpoint](../../verification/focused-tasks-other-harnesses.md).

## Approved native duration exception

On 2026-12-01 the owner selected **Proceed with the documented limit** after
reviewing Claude's mandatory native MCP ceiling: 2,147,483,647 ms, about 24.9 days
per tool call. This supersedes the original requirement to leave Claude incomplete
when exact Indefinite waiting could not be supplied. Workspace deadlines and
cancellation still apply; Indefinite removes the Channels/Runtime deadline but
cannot remove Claude's native ceiling. The tool description and harness docs state
that distinction. No per-agent permission switch or extra confirmation was added.

## Outcome and scope

A Channels Codex or Claude Code agent can call the same logical
`channels_delegate_task` tool as Pi: create a focused child thread, execute the
brief in a separate session of itself, receive its bounded result at the pending
tool call, and continue the original main-session turn.

The child uses the same agent, harness and existing launch configuration rules.
Changing harness, selecting a different collaborator, background fan-out and
nested delegation are outside this change. Ordinary discussion threads, external
API-key/MCP thread creation and participant handoff through mentions retain their
existing contracts. A focused session shares the working filesystem; it does not
create a worktree or provide filesystem isolation.

## Baseline and observed gaps

Channels baseline is `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` (v0.0.50
source). [runtime-source.json](../../../runtime-source.json) pins Runtime
`8bc7b75bc5bfa54d0f8d94e0fd987579bfde9340`. The adjacent Runtime checkout is
older/different and dirty; inspect that commit using Git objects and implement in
an isolated checkout based on the agreed Runtime target. Preserve unrelated work
in both repositories.

- Channels already passes `hostTools` to eligible main-session launches and
  replacements when the adapter implements `configureHostTools`. It configures
  the callback before each turn and derives parent/agent/binding authority itself.
- Runtime Core already defines `RuntimeHostToolDefinition`, `RuntimeHostToolCall`,
  `RuntimeHostToolTarget` and their validators. Pi implements the bridge.
- The pinned Codex and Claude Code adapters do not implement `configureHostTools`
  or retain host-tool declarations in their strict managed launch manifests.
- Codex RPC currently rejects every server-initiated request, including a dynamic
  tool call, and shuts down the session. Initialization disables experimental APIs.
- Claude Code already uses the Agent SDK's streaming `query()` input. Its tool
  permission callback is intentionally absent under `bypassPermissions`; that
  callback cannot serve as Channels authorization.
- The Channels native callback currently wraps parsing and execution in one
  four-minute timer. This conflicts with its `timeoutMs: 0` declaration and the
  workspace-derived child execution limit, including Indefinite.

Sources: [existing behavior](../../native-thread-workflow.md),
[coordinator](../../../packages/control/src/agent-host.ts),
[tool and callback](../../../packages/control/src/native-thread-tools.ts), and
[local adapters](../../../packages/control/src/local-runtimes.ts).

## Product and session contract

1. Supported, newly created owned main sessions receive the tool regardless of
   whether **Allow agents to delegate tasks** is checked. The description states
   that permission is required; visibility does not grant authority.
2. The existing conversation policy remains the sole product permission. The
   unchecked/default `approval_required` state rejects calls before child creation
   or startup; there is no approval inbox or per-task confirmation flow.
3. Once a session has the tool, changing the checkbox affects subsequent calls
   without replacement. Current authorization is rechecked during execution and
   before result publication/return, following the coordinator's existing rules.
4. To adopt the feature, an older session needs **New session with context** or
   **Fresh session**. Normal Resume, Restart agent, or a Channels restart must not
   silently retrofit declarations into a session created without them. A restart
   that explicitly falls back to replacement follows existing recovery semantics.
5. Tool-enabled sessions retain data-only declarations through suspension/cold
   resume. Reconnecting to an existing live worker reattaches callback authority;
   it does not create a session or replace native history. Restoring a callback
   alone never replays a pending call or guarantees resumption of an interrupted
   native tool request.
6. Children receive no delegation tool. Keep one child level, five open agent-created
   tasks per parent, current controller concurrency limits, and human idle/stopped
   Close. Completing a task alone does not release its open-task slot.
7. Use the current tool description and schema as the shared source. It explains
   the separate same-agent session, explicit brief, saved public context, waiting
   and continuation. Do not add per-agent permission switches or imply that an
   advertised tool proves the current checkbox is enabled.

No public Conversation database migration or new API-key capability is required.
Runtime's private manifest readers must accept and validate optional declarations;
legacy manifests without them remain valid and remain without the tool. Whether
the private format needs a version bump is settled against its compatibility rules.

## Shared invocation contract

The model supplies only `requestId`, `title`, `objective`, `constraints`, `decisions`,
`acceptanceCriteria` and `artifacts`. Reuse the existing strict bounded schema.
The worker supplies the registered logical tool name, native call identity and
the actual active Runtime operation ID. Neither a prompt nor tool arguments can
select an owner, agent, parent, binding, callback destination or operation ID.

The host target is a volatile loopback capability, configured only through the
exact owner's authenticated existing-worker transport. Configuration must check
worker identity/generation before and after the operation, never implicitly
start/resume a worker, and accept `undefined` to revoke. Do not persist the target
or token in launch manifests, native instructions/history, tool definitions,
diagnostics or public events. This is not an OS isolation boundary against code
running with the same user's filesystem/process access.

Capture the actual active execution object and callback generation when a native
call is admitted. Recheck them after asynchronous work. Callback replacement,
revocation, turn settlement/interruption and worker shutdown cancel outstanding
HTTP I/O and fence late results from later turns. An old call must never acquire a
new turn's authority simply because that turn is now active.

Allow only registered tools. Bound parsing, argument/result bytes, concurrent
handlers and any retained response entries using the existing host-tool limits.
Reuse the existing authenticated HTTP request implementation through a small
shared Core helper; avoid a second collaboration coordinator or generic plugin
framework. Extract only the reusable request transport from Pi and retain its
existing extension/server behavior.

Separate short parsing/configuration/read deadlines from task execution. Honor
the trusted definition's timeout semantics: omitted uses the existing default;
zero delegates execution timing to Channels, subject to the approved Claude native
maximum above. Fix the shared four-minute callback
timer so it bounds body admission rather than overriding workspace task execution.
Cancellation still applies with an Indefinite workspace limit. Do not increase
unrelated native request deadlines or disable worker/turn fencing.

`requestId` remains the durable task identity. A repeated native request/call ID
with matching arguments must not dispatch concurrent duplicate callbacks; within
the live retention window, share/reuse its in-flight or completed response.
Conflicting reuse rejects. After a disconnect or unknown write outcome, return a
sanitized failure directing inspection/retry of the same requestId and brief;
never invent a replacement key or claim the task did not run. Existing durable
Channels records remain the recovery source after worker/consumer loss.

Return the existing task result envelope and delivery state as bounded tool data.
Do not inject it as a new user message or start another parent turn. Retained but
unreported results stay distinguishable from delivery to main. Native call
completion, child completion and durable report publication are separate facts.

## Codex adapter

Use app-server dynamic tools, not a user-configured MCP server or a model-run
shell command. The documented mechanism is experimental: declarations on
`thread/start`, server request `item/tool/call`, then the correlated tool response.
Source: [official app-server documentation](https://developers.openai.com/codex/app-server/).

- Opt in to experimental APIs only for sessions requesting host tools. Verify the
  supported installed Codex protocol/schema and record the tested minimum version;
  do not assume today's documentation matches every local binary.
- If that version cannot register/correlate the requested tool, fail launch with
  an actionable upgrade error. Do not silently drop declarations or fall back to
  another harness, a shell callback or an administrator API key.
- Translate the existing definition without exposing callback credentials. Make
  it available to the model, rather than only registering a hidden/deferred tool.
- Add a narrowly scoped asynchronous RPC handler for declared dynamic tool calls.
  Keep stdout parsing, notifications, interrupt/control and unrelated RPC responses
  flowing while the callback waits. Unknown interactive/approval requests retain
  their current refusal behavior; enabling experimental APIs grants no approvals.
- Match native `threadId`, `turnId` and call identity against the actual opened
  thread and active execution, then map that execution to its Runtime operation
  ID. Handle notifications received during turn-start acknowledgment safely;
  reject an uncorrelated call rather than guessing its turn.
- Encode the result in the supported native response shape, preserving request ID
  type and the task envelope. Use a failed tool response for expected denial or
  unavailable host service; malformed protocol/identity remains fail-closed.
- Preserve declarations through lazy first-input allocation, managed manifest
  publication, worker reconnect and native resume. Codex documents restoration
  from rollout metadata; verify the supported version's actual behavior and
  consistency with the saved declarations. Never turn a legacy tool-less thread
  into a tool-enabled one as a side effect of resume.

## Claude Code adapter

Use a private SDK-hosted MCP tool inside the owned worker, registered on the
existing streaming `query()` session. This is an adapter implementation detail,
distinct from Channels' external human-owned API-key/MCP entry point. Source:
[official custom-tool documentation](https://code.claude.com/docs/en/agent-sdk/custom-tools).

- Create one session-specific SDK MCP server from the supplied declarations. Use SDK
  `createSdkMcpServer`/tool support, or the SDK-supported underlying MCP registration
  if required to preserve the exact JSON schema. Validate with Core at the trust
  boundary; do not weaken strictness during schema conversion. Verify APIs against
  the pinned SDK (currently `0.3.321`) and supported installed Claude engine.
- The native qualified name may be
  `mcp__minu_channels_<native-session-hash>__channels_delegate_task`; map it to the shared logical name.
  Reserve the namespace and reject collisions rather than replacing native user
  MCP configuration. Preserve user/project/local integrations in native mode;
  isolated mode includes only explicitly supplied host tools alongside its
  existing configuration restrictions. Do not write user MCP settings.
- Obtain the real native tool-use identity from SDK request context or an exact
  SDK-message/hook correlation established before invocation. Bind it to the
  current execution and signal. Proving this correlation is a prerequisite: do
  not derive authority from model fields or attach a delayed previous-turn call
  to whichever execution happens to be current.
- Apply Channels permission inside the handler on every call, including under
  `bypassPermissions`. Native MCP approval/allowedTools settings must not substitute
  for the conversation policy or widen unrelated tool permissions.
- Return bounded text/structured tool data using the SDK's supported result
  shape; expected denials use a safe tool error. Keep the query stream draining
  during the wait so settlement, interruption and shutdown cannot deadlock.
- Verify native SDK/MCP call deadlines as well as the HTTP deadline with a task
  exceeding the old four-minute cap. The approved native maximum replaces the
  original exact-Indefinite prerequisite; do not hide the limit or infer call/turn
  correlation from whichever turn happens to be active.
- Reconstruct the server from validated data-only declarations on an authorized
  cold resume, then attach the fresh volatile callback before use. Preserve native
  session identity/history; do not persist SDK server instances, closures or tokens.

## Implementation files and focused checks

Runtime paths below are relative to its isolated repository. The native probes
settled the following source boundaries; no public database migration, web UI or
bundling-code change was needed.

| Boundary | Files modified/created | Focused verification |
| --- | --- | --- |
| Shared callback transport | Runtime: new `core/src/host-tool-request.ts`, `core/src/host-tool-invoker.ts`; `core/src/index.ts`, `pi/src/host-tools.ts`; new `core/test/host-tool-invoker.test.ts` | Actual socket cancellation, deadlines, native-call replay/conflicts and unchanged Pi extension/worker coverage. |
| Codex native callback | Runtime: `codex/src/client.ts`, `rpc.ts`, `native-capabilities.ts`; `test/fixtures/app-server.ts`; new `test/host-tools.test.ts` | Exact native thread/turn/call mapping, early acknowledgment ordering, nonblocking control/notifications, safe tool errors, unsupported interactive requests, actual installed declaration registration and genuine model return. |
| Codex managed propagation | Runtime: `codex/src/managed-client.ts`, `managed-store.ts`, `pending-worker.ts`, `worker-bridge.ts`, `worker-client.ts` | Declaration persistence/legacy parsing, existing exact-owner configuration, lazy allocation, consumer reconnect and supported Darwin cold resume. Existing affected persistence/lifecycle files passed. |
| Claude native callback | Runtime: `claude-code/src/client.ts`, `native-session.ts`; new `src/host-tools.ts` and `test/host-tools.test.ts`; package manifest and `pnpm-lock.yaml` | Exact JSON schema, SDK-native metadata correlation, old-engine refusal, stable session namespace, native ID reuse fencing, host denial under full native access, read-only host-tool eligibility, native deadlines and cancellation. MCP SDK is now an explicit already-cached dependency at its existing locked version. |
| Claude managed propagation | Runtime: `claude-code/src/managed-runtime.ts`, `managed-store.ts`, `managed-session.ts`, `worker-bridge.ts`, `worker-client.ts` | Owner/generation checks, data-only declaration persistence, no implicit allocation, native history retained across live reconnect/cold resume and fresh callback configuration. |
| Channels deadline | Channels: `control/src/native-thread-tools.ts`; new `control/test/native-thread-tools.test.ts` | Incomplete-body admission expires; admitted execution survives the former cap using controlled timers; caller/binding revocation cancels the correct call. |
| Channels eligibility and workflow | Channels: `control/src/agent-host.ts`, `control/test/native-thread-tasks.test.ts`; new opt-in `control/test/native-thread-harnesses.test.ts` | Known native maximum is disclosed without changing Workspace policy; unknown finite-only adapters start normally without unsupported tooling. Existing coordinator rules remain. Genuine checks on both harnesses assert one child, one report and original-parent continuation. |
| Documentation | Runtime `docs/host-tools.md`; Channels native workflow, project overview, both harness integration docs, this plan, verification record and sanitized native evidence | Version/session/permission/limit consistency, source versus installed status, relative links and whitespace. Runtime merge/pin and required combined CI/release gates remain separate. |

An optional Runtime `hostToolCapabilities` value now distinguishes a known native
maximum from an unknown finite-only restriction. Channels exposes the tool for
valid known limits and discloses them; unknown finite-only restrictions keep normal
main sessions working without advertising an unsupported task tool.

No web implementation change is planned: the existing conversation checkbox is
shared by all three adapters. Reuse existing browser evidence for unchanged UI;
add a single wiring case only if integration changes the UI path.

## Acceptance and delivery

1. On each new supported Codex/Claude main session, observe a native model call to
   the advertised tool. Unchecked policy rejects with no child/worker/report.
2. Enable policy on that same tool-enabled session and delegate a bounded check.
   Verify a distinct child session of the same agent/harness, the saved public
   parent snapshot and explicit brief, with no private parent or sibling history.
3. Verify one durable task/result, one linked parent report and native tool result,
   followed by continuation in the same parent Runtime and native turn. Check
   actual workspace/revision and performed checks, not a model's success claim.
4. Verify matching request retries and changed-brief conflicts at the existing
   coordinator layer; adapter tests cover only native replay/response mapping.
   Disconnect after admission must not silently create/dispatch a second child.
5. Test cancellation, policy/access revocation, parent stop/archive/replacement
   and worker loss at the lowest relevant boundary. Late callbacks cannot resume
   a different turn. Retained/undelivered results remain inspectable and truthful.
6. Verify tool-less legacy session Resume/Restart retains no tool, explicit new
   sessions gain it, and tool-enabled live reconnect/cold resume preserve the
   declaration while acquiring fresh callback authority. Never replay uncertain
   native tool work merely to demonstrate recovery.
7. Reuse Core/storage coverage for quota, human Close and context persistence.
   Add regression assertions for both new harnesses receiving no tool in children.
8. Run one genuine end-to-end model/tool check for Codex and one for Claude Code,
   recording exact Runtime/Channels revisions, binary/SDK/model versions, parent
   and child identities, native call/turn correlation, result/report identities,
   continuation and limitations. Fixtures do not establish genuine acceptance.

During implementation, state the affected behavior and run the relevant adapter
TypeScript build plus the named test file/filter. For Channels use
`pnpm exec tsc -b packages/control` then the affected compiled test file(s).
Broaden only for a concrete shared transport, manifest, integration or packaging
risk. Required ready-PR CI supplies broad integration gates. No routine
`release:check`, tag dry-run, package smoke, install or service restart.

Deliver Runtime first, then pin its merged full commit in Channels and verify the
combined target. Follow [releasing](../../releasing.md) for an actual release.
Record source merge, published artifact and installed adoption independently.
The specification review was documentation-only. The implementation checkpoint
and linked verification record distinguish subsequent focused tests from the
remaining native acceptance, combined CI and release evidence.
