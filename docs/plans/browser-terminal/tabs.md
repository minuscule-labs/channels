# Browser-style work tabs — Builder handoff

Recorded 2026-12-01T22:28:46+00:00 by Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`), sole source/test writer for Conversation assignment 18. Status: implemented and author-checked; awaiting targeted independent UI review/verification. No self-approval, Done or release claim.

## Exact target

- Assigned checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; all tool commands used explicit cwd here.
- Branch: `codex/crew-browser-terminal`; HEAD/base remains `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`. Changes are uncommitted, including untracked files.
- Entry fingerprint confirmed by `python3 /tmp/crew-feature-fingerprint.py`: `8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`, covering the 24 non-doc files independently closed at Conversation sequences 15–17.
- New full non-doc fingerprint: **`c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`**, also 24 files. Algorithm remains sorted changed tracked/untracked relative path, NUL, full bytes, NUL, SHA-256. Current individual hashes appear below.
- Exactly six frontend files differ from that baseline. All backend/native/process/updater, contracts, dependency/lockfile, fixture-server and `conversation-page.tsx` bytes match the independently closed target. Prior independent evidence remains attributed and intact in review.md/verification.md; it does not independently approve this UI refinement.

## Implemented UI and state

The supplied compact/full screenshots were inspected locally as visual references. No reference screenshot was copied into the repository or product. The chrome lives **inside the existing Conversation side pane**; the Conversation remains alongside it on desktop. No external browser tabs or top-level peer Conversation tab were introduced.

- A compact horizontal tab strip has terminal/browser icons, meaningful titles, rounded selected state, per-tab close and a plus menu. New terminal explicitly creates one PTY; New preview creates only a frontend page tab. Several terminals and previews coexist. Running terminals without an open tab appear as explicit Reopen actions in the plus menu; no terminal dropdown or fixed mode switch remains.
- Terminal tabs show local host, actual session state and explicit Stop. Closing a tab only unmounts its frontend attachment; it does not Stop. A hidden/reopened pane restores intentionally open tabs, preserves deliberately closed tabs as closed and never creates extra PTYs automatically. Stored terminal IDs are reconciled against the authenticated scoped session list; stale IDs are removed, while newly discovered sessions are not silently adopted.
- Preview tabs each retain their own draft address, committed URL and reload state. Content remains mounted while switching tabs, so an existing iframe's document and an interactive PTY attachment continue. Committed page paths supply a short leading title so different paths remain distinguishable in compact tabs. Header overflow scrolls horizontally and all controls use app theme tokens.
- Roving tab focus supports Left/Right wrap, Home/End and Delete to close. Tabs/panels have stable ARIA relationships and hidden inactive panels. Closing selects/focuses the adjacent tab or returns focus to + when empty. Menu reopen actions have stable accessible names, separate from visual timestamps.
- Below 1024 px the existing pane becomes a full-screen overlay; the close control remains visible. Desktop retains the split pane. The automated flow includes one narrow-screen access check, without repeating a viewport/action matrix.
- Tab metadata is saved in Conversation-keyed **sessionStorage**, with safe parsing/bounds and URL re-admission on restore. Storage-disabled browsers work in memory. At most 12 frontend tabs are open at once; this is separate from existing backend PTY limits. No terminal output or private working paths are saved to tab metadata or public Conversation events.
- Native availability diagnostics and explicit unavailable states are preserved. In-flight session-list reads cannot overwrite a newer session mutation/event. Substantial xterm imports remain lazy.

Preview admission and isolation are retained: only validated loopback HTTP(S) URLs, no URL credentials/current Crew hostname, credentialless opaque-origin sandbox, no allow-popups, no referrer and explicit validated external open. Unsupported credentialless browsers cannot embed. No backend, security-policy or dependency simplification was made.

## Exact UI delta

| File | Change |
| --- | --- |
| `packages/web/src/components/conversation-work-pane.tsx` | Tab chrome/menu, per-tab panels/controls, explicit terminal reopen, independent preview drafts/pages, scoped session restore, keyboard/focus, and async list/mutation ordering. |
| `packages/web/src/lib/work-surfaces.ts` | Small explicit tab model, open/select/close/reconcile/restore helpers, keyboard neighbor selection, page titles and tab bound. Existing loopback validation/session selection behavior retained. |
| `packages/web/test/work-surfaces.test.ts` | Seven additional focused model cases for independent state/restore, close-neighbor behavior, explicit terminal reopen/dedup, stale-session reconciliation, unsafe saved data, keyboard selection and bounds; existing three cases retained. |
| `packages/web/src/styles.css` | Theme-token tab/address/control chrome, horizontal overflow, hidden-panel rule, and representative desktop/overlay breakpoint. |
| `packages/web/src/components/conversation-terminal.tsx` | Demonstrated wiring need beyond the initially listed files: persistent inactive tab panels must skip hidden zero-size fitting and refit on activation. Active tracking does not recreate the PTY/EventSource; loading/ending an inactive terminal cannot steal keyboard focus from the tab strip. |
| `packages/web/test-browser/work-surfaces.spec.ts` | Existing real PTY/preview flow adapted to tabs; adds independent preview state/DOM continuity, keyboard/close focus, terminal close/hide/reopen without extra PTYs, a second PTY with its own Stop, one narrow access check and current screenshot. Original cookie positive control, storage denial, popup blocking, replay, reload, process-port shutdown and public-message marker assertions remain. |

Docs written: plan.md, this tabs.md, summary.md and the screenshot below. Prior independent review/verification and historical implementation/rework evidence were not rewritten.

## Focused author checks

Before testing, identified changed tab state, UI wiring/focus/visibility and the smallest useful checks: the affected web logic file, web typecheck, one updated repository browser case and a production web bundle check for changed lazy UI/layout integration. Environment remains macOS arm64, Node v22.23.0, pnpm 8.15.5.

| Command | Observed result |
| --- | --- |
| `pnpm web:test work-surfaces` | Passed 10/10 in one file, 156 ms: seven new model cases plus three existing URL/session cases. |
| `pnpm web:test work-surfaces -t 'switches and restores'` | Passed 1 selected case, 9 skipped, after improving path-first tab titles. Other model/validation functions and tests were unchanged after their passing run. |
| `pnpm web:check` | Passed on final UI/test bytes. Also passed before the browser label correction; no type failure occurred. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts --workers=1 --retries=0` | Final run passed 1/1, one worker/no retries: 5.9-second case, 7.8-second total. First run reached terminal reopen but timed out matching the item name because a visual timestamp changed its accessible name. Corrected the product action's aria-label, kept the exact test match, then reran this same spec. No assertion was weakened. |
| `pnpm --filter @minu/channels-web exec vite build` | Passed, 5.89 seconds. xterm remains a separate 289.67 kB JS chunk (72.13 kB gzip); fit and terminal CSS remain separate. Vite's over-500 kB chunk warning remains for application bundles; no bundle-size optimization is claimed. |
| `git diff --check` | Passed. Changed docs/text received content/whitespace review; screenshot visually inspected with a local image-view tool. |
| `python3 /tmp/crew-feature-fingerprint.py` | Entry `8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`; final `c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`. A per-file SHA comparison confirmed the only baseline delta is the six frontend files above. |

No backend tests/compile, full workspace/web/browser suites or release/packaging workflows were rerun. There is no new backend/dependency risk: the backend/native/update/isolation baseline byte hashes are unchanged, so its independent evidence remains applicable. The newly changed UI has author evidence only until targeted independent closure.

## Screenshot

![Conversation alongside terminal and browser work tabs](artifacts/tabs-work-surface.png)

Source: the **passing repository browser run**, `packages/web/test-results/work-surfaces-real-termina-36821-detach-and-explicitly-stops-chromium/work-tabs.png`, copied here to survive future test artifact cleanup. SHA-256: `50e2078f4d24a734ed78d3b009ea3886f1edd7c500040c265c7c2a61be98a75c`. It shows the Conversation alongside an active isolated app preview, a terminal tab and a second browser page tab. This is our test fixture UI, not the installed service or a copied private reference.

## Limits and ownership

- Session storage is scoped to this browser origin/tab and Conversation. Switching preserves live panel documents; hiding/unmounting the entire pane or reloading the app rebuilds attachments/iframes from stored URLs and session IDs. In-page DOM state is not promised across a full pane unmount. Storage-disabled browsers lose tab metadata when unmounted, while PTYs remain explicitly reopenable.
- Preview titles/addresses describe the last explicitly opened URL. Iframe navigation/history is opaque; there are no decorative back/forward controls or claims to track cross-origin redirects/history. The existing combined sandbox/credentialless storage and popup policy remains; alternate storage APIs, unsupported browser interactions and redirect matrices were not expanded.
- One desktop Chromium flow plus one 600 px overlay-access check ran. No full viewport/action matrix, alternate-browser or 12-tab visual stress run was added. Model bounds and CSS overflow are covered at their appropriate levels. Full native/Linux/exact-artifact acceptance and CI/release gates remain as documented in the independently closed baseline.
- No merge/tag/deploy, installed-service/Runtime/hosted/naming change, Notes edit, external browser management, Workspace/agent/native child task creation or dependency change occurred. All Channels management uses its authenticated API. No interactive browser automation was used; browser execution is the repository's Playwright test only.
- All author checks have completed. At the attributed Conversation handoff, Builder releases source/test and artifact ownership and awaits targeted independent UI review/verification. No further source writer is authorized by this document, and no independent approval/Done status is claimed.

## Full current non-doc inventory

| File | SHA-256 |
| --- | --- |
| `packages/control/package.json` | `8e1c44de77795a38394dab33b82a0d4399623a72ac9a42e61ef6aa1f472ce861` |
| `packages/control/src/client.ts` | `f5a61baefbe397aabd7beafe04d279a82f163dc9570875ed1193bd72286d014a` |
| `packages/control/src/configuration.ts` | `ff5ea54aa6a4bd0756f23f2ca245865d006870d9eef377823946c18513b4fbf8` |
| `packages/control/src/contracts.ts` | `840c29dbc0da288e50c05d574bc4b2b060421a4980ea3860d03baeb53fa22005` |
| `packages/control/src/daemon.ts` | `368049f5b1c3ca5180f1dc9ff1a3d02f45b54e48e1a9927f91ef725dd8df425e` |
| `packages/control/src/server.ts` | `cbda69e4203b642cd068417709f5058eceb0e1143814df5538af84b40fc6e0d1` |
| `packages/control/src/terminal-http.ts` | `3862447ced8c5dc55e92e9ca5b29a4cbd12e78a4c3b49df3eb3f538c0cb53a80` |
| `packages/control/src/terminal-native.ts` | `7eba5e6d7e4ef2f6a0be637c4a8c12c296c8aa0886bcd72bbca713427888cf59` |
| `packages/control/src/terminal-sessions.ts` | `2403fdc38d83b8389507b99cbc974345e94b1d299b63236ea0fcb74454354a4b` |
| `packages/control/test/conversation-presets.test.ts` | `cb925bd3225a6073368f877cd51abddd6fe6847de7e9efaf6a71b77a99209d80` |
| `packages/control/test/terminal-http.test.ts` | `cedac63f6727c3b7bb6c482badeacae7b4d1a1be2c1d2dbf637dcabbfb80fdce` |
| `packages/control/test/terminal-native-compatibility.test.ts` | `8201657d46e3a331ae7946f11e6a643efbac430eede5eb640dba7706659b5bef` |
| `packages/control/test/terminal-sessions.test.ts` | `4dcac42dbe7d583d534ef60c0245dd940567e1919d46fa780952cd8fa3a3796f` |
| `packages/web/package.json` | `fb59b1d473b0412a222edcdc1c9f2202b527e6ed1f7578b64189e952778720e0` |
| `packages/web/src/components/conversation-page.tsx` | `f9fb19a4e3c10a7cb04d92c5405c1e723c6101733318113cb55279d7b3d941d2` |
| `packages/web/src/components/conversation-terminal.tsx` | `1e976458395db2828ab181b619d401d9abc3cb1ce146d351ad18d203cfd00e44` |
| `packages/web/src/components/conversation-work-pane.tsx` | `9bff7943fb74dda254cb724ba59adea60f42226dad9f35a5cce51ae8504ceb3f` |
| `packages/web/src/lib/work-surfaces.ts` | `e9bc1ee9395a9bb7e0d879bf96fc1c589508dbf7fde2a768af405ebddd3eda79` |
| `packages/web/src/styles.css` | `c5df044900e95a77cdcd56f82dc7b9eeeb0820bc684ec2b291a007be37ba2bb5` |
| `packages/web/test-browser/fixture-server.mjs` | `e25e9018b83df90b72c91639eeef765c8a4a5e7a61127b56c72546be7f614a71` |
| `packages/web/test-browser/work-surfaces.spec.ts` | `bce557768b5c0f7e464229c2cea039881bdd54cd1ff2f99d956b2d7fecd89858` |
| `packages/web/test/work-surfaces.test.ts` | `28164fdc3084dc6f46bb599254723983a22ac65129335693b2c6759825189e81` |
| `pnpm-lock.yaml` | `9fb124b21f1c5e3a2f0bbd81a129764ca62a041e2e37f228248364953b788336` |
| `scripts/build-release-package.mjs` | `77ec335b81f374bd3d2f5ed1f578091527fc1f07ad278a21ee9a6ac18f6630c0` |

## Authenticated Conversation handoff

HTTP 201: message `message_01a233baadf770d598c9c5fd22daf2f9`, sequence 20, canonical Conversation `conversation_65a4f36da69a48cfbd0f1ed8764d4345`. Stored sender is owner `d1c39842-5f5d-444a-8fd6-4a2052a7915c`; body explicitly attributes implementation/checks to Builder, releases source/test and artifact ownership, and requests targeted independent UI closure through Foreman.

API readback HTTP 200 verified the handoff message ID, sequence 20 and exact source fingerprint.
