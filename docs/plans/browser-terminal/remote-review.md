# Remote HTTPS embedded previews — independent static review

Recorded 2026-12-01T23:48:54+00:00 by Reviewer (`identity_11902c7a924e4bff84727ee3ce391d75`), assignment: canonical Conversation sequence 43. Implementation and reported author checks: Builder (`identity_04d1ad2ff1e7440780df67cc6a3edf13`). **Formal exact-target static PASS: no actionable remaining defects identified in this scoped remote HTTPS expansion.** This is static review, not independent execution acceptance, human approval or a guarantee of complete browser/profile isolation.

## Exact source and provenance

- Checkout: `/Users/davidkennedy/.codex/worktrees/crew-browser-terminal/channels`; branch `codex/crew-browser-terminal`; HEAD `bf27f52ec404b6e2b6e42a3a53aa2c444f34e27b`, plus uncommitted tracked/untracked implementation.
- Pre-review assignment/sequence-42 source: `58141ca81afb3c5787d15bd3a2499e2aba326a3c79f9700c8e80297203ff72d3` (29 non-doc files).
- **Final reviewed source: `0f4527b78915b9faa9cebb71d2e5fd8ef3821fd5217d113b029ac516ba72d172`** (29 files). Final pre-publication/post-review fingerprint checks match. This is the accepted static target, not the superseded entry hash.
- Source changed during the expressly assigned provenance cleanup. Re-read the change and compared all 29 file hashes: 28 unchanged, only remote-previews.spec.ts changed. Replacing its corrected attribution comment in memory with the original block reproduces the exact original spec hash (`a5bb9a8e2f4c5a7a31cefdbee09ad8e02bef919196113b7dfebf3c6f2ae42be1`). Product code, fixtures and executable assertions are unchanged by that cleanup; final spec hash is `54a2cd7307ea9a931926d49a01f96d8f0f76150014c4b7f197e5de18820f54ea`.
- Inspected all nine slice files enumerated in remote-previews.md, including untracked files: production local-web-server and its new header test; Vite config and new preview-headers test; work-surfaces helper/tests; work pane; original local browser flow; remote browser flow. Inventory comparison confirms 20 retained prior file hashes and exactly nine paths in the expansion. Prior native/process/T1 boundaries were not re-audited.

**Provenance correction resolved:** sequence 37 is the coordinating agent's scope interpretation under the owner-authorized remote-preview request, not an explicit owner reply accepting cached Basic authentication. The test comment and Builder evidence incorrectly described it as an owner decision. Reviewer sent the precise correction via authenticated API at sequence 44; Builder corrected the comment/documentation and recorded the final release at sequence 54. The original failed all-auth expectation and native counterexample are preserved. This review adopts the stated technical review scope without claiming additional user approval. The earlier Reviewer advice at sequence 38 was preliminary and does not replace this frozen-target review.

## Security and behavior assessment

### Crew document and auth boundary

Production local-web-server.ts:8-12,211-223 applies CSP frame-ancestors 'none' and X-Frame-Options DENY before Host/Origin, auth, lifecycle, proxy or static routing. Proxy response handling at :109-117 preserves upstream CSP as additional policy while appending Crew's non-overridable denial; upstream SAMEORIGIN or permissive ancestors cannot weaken it. Status, redirects, renewed cookies and the existing streaming/cancellation handling are retained. Static/SPA and error responses inherit the initial guard. Vite config :5-27,45-54 applies equivalent guards to development/preview middleware, static responses and proxy responses, including errors.

This is the necessary response-level boundary for a remote allow-same-origin frame that navigates itself or a descendant to the parent Crew origin. Initial hostname rejection alone is not sufficient. Reviewed tests use an unguarded Crew-origin descendant canary that can reach the top document, then retain actual server guards and verify denial for both an actual HTTPS-server redirect and descendant attack. The route uses real Crew response headers with a substituted canary body; only the separate positive control removes guards. Header checks cover production and actual Vite preview paths; the browser flow itself exercises Vite development. CSP ancestor enforcement is the relevant browser behavior ([CSP specification](https://www.w3.org/TR/CSP3/#directive-frame-ancestors)).

No new arbitrary destination server proxy or credential forwarding is introduced. Existing production Host/Origin checks, browser-cookie authentication, scoped control authorization and server-private service-bearer injection remain in place; Basic is not a Crew browser identity mechanism. Headers prevent embedded document execution, not all requests, and do not replace those authorization checks. No blocking Crew auth/token/DOM exposure was identified in the inspected changes. This does not assert a comprehensive browser security audit or cover an independently modified serving origin.

### URL, sandbox, restore and titles

work-surfaces.ts:3-25 admits initial remote HTTPS, retains loopback HTTP/HTTPS, rejects URL credentials/other schemes/plaintext remote HTTP/current Crew hostname, and selects the original opaque loopback sandbox versus remote allow-same-origin. Remote routing fragments survive validation/restore; local fragments retain previous handling. Remote titles use host only (:66-70), excluding capability-bearing path/query/fragment text from tab and iframe labels. Restore re-admits URLs.

The pane at :198-220 requires credentialless capability before mounting either frame, retains no-referrer, omits popup/top-navigation permissions, and preserves explicit validated external open. Remote storage compatibility is therefore limited to the credentialless temporary partition; normal site origins do not grant access to the different Crew parent origin. Unsupported capability mounts no preview. Navigation/history remains opaque, and admission is an initial-URL policy rather than a browser network firewall. The reviewed change does not claim control over every subsequent request or remote redirect destination.

### Native HTTP-auth limit and meaningful controls

The UI at conversation-work-pane.tsx:216 explicitly says cookies/temporary storage are separate and browser HTTP authentication may still apply. remote-previews.md preserves the original empty-Authorization failure, reproduction without Playwright httpCredentials and the change in scoped regression. This is not an isolated browser/profile or all-network-credential guarantee; separately verified context/auth-cache isolation would be required for that stronger promise.

The remote test primes native Basic through a normal page and ordinary-frame XHR, then confirms the ordinary frame receives cached Basic. An equivalent ordinary frame seeds and demonstrably reads ambient storage and a controlled partitioned cookie before the product frame is checked. The product preview must have functional own storage with absent ambient values/cookie/referrer, and its Authorization must equal exactly the fixture Basic, rather than a Crew bearer. It does not hide the limitation with an empty auth cache or an unprimed fresh context. Parent/top DOM, trusted popup/top-navigation attempts, fragment preservation, host-only title and unsupported capability assertions are meaningful. Their execution remains author/Verifier evidence, not a run performed by Reviewer.

The local flow retains real PTY, multiple tab associations, detach/reopen, explicit Stop/port closure and local opaque-storage SecurityError assertions. Local cookie positive controls and popup checks remain intact. Remote storage compatibility does not weaken the loopback sandbox.

## Secrets, evidence and limits

The test uses synthetic .test destinations, disposable TLS material and fixed fixture credentials. Reviewer did not open the private capability-URL file, live note, private screenshots or private smoke output. No actual private URL, title, note content, credentials or token is copied into this evidence/API reply. Full preview addresses remain browser-local tab state; remote labels do not publish capability paths through tab titles or Conversation transport.

At sequence 43, the coordinator reports an actual UI live-note smoke and PTY heartbeat/explicit Stop pass on the original runtime target. That is coordinator-reported evidence, not an explicit owner acceptance, a Builder check or a Reviewer-inspected run. Private results/images remain outside this review.

Independent Reviewer work: source/doc reads with cat/sed/nl/rg and targeted git diff; git branch/revision; the project fingerprint helper; read-only Python 29-file hash comparison and exact comment normalization; git diff --check and this document's content/whitespace review. All shell commands used the assigned explicit cwd. No fixtures, builds, tests, browser automation or PTY/process experiments were run. No application pass on the final comment-corrected hash is newly claimed. Builder's focused commands/results in remote-previews.md apply to executable bytes unchanged by the attribution correction; formal runtime verification is separate.

Production browser/packaged-service startup, alternate browsers/certificate/platform matrices, full browsing-profile isolation, Linux/native delivery, exact installed-artifact/update acceptance and required CI/merge/release gates remain outside this static PASS. No broad test/release workflow, installed-service/Runtime/Notes/other-checkout change, new Workspace/agent/child or source fix was performed. Only remote-review.md is Reviewer-owned output; the provenance fix was made by Builder under the existing assignment.

## Handoff

Reviewer releases all process/check/artifact ownership; no review-owned runtime process exists. Builder's provenance release is recorded at sequence 54. This static verdict authorizes no further writer, merge, deployment or installed-service change. Reconcile with independent runtime verification before broader acceptance. Publish this exact final fingerprint and retain the observed Basic-auth limitation in all summaries.

Authenticated review publication: HTTP 201, message `message_01a234036ce675c4bcf771d159aa805f`, sequence 58; HTTP 200 readback verified exact body/attribution/final fingerprint. The API principal is the authorizing owner; the body explicitly attributes static evidence to Reviewer and separates it from user approval and runtime acceptance.
