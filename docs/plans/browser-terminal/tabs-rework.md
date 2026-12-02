# Work tabs T1 correction — Builder evidence

Recorded 2026-12-01T22:40:07+00:00. Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`), assignment 25. **Author-checked; targeted independent T1 closure pending.**

## Exact source

`codex/crew-browser-terminal`, HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus uncommitted tracked/untracked implementation. All commands used the assigned crew-browser-terminal checkout as explicit cwd.

- Entry 24-file fingerprint confirmed: `c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`.
- New full 24-file non-doc fingerprint: **`d0eaf7d3c7cfe28c0cafd264107cc545cd3828a95f742e647b5ab0ce8e60a78a`**, computed by `python3 /tmp/crew-feature-fingerprint.py` (sorted relative-path/NUL/file-bytes/NUL; includes untracked files).
- Only `packages/web/src/components/conversation-work-pane.tsx`, `packages/web/src/lib/work-surfaces.ts` and `packages/web/test/work-surfaces.test.ts` differ from the entry inventory. The other 21 file hashes match tabs.md. No markup, CSS, labels, layout, isolation, backend, dependency, fixture or browser-spec changes.

## Correction and checks

`SessionListRequests` is the production-owned sequencing policy. Starting any list supersedes every older list; create admission and session updates (including Stop results/SSE) invalidate pending lists. Only the current active generation may publish success **or failure**, so stale responses cannot change sessions/support/loaded state, reconcile tabs or report an old error. Lifecycle cleanup invalidates pending requests; remount cannot revive them. The component uses that same helper for the API call and both callbacks. Existing create failure/finally updates also check mounted state.

Deferred promises exercise the actual helper, without a component framework or sleeps:

1. B-exited then A-running keeps B's sessions/support/loaded state, valid tabs and correct reopen eligibility.
2. A superseded failure after B-success is silent.
3. Latest B-failure is reported; late A-success still cannot publish.
4. Create and Stop/SSE invalidation discard old success/failure, while a later fresh refresh succeeds.
5. Unmount suppresses results and requests; remount suppresses the prior lifetime's failure.

| Command | Actual result |
| --- | --- |
| `pnpm web:test work-surfaces -t 'session list ordering'` | Final run passed 5 selected cases; 10 existing cases skipped; 129 ms runner duration. |
| `pnpm web:check` | Final run passed. First run caught a union spread in the new test fixture; replaced it with the same explicit terminal data, then reran both narrow checks successfully. No production type failure or assertion weakening. |
| `git diff --check`; fingerprint/inventory comparison | Passed; exactly the three assigned files changed. |

## Reused evidence, limits and handoff

Prior independent dark Chromium/layout/isolation evidence and screenshot in tabs-verification.md remain attributed to Verifier on `c8ee17c35f2298732e14dd117ad33dd0e4d0e18a2943577a7217b7e158b478bd`; the markup/styles/browser spec and all backend bytes are unchanged. Existing tab/URL helper bytes before the appended sequencing class hash exactly to the original file, so the unchanged model evidence remains applicable. Prior Vite evidence is retained for the unchanged bundling/layout/dependency boundary; **no new full-target build pass is claimed**. No browser, backend, full-suite, production or release rebuild was warranted or run for this promise-ordering-only correction.

Independent T1 closure and CI/platform/release gates remain pending. Prior review/verification files and screenshots are intact; no merge/tag/deploy, installed-service, Runtime, Notes, other checkout, Workspace/agent/child or dependency changes. All author checks are complete. At the actual Conversation handoff, source/test/artifact ownership is released; Builder awaits a new assignment before further source edits.

Authenticated handoff: HTTP 201, message `message_01a233c4721a7574883faa360dc41359`, sequence 26. Body attributes Builder author evidence under the owner-authenticated principal, releases ownership and requests independent T1 closure.
API readback HTTP 200 verified the message, sequence 26 and exact source fingerprint.
