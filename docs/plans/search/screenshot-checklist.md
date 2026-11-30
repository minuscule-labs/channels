# Search v1: screenshot checklist (reusable)

Data source labels:
- **Mockup**: static HTML with synthetic content, not the app.
- **Fixture**: the real app against the browser-test fixture server, with seeded synthetic messages.
- **Live**: a real local workspace. Not used unless David asks.

Review status: `draft`, `posted`, `accepted` or `changes requested`.

Paths are relative to this folder (`docs/plans/search/`) in the
`worktrees/channels/search` worktree.

| # | View / state | Location / purpose | Data source | Viewport | Artifact | Version | Review |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Placement: Workspace results | Top-bar field, sidebar Find a conversation, results view with editable scope | Mockup | 1440×900 | `mockups/placement-desktop-results.png` | M0 | draft |
| P2 | Placement: Conversation view | Header magnifier + Cmd/Ctrl+F, scoped chip in the top bar | Mockup | 1440×900 | `mockups/placement-desktop-conversation.png` | M0 | draft |
| P3 | Placement: narrow | Top bar with navigation button and compact search; results | Mockup | 390×844 | `mockups/placement-narrow.png` | M0 | draft |
| A1 | Workspace search results | Top-bar placement, results with scope `All of <Workspace>` | Fixture | 1440×900 | `screenshots/a1-workspace-results.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| A2 | Find a conversation | Sidebar lookup open with matches and a badge | Fixture | 1440×900 | `screenshots/a2-find-conversation.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| A3 | Contextual search | Header magnifier, top bar showing the `in #conversation` chip | Fixture | 1440×900 | `screenshots/a3-contextual-search.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| A4 | Results scope | Conversation-scoped results with the scope selector | Fixture | 1440×900 | `screenshots/a4-results-scope.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| A5 | Exact thread reply | Parent plus thread panel, matching reply highlighted | Fixture | 1440×900 | `screenshots/a5-thread-reply-destination.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| A6 | No results / error | Error alert with Retry | Fixture | 1440×900 | `screenshots/a6-error-retry.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| A7 | Narrow results | Top bar and results at narrow width | Fixture | 390×844 | `screenshots/a7-narrow-results.png` | M6 (re-captured; shows the filter row) | posted (M1–M5 version) |
| B1 | Filters applied | From + When applied as chips, Clear filters, summary line, one thread-reply match | Fixture | 1440×900 | `screenshots/b1-filters-applied.png` | M6 | posted (Search message 15) |
| B2 | Custom range pending | Date range form labelled not applied until Apply; URL/results unchanged | Fixture | 1440×900 | `screenshots/b2-custom-range-pending.png` | M6 | posted (Search message 15) |
| B3 | Narrow filters | Pills wrap at 390px; From + When chips, Clear filters, results | Fixture | 390×844 | `screenshots/b3-narrow-filters.png` | M6 | posted (Search message 15) |

Capture command (fixture, one worker; writes only when the env var is set):
`MINU_SEARCH_SCREENSHOTS=1 pnpm web:test:browser search.spec.ts`. Fixture screenshots use the browser's
light colour scheme; the mockups use the dark palette.

M7 (case folding) changed no layout. Highlight marks now widen to whole graphemes, which only shows on
decomposed-accent or emoji-sequence text that the fixture doesn't contain. A1–A7 and B1–B3 are reused unchanged,
and none was re-captured.
