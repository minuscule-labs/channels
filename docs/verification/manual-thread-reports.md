# Manual thread report verification

Source implementation from Channels main `a1498354640eeecf2a4435805353469f876e1e65`.
This is the manual return foundation requested alongside native focused-task
execution. Native delegation/automatic continuation remains the next dependent
slice; this feature does not claim to implement it. Installed service unchanged.

## Behavior

- Report to main is available in a thread header and its message action menus.
  A human reviews/edits a draft and explicitly posts it to the derived parent.
  Opening/cancelling posts nothing. Only reviewed text and a safe thread/source
  link are posted; no complete history or attachment bytes are copied.
- Current human participation, Workspace/identity status, source scope, parent
  lifecycle, recipients and expiry are checked at transactional save/replay in
  both storage adapters. Reporting is a required storage operation, rather than
  an optional hint that an adapter could silently ignore.
- Reuses existing messages/idempotency tables, with no migration. Same request
  and payload return the original message after a lost response or reopen;
  changed payload conflicts. New message events occur once. Normal message
  mentions route follow-up without granting worker start/resume/replacement.
- The reviewed payload/key is persisted in actor/Workspace/thread-scoped browser
  draft storage before transport. Uncertain requests remain locked to their
  original payload across reload. A later denial does not erase an earlier
  uncertain attempt. Retry is explicit; no automatic report submission/retry.

## Focused checks

- Control/dependency compilation and web type checks passed.
- Four new core/SQLite cases passed: actual HTTP projection/routing/events/retry,
  strict arguments and browser actor matching, current access on replay, byte
  limits, selected-source scope, expired/wrong-parent transaction rejection,
  concurrent storage retries, reopen and identity loss after service admission.
- Existing SQLite message-idempotency durability regression passed because the
  report operation shares that commit implementation.
- Three draft/recovery logic checks and six existing timeline checks passed.
- Two single-worker browser flows passed: review/edit/cancel/focus/post/parent
  navigation/reload, and an actually committed response deliberately dropped
  before explicit same-key recovery after reload. No duplicate parent post.
- Testkit captured actual development review and parent-post screenshots from a
  disposable fixture. Both were visually inspected; the review textarea was made
  tall enough for meaningful editing. The capture also exercised final UI/API
  posting, verified exactly one parent report, and recorded no page errors.

These are focused passes, not a local full-suite claim. Required ready PR CI is
the broad integration/browser/package gate. No provider prompt, production key,
installed configuration, normal agent session or release artifact was changed.

Artifacts: `/Users/davidkennedy/Workspaces/minuscule-labs/artifacts/manual-thread-reports-20261129/`.
Screenshots are development UI and fixture data. A packaged update is still needed
before the feature is available in the installed v0.0.48 application.
