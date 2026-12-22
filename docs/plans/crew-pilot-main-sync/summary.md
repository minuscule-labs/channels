# Crew pilot v0.0.52 reconciliation

Merge released main `40bc47216715e90208d4fa65c3d1c0adc541c63a` into accepted Crew pilot `5a09f8051e273a8f4dc324a06b407038b0ad6a8c` without rewriting shared history. Native task adoption and thread presentation coexist with account/team/hosted ingress work.

## Direct resolutions

Released private `0031_native_task_tool_version.sql` and public `0022_message_task_contract.sql` remain byte-for-byte unchanged. All released migration SQL and journal prefixes independently match main. Only unshipped Crew migrations move: account principals to private0032, team auth to private0033, join receipts to public0023. SQL bodies match the accepted pilot originals. Journal indices/timestamps are ordered after released entries.

Direct conflict resolutions are the two migration journals and historical private fixtures `account-library.test.ts` and `agent-account-skills.test.ts`. Upgrade cutoffs/titles in `account-principals.test.ts` and `team-auth.test.ts` follow the renumbering. `team-membership.test.ts` adds upgrade/reopen coverage from released public0022 to0023.

Core/storage merge automatically retained additive Crew admission/join behavior. Released `agent-host.ts`, `native-thread-tools.ts` and `thread-tasks.ts` independently match main exactly. Frozen install did not change the lockfile or Runtime pin.

## Focused verification

Persistence/native task integration justifies this focused set, rather than UI or whole-workspace repetition.

- Writer: frozen install; `pnpm exec tsc -b packages/control --pretty false` passed.
- Writer: six explicit persistence files passed23 cases: private `account-principals`, `team-auth`, `account-library`, `agent-account-skills`; public `message-task-migration`, `team-membership`.
- Writer: `native-thread-tasks` patterns `restored legacy parent sessions|native main turn delegates` passed2; `hosted-server` pattern `hosted routes compose real sessions` passed1.
- Coordinator: immutable released/pending migration and journal checks passed; no unresolved files; inspected additive storage/service and fixture deltas.
- Coordinator: upgrade/legacy migration/local initialization patterns across private account/auth, public receipt/message migration and Control tests passed5; independently ran the two native parent/delegation compatibility cases, both passed.
- Whitespace checks pass. Full integration remains for required CI on the scoped PR and actual integration target.

## Limits

No MC-08 permissions implementation, release, deployment, installed-service restart, native session move or Runtime source modification. Main milestone #152 stays draft. The accepted pilot checkout advances only after scoped PR review and required CI.

## Acceptance

PR #156 source `d19970de9af69be9859dc4923b6c170dd867a997` against pilot `5a09f8051e273a8f4dc324a06b407038b0ad6a8c` passed all seven required CI jobs in run47022180797 and merged as `436cc80b92f6aa01068d75ebd877d0ee993c29d6`. Canonical pilot checkout fast-forwarded cleanly; no installed-service action.
