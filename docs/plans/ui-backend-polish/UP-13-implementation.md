# UP-13 implementation: collapse simultaneous failure notices by trigger

Owner: Opus UI (assigned by Foreman). Status: ready for review; writes paused.
Base: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus the accepted UP-00/01/02/03/15/21 working-tree changes.

## Behavior

- When one agent fails on a loaded triggering message, the existing notice is unchanged: same markup, labels, owner/admin gating and details action.
- When two or more agents fail on the same trigger, the timeline shows one `article` labelled "Issue notices for N agents" under that message. It contains:
  - "Something went wrong with N agents", the latest failure time, and a visible summary listing up to three names plus "and K others".
  - A disclosure button, "Show N issues" / "Hide N issues", with `aria-expanded`/`aria-controls`. It is collapsed by default and works from the keyboard.
  - A list that is hidden until expanded. Each agent's latest notice gets its own row with a time and a "View details" button whose label is `View Runtime issue details for <name>`, the same as single notices. The button opens that participant's details and focus returns to it when the dialog closes. Viewers who aren't owners/admins get "An owner or admin can review the details." instead.
- Expansion state is local to the view, keyed by the trigger message's unique ID, and never persisted.
- These semantics are unchanged:
  - Only each agent's latest notice per trigger is kept.
  - Failures for different triggers stay at their historical positions.
  - Triggers that aren't loaded are not shown.
  - Full diagnostics are untouched.
  - No resolution is inferred from idle status.
- The existing auto-follow keeps the timeline at its end when an expanded group grows, and the visible-end read acknowledgement still applies when expanded notices fill the viewport.
- There are no backend or contract changes.

## Files

| File | Change | SHA-256 before → after (full) |
| --- | --- | --- |
| `packages/web/src/lib/turn-failure-notices.ts` | New pure `groupTurnFailureNotices` and `summarizeFailedAgents` | new → `ef863480c9c0932d9c72f620755c4a8eec6b9642a8debffa88cc634e494d111b` |
| `packages/web/src/components/conversation-timeline.tsx` | Uses the helper; adds `TurnFailureNoticeGroup`; shares timestamp/box styling with the single row | `c7ec3e09f93b0f6572664e8339e72029c533e031465221cff09984aeae2c1db7` → `b9a60f37b2fc6f0a0c824dad0ddebe39d9913a7085ee3ef933e5ecbaa626b3ef` |
| `packages/web/test/conversation-timeline.test.tsx` | Updated retry/dedupe expectations for grouping; new group-render and projection cases | `bd9bfc919e31da2e26b7ee0fb60fa5e4b982a1e4855c4ca4db407a7794a1215a` → `f5244c60c31dd50a3e739b0e9079c8abf0205022c15b66fe2114ea68163f20c5` |
| `packages/web/test-browser/pane-read-state.spec.ts` | The read-after-notices case now covers collapsed, keyboard-expanded and details-target states | `c73cbe2589dfcc14d5452d9027537cb959a3522ec0e1c735ec56a3c46d019468` → `62865a5e5213ec8c52e8c37e82bb372fd6b6616d481f3318506626aa331d2cc6` |

`collaboration.spec.ts` is unchanged (`8168ede3…`). The single-notice path didn't need edits.
Cumulative `git diff` digest of the three modified tracked files, which includes their earlier UP-00 hunks: `c66aa1938388b1ff21b842adc5b8781a876b4029b7a1a135caabf6d99e7d8351`.

## Checks run (focused)

- `pnpm web:test conversation-timeline`: 15/15 passed. This includes the four notice cases: single/gated, retry/dedupe, collapsed group and grouping projection.
- `pnpm web:test:browser pane-read-state.spec.ts --grep "collapsed and expanded failure notices" --workers=1`: 1/1 passed.
  - Collapsed summary in view and the message readable.
  - Enter expands the group, with `aria-expanded` switching to true.
  - Six detail buttons appear and the message leaves the viewport.
  - The held read retries and persists.
  - The details dialog opens for the chosen participant, and Escape returns focus to its button.
- `playwright test collaboration.spec.ts --grep "shows brief turn issue notices" --workers=1`: 1/1 passed (single-notice regression).
- `pnpm web:check`: passed. `git diff --check -- packages/web`: clean.

## Gaps

- Full CI has not run.
- Mobile layout was inspected in the markup (the row wraps with `flex-wrap`) but not browser-tested.
- No screen-reader run; accessibility is verified through roles, names and `aria-expanded` only.
