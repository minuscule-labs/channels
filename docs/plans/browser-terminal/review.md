# Browser & Terminal independent static review

Recorded 2026-12-01T21:15:36Z.

Reviewer: MinuCrew Reviewer (`identity_11902c7a924e4bff84727ee3ce391d75`). Implementation author: Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`), including preserved prior-worker implementation. This document is independent reviewer evidence; Builder's reported passing checks remain author evidence. Review outcome: changes requested, three actionable findings. No test acceptance or independent runtime pass is claimed.

## Exact target and integrity

- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`.
- Branch: `codex/crew-browser-terminal`.
- HEAD/base: `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus the uncommitted implementation.
- Target: all 22 changed/new non-doc files inventoried in implementation.md, including untracked source/tests. Tracked diff alone was not used as the inventory.
- Pre-review `python3 /tmp/crew-feature-fingerprint.py`: `2659e99e7e12c6fc916ce2c8795ffedf71d1912e79f523fdc97cb82b7a2e44f6`, matched assignment.
- Interim repeat after source inspection: same fingerprint.
- Final post-review `python3 /tmp/crew-feature-fingerprint.py`: `2659e99e7e12c6fc916ce2c8795ffedf71d1912e79f523fdc97cb82b7a2e44f6`, unchanged. This document is excluded from the source fingerprint.
- Only reviewer-owned `docs/plans/browser-terminal/review.md` was written. No source, tests, manifests, lockfiles, plan/author evidence, other checkouts, Notes or installed services were modified.

## Findings

### R1 — P1: Native dependency breaks the existing Linux update path

Changed locations: `scripts/build-release-package.mjs:125` (new release dependency) and `packages/control/src/terminal-sessions.ts:7` (eager native import). Existing contract: `packages/control/src/updater.ts:209` installs updates using `npm install -g --ignore-scripts`.

The node-pty 1.1.0 dependency available in this checkout ships Darwin and Windows prebuild directories, but no Linux prebuild. Its package.json install command is `node scripts/prebuild.js || node-gyp rebuild`; lib/utils.js loads build/Release, build/Debug or the matching prebuild and throws when none exists. Disabling install scripts prevents the Linux native build. The new dependency is imported before commands execute: local-cli.ts -> local.ts -> daemon.ts -> terminal-sessions.ts -> node-pty; server.ts also loads terminal-http.ts -> terminal-sessions.ts. Consequently, updating an existing Linux installation through the supported updater can install the package and then fail its version verification, leaving even CLI startup/service restart unable to load the native module. This affects existing commands, not only terminal creation.

Required correction: reconcile native delivery with the updater's script-disabled installation contract, and avoid making unrelated CLI startup depend on an unavailable optional terminal adapter. Do not simply remove the existing install safety policy without reviewing that contract. Add focused coverage of an installed update with the actual updater options on Linux. Existing smoke-release-package.mjs uses ordinary npm install, so its install path does not catch this mismatch.

Evidence is static inspection of the repository update/import/build paths and installed dependency implementation/prebuild inventory; no Linux update, release build, native install or service mutation was executed. This is a concrete compatibility issue beyond the handoff's generic unverified native-platform limitation.

### R2 — P2: Shell exit permanently removes the cleanup path for surviving jobs

Changed location: `packages/control/src/terminal-sessions.ts:112-119`; related early return at `:156` and shutdown filter at `:179-180`.

When the shell exits, onExit changes the terminal to exited and clears listeners without collecting or cleaning up owned jobs. stop() then returns immediately for that session, and close() skips it. The only descendant-group snapshot is taken during stop() while the shell is still marked running. A surviving background process therefore becomes unmanageable: the UI disables Stop, subsequent API Stop is a no-op, and host shutdown also omits cleanup. Ended-session eviction can discard its remaining metadata.

Message-6 follow-up: the initial signal-resistant child example was not sufficient by itself to distinguish ordinary job control from the documented intentional-escape limit. A narrower normal-case reproduction recipe is:

1. Use the supported Bash execution shell (`SHELL=/bin/bash` in an isolated test harness), with ordinary interactive job control and no custom logout hooks. `shell()` at :73-75 explicitly supports this shell through SHELL and as the fallback. Bash's `huponexit` option is off by default; startup files can change this, so the regression must establish its value.
2. In the created PTY, enter `sleep 600 &`, then `echo $!` and retain the background PID. The running job has its own job-control process group. A normal background HTTP server can be substituted after checking readiness.
3. At the shell prompt, enter `exit` (normal shell exit, not disconnecting the master PTY or sending SIGHUP). The expected failure is that the terminal becomes exited while the background PID remains alive; stop() and close() cannot clean it up. A quiet sleep avoids later terminal I/O affecting the example.

This recipe uses no nohup, disown, setsid, double-fork, ignored signals or application-directed reparenting. Reparenting happens as an ordinary consequence of the managed shell exiting. Bash only broadcasts SIGHUP on normal interactive login-shell exit when huponexit is enabled; receiving SIGHUP is a different exit path. Session-leader termination signals the foreground group, while an orphaned background group is signaled on this rule only if it has stopped members. A running background sleep is neither case. These semantics provide a concrete ordinary job-control failure scenario, rather than evidence of containing intentionally escaped daemons.

Primary references: [Bash Signals](https://www.gnu.org/software/bash/manual/html_node/Signals.html), [Bash shopt defaults](https://www.gnu.org/software/bash/manual/html_node/The-Shopt-Builtin.html), and [GNU C Library termination internals](https://sourceware.org/glibc/manual/2.22/html_node/Termination-Internals.html). Local /usr/share/man/man1/bash.1 confirms the unset-by-default shopt rule and conditional huponexit behavior; /usr/share/man/man1/zshoptions.1 describes zsh's HUP default. Do not generalize this normal-exit recipe to default zsh or a Bash profile enabling huponexit: those configurations can terminate an ordinary job themselves. Installed node-pty lib/unixTerminal.js:65-90 also shows that a shell exit can surface after a 200 ms socket-close fallback even if a background process held the slave; the wrapper does not retain or clean background ownership.

Required correction: keep process ownership/cleanup independent of shell state, retaining enough ownership information before the shell disappears to clean ordinary jobs on exit and host shutdown. Merely removing the stopped/exited filter after the fact is insufficient: processGroups() at :229-245 walks the current parent tree, and that relationship has already disappeared after shell exit. This does not require containing deliberately daemonized processes.

Focused regression needed: exercise the supported Bash/default-huponexit case, assert the ordinary background PID or app port closes after shell exit/host shutdown, and ensure reliable teardown. terminal-sessions.test.ts:111-132 tests stopping a signal-resistant job before shell exit; its natural-exit test at :86-109 has no surviving child. The recipe above has not been executed by Reviewer. This remains an actionable static finding supported by source and documented shell/process semantics, not an independent runtime reproduction; Verifier retains artifact ownership.

### R3 — P2: Preview popups escape the credentialless network context

Changed location: `packages/web/src/components/conversation-work-pane.tsx:104-105`, specifically sandbox `allow-popups`.

The iframe's initial document is credentialless, but permitted popups are not. Chrome's primary documentation explicitly says popups from credentialless frames use a regular top-level context with noopener: https://developer.chrome.com/blog/iframe-credentialless/#are-pop-ups-created-from-iframe-credentialless-credentialless-as-well . Thus clicking an in-app target=_blank link or gesture-triggered window.open can navigate from the supposedly isolated preview into the normal cookie context, without using Crew's explicit external-open control. A popup to a loopback endpoint can send existing applicable cookies, e.g. a normal Lax host cookie on its top-level GET; popup destinations also bypass validatePreviewUrl. Noopener prevents window communication, but does not preserve credentialless requests. Inherited sandbox restrictions do not make the popup credentialless.

Required correction: remove allow-popups for this isolated first slice and retain the explicit external-open action, or provide an equally strong isolation policy for popup navigation. Add one focused repository browser assertion that preview content cannot open an ambient-credential popup. The current browser test at work-surfaces.spec.ts:51 asserts the permissive sandbox string and only checks credentials on the initial iframe request (:54), so its passing evidence does not cover this escape.

Evidence is source plus primary browser documentation, not a browser reproduction. This finding does not claim a demonstrated bypass of Crew's SameSite=Strict session cookie, origin checks or resource authorization; it identifies loss of the promised separate cookie context for preview-initiated navigation. Remote navigation within the credentialless frame itself is a disclosed limitation and is not separately reported as a defect.

## Reviewed scope and positive observations

Read AGENTS.md, plan.md and implementation.md, the actual tracked diff, every new source/test file, dependency/lockfile changes, release script and relevant existing authorization/session/updater paths. Inspected:

- Browser-session-only terminal routing; Host and Origin checks run before the terminal handler. Agent bearer credentials do not become terminal authority. List/create/input/resize/stop/attach require actual human Workspace owner/admin plus active Conversation participation; session identity/Workspace/Conversation matches are independently checked. Canonical working folders reject outside-root symlink resolution. Thread directory resolution uses the parent folder while preserving the requested resource ID.
- Private no-store terminal responses and SSE, bounded request bodies/deadline/concurrent admission, input/session/attachment/replay limits, cursor validation before SSE 200, Last-Event-ID precedence, explicit replay gaps, output-time cookie authentication and 15-second membership/resource refresh. Terminal output and absolute working paths are not emitted into public Conversation events. The 15-second resource revocation window is disclosed, not treated as an instantaneous guarantee.
- PTY job-group Stop/TERM/KILL, shutdown waiting, cleanup state accounting and possible natural-exit loss above. Deliberately daemonized/reparented descendants and processes created after a stop snapshot remain outside the stated containment guarantee.
- Lazy xterm and fit imports, queued input bounds, reconnect cursors, resize dispatch, ended-state remount, detach/reopen selection, Conversation-keyed pane state and desktop/mobile CSS. Static inspection does not establish actual interaction/layout behavior.
- Initial HTTP(S) loopback-only URL admission, credentialed URL rejection, Crew-hostname rejection, fragment removal, direct iframe embedding without an arbitrary-target proxy, opaque-origin sandbox, credentialless capability gate, no-referrer, external open, redirect limitations and the popup issue above.
- Native dependency externalization and release manifest inclusion. Cross-platform clean install/update and packaging acceptance are not established by source-checkout PTY success.

No other actionable defects were identified in these reviewed paths. This is not a broad security audit or full-suite acceptance.

## Checks, results and limits

Independent commands, always with the assigned checkout explicitly set as cwd:

- `git status --short`, `git status --porcelain --untracked-files=all docs/plans/browser-terminal`, `git branch --show-current`, `git rev-parse HEAD`, `git diff --stat`, targeted `git diff`, `rg`, `rg --files`, `cat`, `sed`, `nl`: inspected actual source, untracked inventory and relevant architecture/dependency contracts. One combined read command stopped at an unmatched zsh scripts/install* glob; the remaining intended reads were issued with explicit existing paths. No evidence relies on the skipped portion.
- `python3 /tmp/crew-feature-fingerprint.py` before review and during review: matched the assigned fingerprint.
- `git diff --check`: exit 0 for tracked changes. New review document received a separate content/whitespace review.
- Primary Chrome credentialless documentation consulted to resolve popup behavior; source-derived scenarios are labeled as static findings.

No builds, unit tests, repository browser tests, interactive browser automation, release/packaging checks or automated artifact writes were run by Reviewer. Verifier owns runtime/build/browser checks and artifacts; Builder's 10 backend/3 web/1 browser cases are attributed author results only. The findings above were not dynamically reproduced. Required CI, Linux native update/install and exact packaged-artifact acceptance remain outstanding. No merge/tag/deploy, management mutation, new Workspace/agent or source writer was initiated.

## Handoff and ownership

Review is complete with changes requested. Reviewer releases process/check ownership at handoff and retains no running test/build processes. Source remains frozen under the owner's instruction until both independent assignments return; this review does not authorize Builder to resume writing. Foreman should collect Verifier's result and coordinate an explicit correction assignment for R1-R3. Corrections require a new source fingerprint and focused follow-up evidence; these findings apply only to the exact target above.

## Message-6 follow-up integrity

Reviewer refined R2 against ordinary Bash job-control semantics in response to the owner's specific concern. No tests, builds, PTYs, background jobs or reproduction commands were run. Reads were limited to the assigned source/evidence, installed dependency implementation, local Bash/zsh manuals and primary documentation. Attempts to read absent local exit man pages and fetch some documentation URLs failed; conclusions rely on the successfully read local Bash/zsh material and cited primary results. Only this review.md was updated. Pre-follow-up source fingerprint and the intermediate repeat both matched `2659e99e7e12c6fc916ce2c8795ffedf71d1912e79f523fdc97cb82b7a2e44f6`; final post-follow-up repeat also matched that exact fingerprint. `git diff --check` and review-document whitespace validation passed. Process/check ownership remains released; no source writer is authorized by this clarification.

## Targeted correction closure — 2026-12-01T21:32:48+00:00

Independent reviewer: MinuCrew Reviewer (`identity_11902c7a924e4bff84727ee3ce391d75`), responding to Conversation sequence 12. Correction author/checks: Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`). **Targeted static result: PASS; R1, R2 and R3 close for the explicitly scoped local first slice. No new actionable defects identified in the correction delta.** This section supersedes the original changes-requested outcome for these three findings on the new target only; the original findings, shell-semantics clarification and attribution above are preserved. Static inspection of test assertions is not independent runtime acceptance. V-01's assertion design is addressed; Verifier owns its runtime closure.

### Frozen target and inspected correction scope

- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; explicit cwd on every command. Branch `codex/crew-browser-terminal`, HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b` plus the uncommitted implementation, including untracked files.
- Pre-review, intermediate and post-review source fingerprint: `8f7f425cbc9e8dd192bd95f7ebf048e7be04ee51668620cb2666d8679767586f`. The target remained stable. All 24 actual file hashes matched rework.md; comparison against the original 22-file hashes confirmed exactly the nine listed correction paths differ (two are new).
- Read all nine actual files: control contracts.ts, terminal-http.ts, terminal-native.ts, terminal-sessions.ts; terminal-native-compatibility.test.ts and terminal-sessions.test.ts; web conversation-work-pane.tsx and work-surfaces.spec.ts; scripts/build-release-package.mjs. Also checked updater/install/import boundaries and current plan/implementation/rework evidence. No reliance on the author's summary alone.

### R1 closure — graceful native unavailability preserves the update contract

`terminal-native.ts:4-18` has a type-only node-pty import and creates the module resolver without loading node-pty at module initialization. Only terminal support/create calls invoke the caught require. `terminal-sessions.ts:75,89-102` separates module support from shell creation, rejects unavailable support with sanitized 409, and sanitizes actual spawn failure. `terminal-http.ts:90-92` adds support status to the private list response; the pane at :27-30,79-80,87,94 displays unavailability and disables creation. Native module availability is correctly documented as weaker than successful PTY creation. The actual release boundary leaves node-pty external; `updater.ts:209` still uses --ignore-scripts and was not modified.

The installed-layout test at :27-106 bundles the actual compiled CLI/control graph into an isolated fixture and uses the updater's real npm install -g --ignore-scripts arguments, with private prefix/offline settings. It keeps actual node-pty JS but removes native artifacts, asserts a fixture install sentinel did not run, tests both missing-binary and missing-package layouts, and checks CLI version/help, authenticated health/list, unavailable diagnostics and create 409. Static inspection confirms this tests the previously broken eager-import boundary. Its unrelated dependency symlinks and omitted build-only headers are disclosed, not presented as a clean product installation.

Closure is the owner's explicitly authorized graceful-degradation scope. **Linux native delivery has not been solved or accepted.** Script-disabled Linux layouts without independently provisioned compatible native support remain terminal-unavailable. Neither this review nor the macOS installed-layout fixture establishes Linux update success, exact-artifact acceptance, native ABI/architecture coverage or full service startup in that layout; those remain gates. No arbitrary dependency install scripts were enabled.

### R2 closure — cleanup survives shell UI exit

`terminal-sessions.ts:103-118,148-158,183-217,280-292` now records ownership while the ancestry is visible: creation, one manager-wide 250 ms refresh and immediately before newline/EOF input. The map persists beyond shell exit. onExit invokes cleanup (:121-130); Stop invokes it regardless of running/exited UI state (:167-171); host close refreshes, stops all sessions and waits (:174-180). Retained ownership/pending cleanup prevents ended-session eviction and participates in active-session limits (:84-93). The previous permanent state-based cleanup omission is removed.

Signaling refreshes the process table and drops entries whose PID birth string/group no longer match, excludes zombies, and derives groups from currently verified owned members (:195-206,263-292). It does not blindly signal saved historical PGIDs, nor retain a raw root-PID kill fallback when enumeration fails. Descendant discovery is bounded to 4,096 records per session. This is materially safer against ordinary PID/group reuse, while ps lstart has finite resolution and lookup-to-signal is not atomic; no adversarial reuse/containment guarantee is accepted.

The added regression at terminal-sessions.test.ts:138-173 explicitly observes the shell exited while the ordinary background app is still alive, then checks process termination and port reuse across Stop/shutdown, with an unrelated detached group surviving. PID teardown is registered. The portable fixture uses HUP/TERM handlers to guarantee survival/escalation under the selected shell; it is not a fresh execution of the trap-free Bash/huponexit-off recipe above. It still exercises the original lost-ownership path without nohup/disown/setsid/double-fork. Source ownership retention itself is independent of those handlers.

Closure covers discoverable ordinary jobs and the state-based omission. Polling/discovery races, already-escaped ancestry, process-table failures, record caps and intentional daemonization remain disclosed best-effort limits. This static pass does not elevate those limits into full process containment.

### R3 closure and V-01 assertion review — isolated preview cannot open popups

The product iframe at conversation-work-pane.tsx:107-108 now has only allow-forms, allow-modals and allow-scripts; allow-popups and allow-popups-to-escape-sandbox are absent. Explicit URL-validated external open remains at :101. This closes the reported preview-initiated popup escape without adding navigation/proxy authority.

The browser test's assertion design is meaningful:

- work-surfaces.spec.ts:43-63 creates an explicit Lax cookie and proves it reaches both a normal page and an otherwise equivalent sandboxed, no-referrer, non-credentialless frame at the exact preview URL before the product frame's cookie-free assertion (:71-75). This distinguishes credentialless cookie isolation from the earlier possible SameSite-only explanation.
- :49-52 proves ambient localStorage write/read works, and :76-77 checks the actual opaque-origin product preview receives SecurityError. This supports the combined sandbox/credentialless policy; it does not prove credentialless alone caused storage isolation or cover all storage APIs.
- :78-82 clicks a real app button invoking window.open, checks the synchronous blocked result, no extra page and zero controlled popup requests. The sandbox string assertion also excludes popup permission. This is stronger than checking attributes alone. The no-request/page observation is representative, not a broad navigation matrix.

Author reports of a passing Chromium flow and its screenshot are Builder evidence only. Reviewer did not run the flow, operate a browser or claim a current screenshot/test pass. No additional browser-source research was needed to establish removal of the previously identified permission.

### Independent commands, limits and released ownership

Commands: pre/intermediate/post `python3 /tmp/crew-feature-fingerprint.py`; git branch/revision/status, targeted git diff, nl/sed/cat/rg source reads; a read-only Python SHA-256 comparison of all 24 inventory entries and the original hashes; `git diff --check`; review-document content/whitespace validation. Source identity/inventory checks matched and whitespace checks passed. Only this review.md was appended; source, tests, manifests, lockfile, other evidence and build/browser artifacts were not changed.

No builds/tests, native installation, PTY/process experiments, browser execution, release/package workflows or management mutations were performed by Reviewer. Independent runtime closure remains Verifier's assignment. Required CI, current production bundling, Linux/native provisioning and exact installed-artifact/update acceptance remain outstanding as documented in rework.md. Passing this targeted static review does not approve merge, release, deployment, installed-service replacement or broader first-slice product acceptance.

Reviewer releases process/check ownership now; no review-owned test/build/background process exists. No source/test writer is authorized by this result. Foreman should reconcile this static PASS with Verifier's targeted result before further acceptance or work assignment.
