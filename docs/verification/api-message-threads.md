# API-key message-thread creation verification

Source delivery from main `8d98218e301247f74d113932054b600262bd37e3` after
retrieval/search (#121). The installed v0.0.48 service, normal Pi configuration
and production grants were not changed. No release publication/install is implied.

## Behavior and authority

- Added opt-in `conversation.thread.create`, the generic POST operation
  `/api/agent/v1/conversation/threads/create` and local MCP
  `conversation_thread_create`. Existing keys gain no authority automatically.
- The only arguments are parent Conversation ID and root message ID. The key
  supplies the human actor; active owner/admin authority and parent participation
  are required. Read/inspection and thread-read scope remain independent.
- This uses the existing human message-thread model. One parent/root identifies
  one durable thread; initial public background is immutable, membership/lifecycle
  are inherited, and no child post or worker start occurs. The managed-agent
  initiation feature and its five-open-child rule remain separate.
- Credential validation immediately before write admission is the credential
  linearization point. Pre-admission revocation blocks creation; admitted writes
  may finish after revocation/disconnect. Core transactionally rechecks current
  Workspace, principal, owner/admin role, participation, roster, parent/root,
  lifecycle and admission expiry. Unknown outcomes recover with the same root.
  No cross-database atomic revocation/cancellation guarantee or automatic retry.
- Additive migration 0015 records human creator/API source for new threads.
  Replays preserve original attribution, including unknown attribution on legacy
  threads. Browser requests cannot supply the private service-admission field.
- Input/output/deadline and actual source-write concurrency are bounded. Abandoned
  writes retain source slots until settlement; expiry prevents late commits.

## Focused evidence

Control/dependency compilation and web type checks passed. Applicable backend
evidence is 32 checks across core threads, SQLite threads, credential administration,
MCP and the new thread API, including two existing migration cases updated for the
additive columns and the isolated existing agent-start regression. Changed/failing cases were rerun after fixes; this does
not claim one local full-workspace suite run.

- Human-thread snapshot, reply/cursor, inherited administration and event behavior.
- In-memory authority/expiry replay; real SQLite rollback, stale roster/expiry,
  current role, concurrent storage instances, two separate Node processes, reopen
  and a schema-0014-to-0015 upgrade retaining old snapshots/unknown attribution.
- Strict API fields, read-only/scope/participation/HTTP denial, no implicit read or
  worker start, fixed reference projection, pre/post-admission revocation,
  cancellation/source slots and five-second parsing deadline.
- Actual SDK stdio call against a daemon with persistent SQLite Conversations
  creates once and replays safely. An actual HTTP reference and error example
  validate against OpenAPI. Existing MCP cancellation/partial-body/GC/EOF checks
  and credential security checks passed.
- Sixteen permission-form logic checks, including opt-in defaults and independent
  write-permission preservation during stale-draft review.
- Two representative browser flows with one worker: existing key lifecycle and
  explicit write-only creation. The latter invokes the real API, opens the thread,
  verifies API attribution and reloads it. After attribution changes, that affected
  flow was rerun without repeating the earlier passing key-lifecycle matrix.
- Testkit permission screenshot/accessibility capture from a disposable fixture,
  visually reviewed. No key was created for that capture and no page errors occurred.
- Reviewed documentation/local links, all 216 local OpenAPI references, unique
  operations and whitespace. Corrected inherited list/search OpenAPI byte-limit
  metadata to agree with their existing 4 KiB/512 KiB implementation.

Required ready PR CI remains the broad integration/browser/package gate.

## Genuine caller

Final source acceptance used one isolated Pi 1.4.0 / `openai-codex/gpt-6.1-sol`
prompt and two successful `conversation_thread_create` calls. Both returned the
same thread ID, and the actual SQLite thread retained the authenticated human
creator/API source. The key granted only thread creation. Parent messages, cursor
and bindings were unchanged; child messages and bindings remained empty.

That final prompt reported 2,963 input/output tokens. An earlier pre-attribution
check also passed and is archived separately (one prompt, two calls, 2,935 tokens).
Total acceptance usage: two prompts, four tool calls, 5,898 reported tokens.

Only the existing provider access token was copied into temporary private caller
configuration; no refresh token was copied. Host credential contents/mode/ownership
were verified unchanged. The fixture key was revoked, temporary caller configuration
removed and fixture closed. Normal user Pi configuration and installed data were
untouched.

Artifacts and coordinator scripts:
`/Users/davidkennedy/Workspaces/minuscule-labs/artifacts/api-message-threads-20261128/`.
The screenshot is development UI. Source evidence does not establish acceptance of
a future release tarball or installed service.
