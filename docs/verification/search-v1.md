# Search v1 verification

Search adds workspace message search, conversation-scoped search (including all
thread replies), conversation-name lookup, and In/From/When filters. Results open
the exact main message or thread reply. Filter state survives Back and refresh;
an explicit repeated submission fetches fresh results.

## Tested state

- Worktree: `worktrees/channels/search`, branch `feat/search`.
- Base: `7190dd3adbc576ae1932dbe031fcb4e2cf1b141d`.
- Final independently tested working-state SHA-256:
  `153c8da538dab60ad794f29a1cd69f7fd7a3c1547c3f69438f5c4a95b32b06c6`.
- The verifier confirmed identical before/after manifests using
  `sh docs/plans/search/digest.sh`. This report was added after verification;
  implementation, tests, migrations, and screenshots were unchanged.
- Assurance: Standard. Final focused correction recheck: **passed**, with no
  actionable findings within that scope. Full-feature integration and release
  acceptance remain separate gates.

The verifier was already a Search participant. Verification ran in separate
focused task threads against a frozen worktree. The first task reached its
execution deadline before returning a structured result; its recorded outcome
remains blocked. Its completed command logs were inspected and reused explicitly
by the subsequent verifier task. Task completion was not treated as evidence of
a passing check.

## Observed independent checks

The initial task tested the pre-correction M7 state
`8ed88235eab1a6aa7e732b87303fb646b296b7f6c23b349eac7a2092668ca289`:

- Backend build and `message-search.test`: 10/10 passing.
- Web type check and search unit tests: passing; 14/14 unit tests.
- `search.spec.ts`: 4/4 passing with one browser worker. These exercise exact
  historical main/thread navigation, filters and Back/refresh, narrow layout,
  stale responses, and fresh identical-query submissions.
- Independent disposable-database probes: historical main and thread message
  fields and authored metadata preserved on upgrade; broader-case literal
  all-term search; an injected interruption after one committed backfill batch;
  remaining rows filled on reopen; repeated reopen and no-op backfill.

The initial independent excerpt probes found two defects: valid long terms could
be cropped out of snippets, and snippet boundaries could split combined emoji.
The implementer corrected these and froze the final state above.

The final task, **Recheck Search excerpts and migration evidence**, independently
observed:

- `pnpm exec tsc -b packages/storage-drizzle --force`: passing.
- Backend test-name filter `broader case folding|search excerpts keep`: 3/3
  passing; web safe-highlighting filter: 4 passing, 10 skipped.
- Unmodified independent excerpt probe: complete 200-unit terms visible on both
  storage backends; the recorded ZWJ excerpt starts at grapheme boundary 161.
- Additional service-level assertions: a valid 256-unit query returns its full
  match on both backends; highlighting preserves and marks that full term; a
  257-unit query is rejected.
- Additional ZWJ assertions: both excerpt boundaries (161 and 403) are grapheme
  boundaries, and highlighted text reconstructs the excerpt exactly.
- Unmodified independent persistence probe: passing on the corrected state.
- Final source digest unchanged before and after checks.

Earlier passing browser and type-check evidence was reused for the correction
recheck because the delta changed excerpt logic and its focused regressions, not
UI wiring or persistence. Author checks and their rationale are recorded in
[the workflow evidence](../plans/search/workflows-and-evidence.md).

## Limits and remaining gates

- Required CI, full suites, packaging, and release checks were not run as part of
  focused verification. No merge, release, or deployment is implied.
- Grapheme expansion is bounded to 32 UTF-16 units per excerpt edge. Unusually
  large clusters fall back to code-point-safe boundaries.
- Case folding does not remove accents or normalize composed/decomposed text;
  it does not expand `ß` to `ss`. Turkish dotless `ı` remains distinct.
- Large-data performance was not independently reassessed. Stored message text
  roughly doubles, and upgrade performs a batched startup backfill.
- Removed workspace members are not offered in From, its member selector has no
  type-to-filter control, and custom date links use the viewing browser's time
  zone. See the plan for these documented v1 boundaries.
- Current UI screenshots use synthetic browser-test fixture data, not production
  data: [screenshot checklist](../plans/search/screenshot-checklist.md).
