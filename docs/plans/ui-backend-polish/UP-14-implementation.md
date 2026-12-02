# UP-14 implementation: safe, bounded optional browser storage

Owner: Opus UI (assigned by Foreman). Status: ready for review; writes paused.
Base: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus the accepted UP-00/01/02/03/13/15/21 working-tree changes.

## Behavior

- New `optionalStorage`/`optionalLocalStorage` helpers handle missing storage, a throwing `localStorage` getter (SecurityError), throwing reads, and quota or denied writes and removals.
  - Failed reads return `null`; failed writes and removals return `false`.
  - The existing preference helpers (`readSound`, `readSequence`, `writeReadSequence`, `writeSound`, `readFolderCollapsed`/`writeFolderCollapsed`) are now given this storage, so they keep their explicit defaults.
- **Workspace selection:** remembering the selection no longer runs as an unguarded write inside the load `try`. Before, a blocked write appeared as a false "Workspace load failed" alert and blocked navigation. Server and API failures still reach the UP-01 alert with Retry.
- **Remembered conversation metadata** (`minu-channels:known-conversations:<identity>`, key unchanged):
  - The cache is parsed through `parseKnownConversations`.
  - Non-array values such as `{}`, `null` or numbers, and malformed JSON, become `[]`.
  - Entries missing `id`/`workspaceId`/`name`/`createdAt`/`rosterRevision`/`participants[]` are dropped, and duplicate IDs keep the later copy.
- **Retention rule** (`REMEMBERED_CONVERSATION_LIMIT = 200`):
  - The selected Workspace's latest server list is always kept whole and replaces that Workspace's stale entries.
  - At most 200 entries are stored overall, dropping the least recently remembered other-Workspace entries first.
  - The same cap is applied when reading an oversized legacy cache.
- **Other guarded call sites:**
  - `last-workspace`/`last-conversation` writes in the app-shell route effect.
  - The browser read-mark write after a server-acknowledged read in `conversation-page.tsx`. A throw there previously skipped the `minu-read-state` refresh event.
  - Folder collapse reads in `navigation-sidebar.tsx`.
  - The return-conversation read in `conversation-settings-page.tsx`.
  - The agent configuration-warning get, set and remove in `agent-management-page.tsx`.
- **Unchanged:**
  - Key names.
  - Server read cursors stay authoritative.
  - Legacy browser read marks are still imported only when greater than the server value.
  - No account or service namespacing; that belongs to the hosted plan.

## Review round 2 (coworker REQUEST_CHANGES, message 135)

1. **The cap is now strict.** `rememberWorkspaceConversations` stores at most 200 entries in total. The selected Workspace's list comes first, in server order, and is truncated if it alone exceeds the cap. This is safe because the live selected list is merged separately from the server (`observedConversations`), so nothing disappears from the current view.
2. **Participant validation.** Every participant must be an object with a non-empty string `id` and a string `type`. `handle` and `displayName` are optional but must be strings when present. Conversations whose participants include `null` or malformed entries are dropped from the cache.
3. **Configuration warnings are no longer hidden.** `rememberConfigurationWarning`, `readConfigurationWarning` and `clearConfigurationWarning` keep an in-memory copy for the page session alongside the optional storage copy. If persistence fails, the agent page still shows the genuine launch-profile failure. Saving the profile clears both copies. The key name is unchanged.

Round 2 checks:
- `pnpm web:test browser-storage`: 6/6 passed. New or extended cases cover the 201-entry selected list, an oversized selected list in server order, `participants: [null]` and partial or malformed participants, and the warning with denied versus available storage.
- `pnpm web:test:browser collaboration.spec.ts --grep "repairs a failed initial agent launch profile" --workers=1`: 1/1 passed. This is the existing warning wiring.
- The `sidebar-settings.spec.ts --grep "full optional storage"` case: 1/1 passed.
- `pnpm web:check` passed. `git diff --check -- packages/web` is clean.

## Deliberately out of scope (call-site audit)

These storage uses have durability or fail-closed semantics, not optional-preference semantics. Changing them needs a separate decision:
- `conversation-composer.tsx`: drafts, skill request identity and receipts, failed submissions, steering attempts. UP-21 just changed its skill persistence.
- `workspace-create-dialog.tsx`: creation-intent deduplication intentionally fails closed.
- `image-draft.ts`: its unguarded draft write.

These were already guarded and are unchanged: `recipient-selection.ts`, `thread-selection.ts`, `member-roster.tsx`, `steering-controls.tsx`, the `search-page`/`activity-page` session view state, and `conversation-folders.ts`.

## Files

| File | Change | SHA-256 before → after |
| --- | --- | --- |
| `packages/web/src/lib/browser-storage.ts` | New helpers, validation, retention and configuration-warning fallback | new → `6630d14eda685f1b8993b6f526df44a04cb7ab8dbb3e1017ad5c1c93f2ca73d2` |
| `packages/web/test/browser-storage.test.ts` | New unit cases | new → `06bebd02aa5ce1dfc7faca62db2cbe94225804ba035c5a977835f7ab677f1b10` |
| `packages/web/src/components/app-shell.tsx` | Optional storage, validated/bounded known-conversation cache | `2050b87b4d0f161ec45001ac5a1294741136dd8eb73af5450fd16886f31af3cf` → `dabe7bac3e8888f9892a6adac9885b5e9d50108a4fb2fb46900a30dfd4edada6` |
| `packages/web/src/components/conversation-page.tsx` | Guarded post-acknowledgement read-mark write | `2b7880552e8600c0441da537acdfbce3fcb83817bb2c843532ff4d32b2c0056a` → `971c296a08e38f5daf858934b75e00400cd4599567385d0e10008d75a3189a33` |
| `packages/web/src/components/conversation-settings-page.tsx` | Guarded return-conversation read | `bb93d1d34daca92efbdfa848473b6b6510d717e79e91adbef516067b28504852` → `bcced4e15957c15f431d4493f8ec334e50c20844a5077d19a05cd0988da34701` |
| `packages/web/src/components/agent-management-page.tsx` | Guarded configuration-warning get/set/remove | `3a6913f41df8fbeb4f45843c714af22d22f294c919d965370305c7eb79589c1e` → `eb4cfaee0514515498df0a94b8d2fdff8feba4490924c89a94e88ca00006e029` |
| `packages/web/src/components/navigation-sidebar.tsx` | Guarded folder-collapse read (the getter itself) | `b167184d52d83c8e3031f7e76b43192796eb578ffde887723591e372282c012d` → `fb4bd46019b62a1aba702bdf35438cb98aea06ed91ef3004b590439e52f7e731` |
| `packages/web/test-browser/sidebar-settings.spec.ts` | One storage-failure wiring case | `acfb5dc942958bc56cb6614cf3629a0b9f73a7e01d9dac957048d762929252bb` → `cef4478ffcf2f21ed0b9b45d0f4eb1e28ad20e34e62d4d9c43a79f314ce1be76` |

The cumulative `git diff` digest of the six modified tracked files is `49b4625ab001d98c25c1016f554f047319606490ea81cc2e77339683aabe7d0c` (round 1 was `e212aa32842c9c17b0a8224bccb36a2470e01ea51bc527c793426ec693cdfcb6`). It includes earlier accepted UP-01/02/03 hunks in `app-shell.tsx`, `navigation-sidebar.tsx` and `sidebar-settings.spec.ts`.
`conversation-notifications.ts` needed no change: its helpers already take an injected storage, and `OptionalStorage` satisfies those parameter types.

## Checks run (focused)

- `pnpm web:test browser-storage`: 5/5 passed. Covers:
  - a throwing getter, throwing get/set/remove, and missing storage;
  - pass-through to working storage;
  - malformed JSON and `{}`/`null`/number/string shapes, plus partial or duplicate entries;
  - the legacy oversized cap;
  - retention ordering, protection of the selected list, and a conversation moved between Workspaces;
  - reporting of quota write failures;
  - preference-helper defaults over denied storage.
- `pnpm web:test:browser sidebar-settings.spec.ts --grep "full optional storage" --workers=1`: 1/1 passed. In this case every `setItem` throws QuotaExceededError and the remembered cache reads as `{}`.
  - The app opens the conversation.
  - Switching Workspace succeeds with no alert, and switching back loads the conversation log.
  - No page errors occur.
- **Negative control:** with only the in-`try` `last-workspace` write temporarily changed back to raw `localStorage.setItem`, the same case failed at the Workspace navigation assertion. The file was then restored, and its hash was confirmed unchanged.
- **Regression:** the same spec filtered to the workspace-selection, index-lookup and Back-to-workspace cases ran 6/6 in one run, including the new case.
- `pnpm web:check` passed. `git diff --check -- packages/web` is clean.

## Gaps

- Full CI has not run.
- A blocked *getter* (SecurityError on `window.localStorage`) is unit-tested only. The browser case covers quota writes plus a malformed cache, because the out-of-scope composer reads would still throw on a blocked getter.
- No measured storage-size budget; the limit counts entries, not bytes.
- **Composer limitation (Foreman decision, message 132; coworker note, message 135):** composer draft reads and writes stay unchanged in this slice. Returning an empty draft on a storage failure could silently hide saved work. This patch makes no claim that the composer works when storage is blocked. Draft-preserving recovery is tracked separately. As the coworker noted, a reads-only fallback would not be enough, because composer startup cleanup effects also touch storage. Durable request-write safeguards must be preserved.
