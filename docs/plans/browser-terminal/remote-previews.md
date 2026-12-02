# Remote HTTPS embedded previews — Builder handoff

Recorded 2026-12-01T23:42:48+00:00 by Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`), sole source/check writer for Conversation assignment 31 and follow-ups 32/37. **Author checks passed on the original handoff target within the coordinator-interpreted embedded-preview scope; formal independent review remains pending. See the provenance correction below.**

## Exact target and scope

- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; every command used this explicit cwd. Branch `codex/crew-browser-terminal`, HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`; preserved uncommitted tracked/untracked work.
- Entry fingerprint confirmed: `d0eaf7d3c7cfe28c0cafd264107cc545cd3828a95f742e647b5ab0ce8e60a78a` (24 non-doc files).
- **Original sequence-42 29-file non-doc fingerprint: `58141ca81afb3c5787d15bd3a2499e2aba326a3c79f9700c8e80297203ff72d3`**, computed by `python3 /tmp/crew-feature-fingerprint.py` (sorted changed tracked/untracked path/NUL/full bytes/NUL SHA-256). Nine files form this slice; the other 20 match the prior inventory.
- Coordinator sequence 32 requires preserved remote fragments and host-only remote titles. Sequence 37 is the coordinating agent’s scope interpretation under the owner-authorized remote-preview request: separate cookies/storage plus protected Crew auth/DOM, with documented target-site HTTP authentication. It is not an explicit owner reply accepting cached Basic authentication. This is an **embedded preview, not a separate browser profile or an all-network-credential isolation guarantee**. Preliminary Reviewer advice at 38 is not formal frozen-target acceptance.

## Behavior and security boundary

Remote HTTPS is admitted alongside existing loopback HTTP/HTTPS. Remote plaintext HTTP, URL credentials, other schemes and Crew's initial hostname remain rejected. Saved URLs are revalidated. Remote fragments are retained for app routing; remote tab/iframe titles show only the host, avoiding capability-bearing path/query/fragment titles. Local fragments and the original opaque local sandbox retain their prior behavior.

Remote frames use `credentialless`, no-referrer, scripts/forms/modals and allow-same-origin for functional **temporary** site storage. There is no popup or top-navigation permission. Local frames remain opaque without allow-same-origin. Unsupported credentialless capability fails closed for embedding and retains explicit validated external open. The UI explicitly says browser HTTP authentication may still apply and sites can require external open. No arbitrary remote fetch proxy exists.

Initial-host rejection alone is insufficient. Production Crew responses set CSP `frame-ancestors 'none'` and X-Frame-Options `DENY` before Host/Origin/auth/lifecycle routing. Proxy responses retain upstream CSP as a separate policy while adding the non-overridable Crew denial, preserving status, redirects, cookies and streaming semantics. Vite development and preview apply corresponding early middleware/static headers and guarded proxy responses. Existing authentication, private service-bearer injection and fixed proxy destinations remain unchanged.

## Files in this slice

| Path | Change |
| --- | --- |
| `packages/control/src/local-web-server.ts` | Apply anti-embedding headers before routing; append enforced CSP to upstream policy; force XFO DENY without changing proxy status/cookies/body. |
| `packages/control/test/local-web-server-headers.test.ts` | Production static/SPA/proxy/auth/quiescing/forbidden/error header regression with conflicting upstream policy and cookie renewal. |
| `packages/web/vite.config.ts` | Development/preview early middleware and proxy response guards; shared fixed proxy targets and existing Origin behavior retained. |
| `packages/web/src/lib/work-surfaces.ts` | Admit remote HTTPS; retain local HTTP(S)/opaque policy; remote fragments survive restore; remote titles are host-only. |
| `packages/web/src/components/conversation-work-pane.tsx` | Conditional remote same-origin sandbox only when credentialless is supported; updated labels/help and explicit HTTP-auth warning. |
| `packages/web/test/work-surfaces.test.ts` | Focused admission, fragment/restore/title and sandbox-policy cases. |
| `packages/web/test/preview-headers.test.ts` | Actual Vite dev/preview HTML, proxy redirect/CSP/cookie and error header checks using disposable servers. |
| `packages/web/test-browser/work-surfaces.spec.ts` | Updated URL label and remote-HTTP rejection; all original PTY/opaque local security/lifecycle assertions retained. |
| `packages/web/test-browser/remote-previews.spec.ts` | Controlled HTTPS/TLS fixture, storage/cookie/auth positive controls, framing canaries, popup/top/parent restrictions and unsupported-browser gate. |

Only this new evidence file is author-written documentation for the expansion. plan.md/summary.md remain coordinator-owned; previous independent evidence/screenshots remain intact. No terminal/native/updater/dependency or installed-service changes.

## Retained failed assumption and scope decision

The original remote assertion expected server-observed `{cookie:"", authorization:"", referer:""}`. It failed: the server saw the fixed fixture Basic authorization while cookie/referrer were empty. First observed with Playwright httpCredentials; reproduced after removing that provider and priming **native HTTP auth through ordinary-frame XMLHttpRequest**. The ordinary frame positively receives the cached Basic value, a controlled partitioned cookie and its own ambient storage. This counterexample remains encoded in the final regression: the product frame receives the known target-site Basic value, but no cookie/referrer, no ambient storage and no Crew bearer. It must not be cited as an empty-Authorization pass.

Builder reported the blocker through authenticated API checkpoint 36 (message `message_01a233f561aa77f1bcdacae62a5048b1`). Coordinator interpretation 37 directed the narrower scope and explicit UI disclosure; the final expectation changed under that coordination instruction. This records no additional user approval or explicit owner acceptance of cached Basic authentication. The limitation is not hidden by clearing the auth cache or changing to a fresh context. Fixture-only setup issues were also corrected: TLS socket/Vite-close typings, blocked credential-bearing iframe seed navigation (replaced by XHR), and Node's lack of .localhost DNS resolution for route.fetch (fixed by fetching the same test server through loopback with no Cookie header). No private capability URL, note title/content or real credentials were read, fetched or copied by Builder.

## Focused author execution

Smallest checks were stated before execution. New response-header integration justified control compilation and one existing proxy body/HEAD/keep-alive case; new remote policy justified one focused security flow while retaining the original local flow. Environment: this macOS arm64 workspace, Node v22.23.0/pnpm 8.15.5; repository Chromium fixture. Tests use a temporary self-signed HTTPS .test server mapped to loopback, with test-only TLS error bypass, not a live external site.

| Exact command | Result |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | Passed affected control/reference compilation. |
| `node --test packages/control/dist/test/local-web-server-headers.test.js` | Passed 1/1: static/SPA, conflicting proxied HTML CSP, redirect/cookie renewal, 401, Host/Origin 403, quiescing 503 and upstream-error 502 all retain denial. |
| `node --test --test-name-pattern='proxy preserves bodies' packages/control/dist/test/local-web-server-lifecycle.test.js` | Passed 1 selected case: delayed/chunked/binary bodies, HEAD and keep-alive preserved. |
| `pnpm web:test work-surfaces -t 'preview admission\|remote preview policy\|re-admits restored'` | Final pass: 5 selected cases, 12 skipped; 129 ms. Includes remote fragment/restore and host-only title requirements. |
| `pnpm web:test preview-headers` | Final pass: 1/1, both actual Vite dev and preview paths; 297 ms. Conflicting upstream CSP, redirect, cookies and proxy-error 500 checked. |
| `pnpm web:check` | Passed on the original sequence-42 source/tests. Initial fixture-only type failures corrected as above. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts remote-previews.spec.ts --workers=1 --retries=0` | Final pass: 2/2, **one worker/no retries**, 9.7 seconds total (remote 2.5 s, original local 4.9 s). Earlier diagnostic remote runs failed under the old all-auth assumption as retained above. |
| `git diff --check`; fingerprint/inventory/content review | Passed on the original sequence-42 fingerprint above. |

The remote flow proves functional write/read storage with absent equivalent-frame and top-level ambient values, a same-sandbox ordinary-frame cookie/storage/HTTP-auth positive control, the explicit cached-Basic limitation, preserved fragment and host-only title, direct denied parent/top DOM access, blocked trusted popup/top-navigation attempts and zero popup requests. A test-only **unguarded** Crew descendant canary executes against the top Crew document; with actual server denial headers retained, both redirect and descendant canaries are blocked by browser CSP and do not execute. Actual guarded response headers and browser violations are observed, rather than relying only on initial URL checks. Unsupported credentialless mode creates no iframe and keeps external open available.

The original local flow still proves real PTY input/replay, multiple tabs, detach/reopen without extra PTYs, opaque localStorage SecurityError, cookie positive control, popup blocking and explicit Stop releasing the app port. No backend/native/full-suite/viewport/release matrix was added. Existing backend/native/T1 evidence is retained for unchanged logic; no current production bundle, packaged-service, Linux/native or CI pass is claimed.

## Limits and ownership

- Target-site cached HTTP authentication may apply; cookies/storage separation is not a full isolated-browser/profile guarantee. Temporary storage is browser-partitioned, not a per-tab independent profile. Sites can refuse framing or require external open; redirects/history remain opaque to the toolbar.
- Browser attack checks run on actual Vite development responses. Production local-web-server and actual Vite preview header paths are checked via HTTP regressions; full packaged production UI/browser and certificate/platform matrices are not claimed. External HTTPS certificate validation uses the real browser in product; only the synthetic test fixture bypasses its self-signed certificate.
- Private live-note compatibility/screenshot/terminal smoke is coordinator-owned. At sequence 43 the coordinator reported a passing actual-UI live-note/PTY heartbeat/explicit Stop smoke; this is coordinator-reported evidence, not a Builder check or independently inspected result. Builder did not read its URL file or access its contents. No private screenshot or note material is in this diff.
- Formal exact-target independent security review/verification and required CI/platform/release gates remain pending. No merge/tag/deploy, installed-service/Runtime/Notes/other-project change, new Workspace/agent/child task, or interactive browser management occurred. Management uses the authenticated API only.
- All author checks are complete. At the actual Conversation handoff Builder releases source/check/artifact ownership and awaits further assignment. This evidence is not self-approval or Done status.

Reference for the browser's ephemeral cookie/storage partition and inherited credentialless descendants: [Chrome's iframe credentialless documentation](https://developer.chrome.com/blog/iframe-credentialless/). That description is not substituted for the observed HTTP-auth counterexample.

Authenticated actual handoff: HTTP 201, message `message_01a233ff03fc77a1bdf4bb6f4911f150`, sequence 42. Body explicitly attributes Builder author checks under owner-authenticated submission, preserves the HTTP-auth scope decision, releases source/check/artifact ownership and requests formal review plus owner-owned private smoke.

Handoff readback verified: HTTP 200; message ID, sequence 42 and full source fingerprint matched the submitted author handoff.


## Sequence-43 provenance correction and final target

Sequence 37 was the coordinating agent’s scope interpretation under the owner-authorized request, **not an explicit owner reply accepting cached Basic authentication**. The earlier sequence-42 API handoff and Builder replies used incorrect owner-decision wording; this paragraph corrects that provenance without inventing additional user approval. The narrowed technical guarantee, warning and failure history remain explicit; formal security review remains required.

Only `packages/web/test-browser/remote-previews.spec.ts` changed outside documentation: its attribution comment now states the distinction. Builder corrected the same attribution in this file and recorded the sequence-43 private smoke as coordinator-reported evidence only. No executable statement, assertion, fixture, product UI or behavior changed. A Python before/after comparison after removing whole-line comments proved all executable spec text identical; `git diff --check` passed. Per AGENTS.md, content/provenance review suffices for this comment/documentation-only correction: no application check was rerun. The exact author commands/results above remain attributed to sequence 42; their behavior evidence applies to this non-executable delta, not a newly executed final-target pass.

**Final 29-file non-doc fingerprint: `0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172`**, computed with `python3 /tmp/crew-feature-fingerprint.py`. Branch/HEAD are unchanged. Prior target `58141ca81afb3c5787d15bd3a2499e2aba326a3c79f9700c8e80297203ff72d3` remains the original runtime-check target. Reviewer must use this final comment-corrected fingerprint for formal exact-target acceptance. Builder releases source/check/artifact ownership at the correction handoff and awaits a new assignment.

Final provenance handoff: HTTP 201, message `message_01a23401edb871d3a15338a62d6627e2`, sequence 54; source/check/artifact ownership released.

Final handoff readback: HTTP 200; message ID, sequence 54 and full final fingerprint verified.
