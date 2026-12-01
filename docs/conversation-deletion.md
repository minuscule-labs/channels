# Permanent conversation deletion

Active human Workspace owners/admins can choose **Delete conversation…** from a Conversation's sidebar menu. Type its exact current name and choose **Delete permanently**. Cancel closes the confirmation without changing the Conversation. Deletion is available for active, snoozed and archived Conversations; child threads are deleted with their parent.

The confirmation removes messages, threads, attachments, participant/read/agent cursor records, delivery/idempotency records, private creation/settings snapshots, working-folder assignments, authored instructions/skills and invocation records, and local agent-session history. Agent Workspace configuration and working-directory files remain available for other Conversations.

## Managed Runtime sessions

As explicitly scoped for this feature, deletion removes Channels data and exclusively owned managed-session metadata. Native harness history is preserved.

Cleanup considers both current bindings and historical activations across the parent and its threads. It calls Runtime's owner-scoped `destroy(sessionId, ownerId)` only when history proves that Channels started or forked that managed session and no other Conversation references it. Shared sessions, externally attached sessions and legacy/imported sessions without ownership proof are detached from the deleted Conversation; they are not destroyed.

Ownerless legacy references are conservatively treated as external/shared references, including historical references. A durable private retention fence blocks session reuse, including ownerless legacy attachment, before any Runtime call. Busy, unavailable or unverifiable sessions defer cleanup. Runtime absence is checked after destruction; a lost response can be recovered from authoritative absence without repeating a destructive operation. An unresolved physical destruction remains guarded against duplicate invocation. This feature never deletes native transcript paths directly or starts/resumes agents to finish cleanup.

## Safety and recovery

Authorization and the current Conversation name are checked before any agent is stopped. Deletion uses the existing parent admission fence and message gate. Parent and child agents must be verifiably idle or stopped; active, queued, starting, offline, disconnected and uncertain work is rejected. Idle sessions are stopped using existing lifecycle controls before archive and deletion.

A persisted deletion claim freezes the parent and children before cleanup begins. Reopen and writes are blocked once claimed. Once accepted, deletion cannot be canceled. Failed cleanup remains visibly pending, and **Delete conversation…** can retry it. The local daemon also retries only previously accepted deletion intents at startup and once a minute. There is no temporary-conversation mode, retention deadline or automatic deletion of ordinary archived Conversations.

Cleanup destroys eligible managed sessions, removes private scope data, deletes attachment bytes and then atomically removes public collaboration rows. Failure/restart retains enough state to retry the remaining work. Minimal opaque Conversation-ID/Workspace-ID receipts make repeated deletion safe and prevent stale creation requests from recreating deleted IDs. Deleted metadata requests return HTTP 410; unknown IDs retain HTTP 404.

Deleting a legacy installation's startup Conversation converts its local profile to the existing browser-first format, retaining the human identity and Workspace configuration. Startup also recovers an older profile that references a confirmed deleted ID. Unknown missing IDs still fail existing integrity checks.

Native harness history, provider-held data, independently retained diagnostic journals and existing backups follow their own retention policies. Logical deletion is not secure erasure of SQLite pages, WAL files or backups.

## Transport and migration

`DELETE /local/conversations/:id` requires the current human browser session, same-origin checks and `{ confirmedName }`. The actor comes from the session; caller-supplied actor fields are rejected. Internal authorization/claim/retry routes require the collaboration service token and reject browser actors. Agent API credentials grant no deletion capability.

Public migration `0021_conversation_deletion.sql` adds the durable deletion flag and minimal receipt table/ID guard. It does not schedule existing Conversations for deletion or rewrite their transcripts. Use the normal product startup/update and backup flow rather than manually altering a live database.

## Focused verification

The core and public-storage `conversation-deletion.test.ts` files cover authorization, confirmation, full-scope deletion, attachment files, failed cleanup, SQLite reopen/migration and receipts. Control `conversation-deletion.test.ts` covers child work safety, browser authentication, concurrent retries, actual restart cleanup and legacy startup profiles. Control `conversation-session-deletion.test.ts` covers managed ownership, old/child activations, shared/external/legacy preservation, reuse fencing, lost replies and private foreign-key cleanup. The browser `conversation-deletion.spec.ts` covers confirmation, Cancel, deletion, navigation and representative mobile layout.

Broader integration and release verification remains subject to required CI.
