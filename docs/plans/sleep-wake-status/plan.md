# Sleep/wake presentation and lifecycle events

Implements issue #70 from released main f7f6fbc. The sleep engine and existing Workspace opt-in policy remain in place.

- Expose sleeping/waking through the shared control status, inspection API and MCP schema.
- Show policy-aware Sleeping and transient Waking labels in participant cards and Details; retain uncertainty and stopped/offline behavior.
- Emit committed sleep/wake observations through the existing audit callback/service log. Existing five-second status polling refreshes the UI; no new endpoint or timeline.
- Invalidate an earlier suspension confirmation before a new suspend or after an uncertain wake. This prevents stale timestamps from presenting a failed transition as confirmed.
- Keep Stop and Snooze/Archive behavior for sleeping agents, including exact-empty work and admission safeguards.

Focused verification covers label/tone policies, the shared status contract, real host held-resume/failure transitions and event ordering/privacy, observer failure, no wake from ineligible messages/stopped agents, MCP output, and one Chromium reload/transition scenario. Required PR CI supplies broad integration coverage. No installed-service changes, release or provider/model prompts are part of this task.

## Local validation

Passed control TypeScript build and web type check; 12 focused control sleep/wake/Snooze cases; 16 status-inspection cases; two MCP state cases; the Relay sleeping-attachment fence regression; 20 status-label cases; and one Chromium participant-card reload/transition check with one worker. A final test-only clock refinement also passed its focused held-resume regression. These are focused checks, not a full-suite pass. Required CI remains the integration gate.

## Restart recovery correction

A controller lost during wake could leave an old `sleptAt` value in a persisted `waking` row. Recovery now clears that confirmation in both rollback paths, and every new wake invalidates it before Runtime work begins. A working or otherwise unconfirmed recovered session stays uncertain; only newly verified suspension restores Sleeping.

Both SQLite close/reopen regressions failed on the original implementation and pass after correction: resume rejection, and resume returning while status remains working. The held-resume regression also checks immediate invalidation. Control typecheck, seven focused control cases, two adjacent Relay restore/fence cases, and the unchanged independent review probe passed. Original unaffected UI evidence is reused; new-head required CI remains the integration gate.
