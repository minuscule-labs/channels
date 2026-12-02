# UP-21 implementation handoff

Status: implemented; coworker review and independent verification pending. Source/build/test writes paused. No native board property update claimed.

Task: https://notes.minusculelabs.com/notes/note_01a2322eda0b7424b9cda4ca2c839c3f

Target: `/Users/davidkennedy/.codex/worktrees/ui-backend-polish/channels`, branch `codex/ui-backend-polish`, HEAD/base `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus working-tree patch. Sole source writer: sol-med. Prior task source files were not edited.

## Exact patch

- `packages/web/src/components/conversation-composer.tsx`
- `packages/web/test-browser/skills.spec.ts`

`git diff -- <these two paths> | shasum -a 256`: `0c9d17b15a64c046670451fe601e2d2d3a7b39e756513db874722ec8f2e193c2`.

## Change

Two production lines inside settleSkill's existing current-scope + observed-publication + requestMatchesDraft guard now clear selected skill state and remove the scoped skillKey. Both direct publication and receipt inspection use the same settlement. Unconfirmed/failed/accepted-but-unpublished requests do not enter cleanup. A changed body, actor, skill identity/revision/source or targets still prevents cleanup. Scope key/unmount guards remain unchanged. Durable request receipts and sent-message skill metadata are untouched; next composer send is ordinary. No focus change or new side effects outside that guard.

Updated existing browser flows that intentionally send multiple skill messages to explicitly reattach each skill, rather than relying on the now-removed sticky attachment. Strengthened successful-send tests for no chip/no persisted selection, ordinary next send and retained timeline badge after reload. Strengthened lost-publication inspection for retained draft/selection/request before confirmation, then cleanup/reload; changed-draft inspection retains both the newer body and selected skill across reload. Existing parent/thread/human isolation test remains applicable.

## Observed checks

- `pnpm web:check`: PASS.
- `MINU_TEST_SKILLS_FIXTURE=1 pnpm --filter @minu/channels-web test:browser skills.spec.ts --grep 'successful skill sends|lost acceptance acknowledgment|committed lost publication|inspection preserves|parent/thread and human|Channel-wide and human|skill mentions use|multi-recipient skill sends|new active mentions|observed empty-argument'`: 10/10 PASS, one worker. Covers changed skill-send flows, ordinary/sticky recipient behavior, empty-argument receipt isolation, parent/thread/author draft isolation, success/reload, lost acceptance, lost publication and delayed inspection with changed draft.
- `pnpm web:test skills -t 'persists before|lost acceptance|uncertain publication|missing receipt'`: 4 PASS, 11 skipped by title filter. Existing receipt/request idempotency/recovery coverage.
- `git diff --check`: PASS.

No application check failures. No package build needed for this two-line web-only change; existing generated fixture dependencies were reused.

## Limits

Focused author evidence, not independent validation/full CI. No broad suites, release/packaging, backend/Runtime changes, merge/publish/deploy or running-service changes. No new delayed-result cross-scope browser case: existing scope-key/unmount guard is unchanged and existing parent/thread/human isolation case passed; delayed receipt with changed draft was explicitly exercised. Review and verifier acceptance remain separate gates.
