# v0.0.60 reconciliation author handoff

Accepted Crew base: `4fda77556130023f02d1a0ad30157a293b2e195b`. Merged exact main `f7f6fbce1b89483ede917b4deb1052579e5c2989` with `--no-commit` in `codex/crew-main-sync-v60`. The writer has not committed or pushed. Coordinator review and exact-target required CI remain the acceptance gates.

## Conflicts and decisions

Nine files had textual conflicts: `packages/control/src/agent-host.ts`; Core `conversation-service.ts`, `index.ts`, `storage.ts`; public storage `drizzle/meta/_journal.json`, `src/storage.ts`, `test/folder-storage.test.ts`, `test/message-search.test.ts`; web `conversation-settings-page.tsx`.

- Preserve both native context/autonomy methods and Crew account/Team APIs/storage exports. Root `package.json` auto-merged main version `0.0.60` plus Crew Docker scripts; the merged frozen lock installed without edits. `runtime-source.json` equals exact main Runtime `65815a2a28526dc53378b12c13c89c3c598b0062`.
- Storage membership arguments had conflicting meanings. Fourth argument remains released main's autonomy `approvalActorId`; fifth is Crew's `teamActorIdentityId`. Core explicitly passes both independently. Memory and SQLite retain their respective approval and Team removal predicates. Direct Team storage test call sites now pass the fifth argument; those tests cover active-agent approval, human removal, peer-admin removal denial and approval refusal after actor demotion.
- Preserve main's native binding/read authorities, read/collaboration tools, immutable native catalogue version, child native declarations and lease acquisition/renewal. Preserve Crew shared availability/session/provenance admission after awaited public checks, after source authorization before read/write result release, and at final delegation authorization. Child progress polls retain cheap cancellation/binding/lease fencing; new native effects and parent continuation/reporting retain full guards. No new availability gate suppresses an already-admitted ordinary reply.
- New native post/thread/report commits require a server-only final callback when used by hosted execution. Host captures a minimal Core port (mutation method and actual public storage reference), asserts exact equality with the registered shared-policy public authority before invocation and again at precommit, and refuses missing/foreign authority. Hosted factory supplies its existing Core service. Optional callback arguments remain nonserializable in-process arguments; neither HTTP nor host-tool input accepts them. Existing Core message/thread admissions are reused; report gains a final admission before storage. Standalone main's private HTTP mutation behavior remains unchanged.
- Main's sidebar activity read receives an explicit hosted `/api/crew/workspaces/:id/agent-activity` facade. It derives the actor from the pinned cookie, reuses the existing status projector, and rechecks all returned conversation scopes plus workspace/session before output. The browser adapter maps exactly that read. New internal agent-context, context-authorization and collaboration endpoints remain closed on hosted ingress.
- Main's local autonomy UI replaces the obsolete per-conversation delegation UI. Hosted settings explain operator-managed autonomy; Team availability stays distinct. Human focused-task create/close remain unavailable in hosted mode and are not offered in the UI; inherited client calls reject before fetch. Ordinary hosted threads and safe Start/Stop remain supported. No native/provider/filesystem configuration proxy was added.

## Persistence and retained preview compatibility

All 24 released public journal entries through `0023_agent_autonomy`, and all 32 released private entries through `0031_native_task_tool_version`, compare exactly with main; every corresponding released SQL file is byte-for-byte identical. Private Crew account/auth/shared-execution additions remain at `0032`–`0034`. Only the unshipped public Crew receipt migration moved from `0023_team_join_receipts` to `0024_team_join_receipts`; its SQL body is unchanged. The upgrade test now constructs the released public `0023` ledger, preserves an approved agent and human memberships, applies `0024`, and checks receipt persistence/reopen. Historical fixtures retain both main autonomy defaults and Crew receipt cleanup. Search fixtures retain the non-hex normalization marker to avoid random ID collisions.

The owner's retained experimental Docker/native preview data and backups were not opened, migrated, restored, rewritten or deleted. Their old Crew `0023` ledger is not the released main `0023` ledger. Current-source opening/restoration of that experimental state is not a supported automatic upgrade. Preserve it and use its matching prior source for inspection/recovery until an explicit upgrade is reviewed. New state requires a deliberate operator choice; this reconciliation makes no such choice and changes no live state. The active Docker guide now states this restriction. The MC-31 operator example pin is updated, while historical source/model proofs keep their original pins.

## Focused evidence

Frozen installs passed in both isolated worktrees. Channels `pnpm exec tsc -b packages/control --pretty false`, `pnpm web:check`, and `pnpm web:build` passed. The exact separate Runtime worktree `/private/tmp/crew-sync-v60-runtime-65815a2` passed `pnpm exec tsc -b packages/codex packages/claude-code packages/pi --pretty false`; no original Runtime edits or provider/model calls occurred.

34 unique focused cases passed (reruns are not added to this total):

| File / filter | Cases | Purpose |
| --- | ---: | --- |
| Control `native-conversation-tools`: `hosted native\|native main discovers\|focused task sessions use`, plus `approved native agent reviews` | 6 | Approved hosted read/write, held final-source read and real Core precommit revocation, wrong/missing port; local native reads/writes and focused native scope |
| Control `native-thread-tasks`: `native main turn delegates\|policy revocation while child runs\|workspace native child progress` | 3 | Parent continuation, retained unreported result, cheap polling ownership fences |
| Public `team-membership.test` | 4 | Independent Team/autonomy transaction policy, rollback, released `0023` to Crew `0024` upgrade/reopen |
| Private account-principals/team-auth/shared-execution: `upgrades` | 3 | `0032`/`0033`/`0034` upgrade and authority/provenance persistence |
| Public folder-storage/message-task-migration: `folder storage migration\|legacy task migration preserves` | 2 | Historical populated ledger and task data compatibility |
| Public message-search: `broader case folding` | 2 | Both storage implementations preserve deterministic normalization coverage |
| Public agent-context: `approved autonomy\|approval persists` | 3 | Main autonomy writes/read authority, revocation and SQLite reopen |
| Control hosted-server: `closed hosted ingress\|conversation creation rechecks administrator` | 3 | Existing network-bound ingress plus new internal-path denial and final admin admission |
| Control hosted-app: `persistent hosted app bootstraps` | 1 | Cookie/service/native ownership restart, Start/Stop, scoped activity success and foreign/revoked-account denial |
| Control local-runtimes: `local runtime loading exposes` | 1 | All exact-pin adapters load without starting work |
| Web `hosted-transport` | 5 | Fixed scope/author headers, narrow activity mapping, unsupported native/task refusal, delayed result and storage isolation |
| Hosted Playwright existing rich-app spec, one worker | 1 | Actual cookies/SQLite with fake Runtime: shared results/images, thread tabs, logout/recovery/restore behavior |

Backend native/loader checks used `MINU_RUNTIME_ROOT=/private/tmp/crew-sync-v60-runtime-65815a2`. The representative browser command was `pnpm --filter @minu/channels-web exec playwright test --config hosted-app.playwright.config.ts`, one worker. Its artifacts are under `packages/web/test-results/hosted-app-real-account-ri-5963e--and-clears-scope-on-logout-chromium/` (including `crew-rich-hosted-conversation.png`). `git diff --check` passed.

This is focused source compatibility evidence, not a full-suite or new genuine harness/provider proof. No Docker image was built/run, AWS resource changed, installed service restarted, owner database migrated, or release/tag attempted. Independent public/private stores still use explicit admission checkpoints, not a distributed transaction or rollback of effects committed before a later denial. Required current-target CI remains for broader integration, packaging, platform and browser coverage.
