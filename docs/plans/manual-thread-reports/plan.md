# Manual thread reports

The user explicitly requested a manual return path alongside native focused-task
delegation. Deliver this shared report foundation first, then integrate native
task execution/return on the separate native workflow branch. Preserve unrelated
primary Channels/Runtime changes; this worktree starts at main `a149835`.

- [x] Add a strict report request: authenticated human actor, stable request ID,
  nonblank report body <=16,000 UTF-8 bytes, optional source message in this thread.
  The server derives the actual parent and adds a safe thread/source link.
- [x] Reuse message idempotency, with current thread/parent/identity/recipient,
  lifecycle and expiry checks inside the commit transaction, including retries.
  No duplicate event/message after a lost response. No transcript or attachment copy.
- [x] Add the core HTTP/client path. It posts a normal human-authored parent message;
  intentional mentions use ordinary routing but never start/resume a worker.
- [x] Add Report to main in thread header and message actions. Show an editable
  draft and destination before Post to main. Preserve unresolved payload/key through
  reload; explicit retry uses the original submission. Offer a posted receipt and
  navigation to the parent message. No automatic posting when the dialog opens.
- [x] Focused core/SQLite report tests: authority, source/parent spoofing, lifecycle,
  exact body/link, retries, current access on replay, rollback/reopen/concurrency.
- [x] Web draft/intent checks, type checks and one representative browser flow
  covering review/edit/post, parent link, reload/retry and no context synchronization.
- [x] Capture actual UI screenshots with Testkit and update docs/evidence.
- [ ] Required PR
  CI and pinned-head merge. No installed-service/release changes in this slice.

Expected files: core `types.ts`, `storage.ts`, `conversation-service.ts`, `client.ts`,
`http-server.ts`, `index.ts`; storage Drizzle `storage.ts`; new focused report tests.
Web: new `thread-report-dialog.tsx` and `lib/thread-reports.ts`, conversation page
and timeline, targeted draft/browser tests. Reuse existing message/idempotency
tables; no report schema migration is required. Docs: conversation threads,
native workflow plan and a focused verification record. Native control/Runtime
tool wiring and focused-task persistence remain in the next dependent slice.
