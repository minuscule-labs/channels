# Remote HTTPS embedded previews — independent targeted verification

**Execution PASS within the explicitly limited embedded-preview scope.** All assigned focused checks passed on their first independent run. A source-stability exception was detected after the browser run: the announced provenance-comment cleanup changed one test file. Execution stopped; the exact delta was inspected and proven comment-only. No unchanged-pre/post fingerprint or fresh post-cleanup full-target run is claimed. Details below distinguish exact revision evidence.

Current accepted verification target per Conversation update 53: **`0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172`**. Reconfirmed fingerprint and re-read corrected comment/doc provenance after that update. Passing execution evidence remains applicable by the exact comment-only equivalence established below; no routine test rerun was needed or performed. The original execution window and pre/post exception remain explicit.

Verifier: `identity_056a0e9d11e24423aac27653ff9f7ed9`. Canonical Conversation assignment 45. This is independent Verifier evidence, not Builder author evidence, Reviewer's static verdict, human acceptance, CI/release approval or Done status.

## Exact checkout, target and stability exception

- All shell commands explicitly used cwd `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`.
- Branch `codex/crew-browser-terminal`; HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus uncommitted tracked and untracked source/tests.
- Pre-check at 2026-12-01T23:46:17Z: `python3 /tmp/crew-feature-fingerprint.py` matched assigned full 29-file fingerprint **`58141ca81afb3c5787d15bd3a2499e2aba326a3c79f9700c8e80297203ff72d3`**.
- Saved all 29 individual source SHA-256 values to ignored `packages/control/dist/verifier-evidence/remote/pre-source-hashes.json` before execution.
- Control compilation, production headers, policy/restore, Vite headers and web typecheck completed with the same `58141ca8…` fingerprint afterward.
- Both browser specs started next and passed. Post-run at 23:47:04Z fingerprint became **`0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172`**. Test execution stopped immediately; no further check or retry was run.
- Read-only full inventory comparison found exactly one changed file, `packages/web/test-browser/remote-previews.spec.ts`; remaining 28 files unchanged. Original file SHA-256 `a5bb9a8e2f4c5a7a31cefdbee09ad8e02bef919196113b7dfebf3c6f2ae42be1`; final `54a2cd7307ea9a931926d49a01f96d8f0f76150014c4b7f197e5de18820f54ea`.
- Exact delta at lines 124–127: replace “Owner scope decision 37” attribution with coordinating-agent interpretation under the owner-authorized request, explicitly noting no owner acceptance of cached Basic was recorded. Replacing only that new comment block with the original comment reproduced the original SHA-256 exactly. Thus every assertion and executable source byte is unchanged. The file version loaded by Playwright during that window is not asserted; both possible versions have identical execution behavior. Final hash remained `0f4527b7…` on subsequent inspection and final handoff.
- Builder's accompanying doc-only provenance corrections were read and agree with the comment. Docs are excluded from the source fingerprint. Sequence 37 is coordination interpretation, **not an explicit owner reply accepting cached Basic authentication**.
- Verifier changed no source/test/config/dependency file and did not perform the provenance edit. Only this evidence file and ignored test/build/log artifacts were written by Verifier.

## Changed risk and smallest useful checks

Remote HTTPS previews now retain normal-origin temporary storage with credentialless embedding, unlike opaque loopback previews. Crew response-level anti-embedding headers are therefore security-critical for redirect/descendant same-origin access. Changed header integration and URL/sandbox/restore policy justify affected control compilation, one production header file, selected web policy/restore cases, actual Vite dev/preview header integration, current web typecheck, and the remote plus retained original local browser specs. No full suite, native/release matrix or routine packaging run.

Browser fixture ports were explicitly isolated from author/coordinator fixtures:

```bash
export MINU_TEST_CHANNELS_PORT=58510 MINU_TEST_CONTROL_PORT=58511 \
  MINU_TEST_WEB_PORT=58512 MINU_TEST_FIXTURE_PORT=58513 \
  MINU_TEST_GATEWAY_PORT=58514 MINU_TEST_PREVIEW_PORT=58515 \
  MINU_TEST_REMOTE_PREVIEW_PORT=58516
```

This environment was set for focused checks and browser command. HTTP header integration tests use their own ephemeral ports. Browser worker count stayed one; retries were zero. Environment: macOS arm64, repository-installed Node v22.23.0 / pnpm 8.15.5 / Chromium.

## Independent commands and observed results

| Exact command from checkout root | Result |
| --- | --- |
| `pnpm exec tsc -b packages/control --pretty false` | Passed affected control/reference compilation. |
| `node --test packages/control/dist/test/local-web-server-headers.test.js` | Passed 1/1, 0 skipped; 87 ms total. |
| `pnpm web:test work-surfaces -t 'preview admission\|remote preview policy\|re-admits restored'` | Passed 5 selected cases, 12 skipped; 113 ms runner total. |
| `pnpm web:test preview-headers` | Passed 1/1; 313 ms runner total. One test exercises actual Vite development and preview servers. |
| `pnpm web:check` | Passed current web TypeScript check. |
| `pnpm --filter @minu/channels-web test:browser work-surfaces.spec.ts remote-previews.spec.ts --workers=1 --retries=0` | Passed 2/2 Chromium, one worker/no retries; remote case 2.3 seconds, original local case 4.8 seconds, 9.7 seconds total. Began on original target and ended after comment-only cleanup as disclosed above. |

All check commands exited 0; no independent failure or assertion relaxation occurred. Builder's earlier failed all-auth assumption remains attributed to Builder and is not concealed by these narrower passing assertions.

Raw ignored logs: `packages/control/dist/verifier-evidence/remote/{control-compile,production-headers,policy-restore,vite-headers,web-typecheck,chromium}.log`. No extra screenshot run was requested or performed; browser-generated artifacts are repository fixtures only, not private note content.

## Assertion strength and actual behavior observed

### Header integration

Read actual production/Vite configuration and regression tests, rather than relying solely on author claims.

- Production local-web-server test verifies CSP `frame-ancestors 'none'` and XFO `DENY` on static/SPA fallback, authenticated proxy redirect/HTML, 401, hostile Host/Origin 403, quiescing 503 and upstream-error 502.
- Conflicting upstream CSP is retained alongside mandatory denial; upstream XFO cannot weaken DENY. Redirect status/location and the existing browser-cookie renewal behavior are asserted; upstream cookies remain suppressed according to the existing proxy contract. Test asserts upstream sees the fixed fixture service bearer, not a browser-provided token.
- Actual Vite development **and preview** integration checks static/fallback, conversation/control proxy redirect responses, retained upstream CSP, cookies/location/status and proxy error responses. This is actual server HTTP evidence, not browser production-packaged acceptance.

### Admission, restore and sandbox

Five selected model cases pass loopback HTTP(S), rejected remote HTTP/credentials/non-HTTP/current-Crew-host URLs, admitted remote HTTPS, preserved remote fragment/restore, host-only remote titles and differing local/remote sandbox policy. Local URLs retain opaque-origin behavior. Remote mode requires credentialless support; it does not add popup or top-navigation permission. Titles intentionally exclude capability-bearing path/query/fragment; no private capability URL was inspected.

### Remote browser controls and scope limit

The remote spec uses a controlled HTTPS `.test` server mapped to loopback, with temporary TLS material and test-only certificate bypass. It does not contact a real shared note or external production site.

- The normal browser auth cache is primed with fixture credentials without Playwright `httpCredentials`; an equivalent non-credentialless remote frame positively receives cached Basic authorization, controlled partitioned cookie and its seeded frame-local storage. This equivalent-frame storage control avoids falsely crediting normal browser partitioning for product isolation.
- Product preview loads successfully, writes/reads its own temporary value, and sees neither the seeded ordinary-frame nor top-level ambient storage value. Request headers match absent cookie/referrer **and present expected cached target-site Basic**. Exact expected Basic excludes the Crew fixture bearer from that observed request. No empty-Authorization or all-network-credential isolation pass is claimed. Product UI warning that browser HTTP authentication may still apply is asserted visible.
- Frame retains credentialless/no-referrer and remote allow-same-origin sandbox, displays fragment routing, and uses host-only title. Direct parent/top DOM writes are denied. Trusted popup attempt returns blocked, adds no page and records zero popup requests; trusted top navigation attempt is blocked and the Crew top URL/DOM remain unchanged.
- A test-only unguarded descendant Crew canary executes top-document access, demonstrating the attack setup can succeed without headers rather than simply being blocked by local-network rules. With headers from actual Crew Vite responses retained, a real HTTPS-server 302 to Crew **and** a descendant Crew frame both produce observed anti-framing headers/browser violations and fail to execute the top-document canary. The fixture substitutes only a canary body for target HTML; this is an active response-header boundary test, not execution of the entire Crew SPA inside a frame.
- Unsupported mode is simulated by deleting the credentialless capability before app code runs. Open is disabled, no iframe is created and explicit external open stays enabled. This verifies the product gate, not native acceptance on another browser engine.

**Important scope:** separate cookies/storage and protected Crew auth/DOM are the coordinator-interpreted embedded-preview guarantee. Cached target-site HTTP authentication still applies in the actual independent run. This is not a distinct browser profile, anonymous browser or isolated HTTP-auth cache. No additional human acceptance is inferred from this test or sequence 37.

### Original local terminal/preview behavior retained

The existing work-surfaces flow still exercises real PTY input/output/replay, terminal and multiple preview tabs, draft/document continuity, keyboard/close focus, detach/hide/reopen without extra PTYs, two explicit terminal Stops and app-port release. Its normal-frame cookie positive control, local opaque-storage SecurityError, popup denial, remote-HTTP rejection, narrow access check and public-message marker-absence assertions passed. Local storage denial is combined policy evidence, not independent credentialless causality. This is not a full public-event or security audit.

## Reuse, exclusions and attribution

- Reused only Builder-attributed `local-web-server-lifecycle` selected “proxy preserves bodies” passing evidence in `remote-previews.md`; production local-web-server bytes match the original handoff throughout this pass. It covers delayed/chunked/binary bodies, HEAD and keep-alive. It remains author evidence, not a fresh independent body/streaming run.
- Prior independently attributed backend/native/updater/authority and T1 ordering evidence remains applicable to unchanged logic. It was not rerun merely for this remote expansion.
- No current production Vite build, full workspace/web/browser/header matrix, native/clean-install/Linux/exact-artifact/update/release suite or packaged UI/browser startup is claimed. Production/Vite-preview denial has HTTP regression evidence; actual browser attack checks use Vite development serving.
- No private note URL/file/title/content/screenshot was read, fetched or copied. Coordinator's reported actual live-note/PTY smoke remains coordinator evidence, not independent Verifier evidence, and was not relied on to replace controlled tests.
- No interactive browser/Channels automation, other checkout/Notes/Runtime/dependency/installed-service changes, new agents/Workspaces/children, merge/tag/deploy or release mutation. Channels handoff uses the authenticated API only.
- Passing bounded cases do not prove every site embeds or every credential/storage/navigation behavior is isolated. Alternate browsers, real certificate/platform matrix and required CI/platform/release gates remain outstanding. Independent Reviewer owns static security audit separately.

## Process release and handoff

All assigned tests/fixture processes completed before evidence handoff. Post-run `lsof -nP -iTCP:58510-58516 -sTCP:LISTEN` found no listeners (exit 1 means no matching listener). Build/test/browser artifact ownership is explicitly **released**. No source writer is authorized by this report.

Outcome: independent targeted execution PASS for the narrowed documented behavior, with an explicitly inspected comment-only source-stability exception from original `58141ca8…` to final `0f4527b7…`; not an unchanged-revision full-target pass. Foreman/coordinator should reconcile the separately assigned final static verdict and disclosed HTTP-auth scope before acceptance. No Done/CI/release/human approval claimed. Authenticated API publication: HTTP 201, message `message_01a2340465e37788b1a3e18b202add85`, sequence **62**. Stored sender is authorizing owner `d1c39842-5f5d-444a-8fd6-4a2052a7915c`; body explicitly attributes checks to Verifier and requests Foreman reconciliation via explicit recipient identity. Readback through authenticated API returned HTTP 200 and verified exact body, message ID, sequence, both fingerprints and attribution. Final source fingerprint after publication/readback remained `0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172`.
