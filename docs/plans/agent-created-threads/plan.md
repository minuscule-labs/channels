# API-key message-thread creation

Status: implementing the external MCP/API-key entry point first, then managed-agent
initiation. Isolated worktree based on main
`8d98218e301247f74d113932054b600262bd37e3`; preserve the dirty primary Channels and
Runtime checkouts. No Runtime changes or installed-service changes.

## Checklist

- [x] Read the original feature/contract notes and inspect merged human threads.
- [x] Distinguish delegated human keys from trusted managed-agent turn scope.
- [x] User agreed to managed-agent MVP rules, then selected the external entry point first.
- [x] Define this smaller operation using the existing message-thread model.
- [x] Implement strict API and one MCP write tool with explicit permission.
- [x] Enforce current resource authority and uniqueness in both storage adapters.
- [x] Verify focused thread/API/MCP/credential logic and browser key flows.
- [x] Capture and visually inspect the actual secret-free permission form.
- [x] Verify additive creator/source migration and browser attribution/reload.
- [x] Verify a genuine caller against final code and record source hashes.
- [ ] Complete docs, required PR CI, pinned-head merge and source/release report.

## Current contract

`POST /api/agent/v1/conversation/threads/create` and MCP
`conversation_thread_create` accept exactly `{conversationId, rootMessageId}` and
return `{version: 1, conversationId, threadId}`. A parent/root identifies one durable
thread, including retries after lost responses and human/API/process races. No
model-selected actor, title, seed, handoff, credentials or Runtime state.

Add `conversation.thread.create`, unchecked by default and independent of read or
inspection. Require a direct top-level parent grant plus a current active human
Workspace owner/admin who participates in the parent. Separate read permission
and direct/inherited scope still govern later thread retrieval. Inherited
membership/lifecycle and the existing creation-time public background are retained.
No child post or worker start occurs.

The five-open-child limit, channel policy and human Close belong to the subsequent
managed-agent initiation feature. They do not govern these existing human message
threads, even when an external agent invokes the human-owned key.

## Write authority and outcome

Validate the credential again immediately before admitting the core write.
Revocation/grant edits/rotation before admission reject it. After admission an
accepted write may complete after disconnect or revocation. Private credentials
and Conversations are separate databases; no atomic cross-database revocation or
cancellation guarantee is claimed.

Core storage checks current Workspace, human identity, owner/admin role,
participation, parent/root, lifecycle, roster and admission expiry inside a write
transaction, on creation and replay. An in-process queue avoids local libSQL busy
blocking; SQLite transactions and the unique parent/root index enforce authority
and identity across processes. Expired admission rolls back. No events escape a
failed transaction. Unknown post-admission outcomes use a fixed unavailable error;
retry the same parent/root. HTTP/MCP do not automatically retry.

## Attribution and migration

Add nullable creator identity and human/API source columns in additive Conversation
migration `0015_thread_creator`. Record the key owner's identity, never a
model-selected agent or root-message author. Do not expose private credential IDs.
Preserve original creator/source on replay and leave legacy attribution unknown.
The thread UI displays API origin and creator; the API result remains a reference.
Browser-origin requests cannot supply the private administrator-admission field.

## Files and focused verification

| Boundary | Files | Smallest checks |
| --- | --- | --- |
| Core authority | `core/src/types.ts`, `storage.ts`, `conversation-service.ts`, `http-server.ts`, `index.ts`; `core/test/threads.test.ts` | Existing human threads, snapshot/events, current authority/expiry replay and browser admission spoof denial. |
| Persistence | `storage-drizzle/src/schema.ts`, `storage.ts`, `drizzle/0015_thread_creator.sql`, journal; `test/threads.test.ts` | Actual SQLite rollback, expiry/roster/demotion, two connections, two separate processes, reopen and pre-migration thread upgrade/replay. |
| API/MCP | New control `agent-threads.ts`, `agent-threads-http.ts`; `daemon.ts`, `server.ts`, `agent-mcp.ts`; new `test/agent-threads.test.ts`, MCP tests/fixture | Strict wire shape, read-only/target/principal/HTTP denial, pre/post-admission revocation, cancellation/source slots, parsing deadline, actual SDK stdio call, actual response/OpenAPI agreement and genuine caller. |
| Permissions | Control credential parser/contracts, relay credential definition; web credential draft/form; logic tests | Opt-in defaults, old keys unchanged, independent stale-draft permission preservation. |
| UI | `web/src/components/integration-access-form.tsx`, `conversation-page.tsx`; `web/test-browser/integrations.spec.ts` | Existing key lifecycle plus explicit write-only creation; actual API-created thread attribution after navigation/reload; representative Testkit screenshot. |
| Docs/evidence | README, API credentials, local MCP, product boundary, OpenAPI and verification record | Local links/schema references, operation examples/limits, source hashes and explicit installed-release boundary. |

Run focused affected files and relevant type checks. Required ready PR CI supplies
broad integration/package/browser gates; do not repeat broad suites locally.

## Subsequent managed-agent initiation

The agreed direction is multiple titled, explicit-handoff children per top-level
parent, five open agent-initiated children, human owner/admin Close only when idle
or stopped, and approval-required rejection until an authorized policy change.
No approval queue. Its tool must obtain agent/parent/binding/turn authority from a
trusted current invocation; the model cannot select those fields. The pinned
Runtime has no such callback yet. That is separate from this human-delegated write.

Sources:
[feature](https://notes.minusculelabs.com/notes/note_01a1a6d2e5eb73ebadc1db7c551220ed)
and [contract task](https://notes.minusculelabs.com/notes/note_01a1a6d6fc5a72839afa7ab11e34fc3f).
Earlier uncommitted primary-checkout docs were read without modification.
