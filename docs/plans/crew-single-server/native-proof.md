# Genuine hosted API and process-restart proof

On 3 December 2026, reviewed Channels source `ef349ea273c0ad061a144933f5f740ffe53276fc` with pinned Runtime `713ad793c811d21df7e98a1eee1db35656065d8d` completed one genuine Codex turn through real hosted accounts on macOS. Codex CLI `0.167.0`, Node `22.23.0`.

The probe used a new private service directory, an empty source folder and separate managed Runtime root. A child service process inherited only a small OS/path/login-location environment allowlist, not shell-injected Notes API credentials. Existing provider login was used through the installed harness; the probe did not inspect or print credential values. Existing native sessions and the installed local service were not moved or restarted.

An owner set up the workspace, invited a second actual account, and created a shared conversation with the configured agent. The member started the agent and sent a bounded no-tools verification prompt. The agent produced the expected native response. The whole hosted process then stopped and restarted as a new process. The same member login still verified, both accounts read persisted history, service identity stayed the same, and native session/owner binding matched. The prior process-local action receipt returned404 (unknown) rather than replaying. Explicit Stop succeeded after restart; both service processes exited.

Result: **passed**. Private machine-local evidence: `/private/tmp/crew-real-api-proof-hr31s9cf/result.json` and its allowlisted diagnostic logs. No provider message/session credentials are included in this document. Two earlier probe requests used an invalid bare UUID conversation ID and were rejected before native execution; correcting the probe to the existing typed ID contract required no app change.

This section is macOS source/backend/API proof; the separate Linux installed result is below. It is not a rich browser, TLS/proxy or deployed-host claim. Accepted Team assets from the #160 build were reused; web source did not change in the backend slice. MC-09 remains In Progress for those outstanding gates. MC-10 backup/restore/recovery remains before go-live.

## Linux installed-package acceptance

The same source/pin passed genuine installed acceptance in a disposable local Linux/aarch64 container using Node22.23.4 and CodexCLI0.167.0. Artifact SHA-256: `9884065ac2e0f9b93dab8845ecbe332fab7508f9e1c82949af4853f5081181d9`. The foreground `minu-crew-hosted` executable was installed from that tarball, with a wrapper selecting a disposable managed root. Both actual accounts, the native reply, whole process restart, stable login/service/history/native binding, receipt404 and explicit Stop passed. Machine-local result: `/private/tmp/crew-linux-proof/evidence/native-linux-result.json`.

The installed image contained no credentials. Provider login was made available only at execution through a read-only file mount; no token values were inspected/printed or copied into the image. A dedicated unprivileged service user ran the app. The container was removed after the proof, with no published host ports. The installed-image identifier was `sha256:c461b350aacac2ad0590eb78c20ed34475239d86dbed36e44f7226fefd6fc7c5`.

Preparation incidents were confined to disposable validation: a bind-mounted pnpm store copy failed, so builds used the native container filesystem; an initial root build matched the dependency's generic `/root` literal against the existing privacy guard. The dedicated service-user build passed that guard unchanged. No source/pin change or privacy-check waiver was needed. The package was built for this isolated acceptance only; it was not tagged, published or deployed.

This establishes Linux installed backend/harness/restart behavior. It does not establish the later rich UI source, a public HTTPS reverse proxy, an external pilot host, or consistent backup/restore.

The earlier macOS API probe’s single idle Runtime worker was subsequently retired using its exact stored session/owner mapping; recorded cleanup confirms1/1 offline. Stop agent preserves the idle managed worker, so probe retirement was a separate owner-scoped cleanup action.

## Genuine rich-browser proof

On 3 December2026, UI source `51d7b7100e8075d5c0ab04a130161aa66c18f042` with pinned Runtime `713ad793c811d21df7e98a1eee1db35656065d8d`, Node22.23.0 and CodexCLI0.167.0 passed a genuine browser→hosted service→Codex test on macOS/arm64.

Two actual accounts used the existing Team and Conversation UI. The member started the configured Codex agent and sent one no-tools message, accepted201. The expected result was absent immediately before and at sender-browser closure. The other account then received `CREW_HOSTED_BROWSER_OK` through the live view; reload retained the history. There were no browser page errors. Explicit Stop succeeded. Browser/service exit and owner-scoped cleanup of the one idle probe Runtime worker were confirmed; no unrelated sessions were touched.

Safe result/screenshot: `/private/var/folders/zj/n25yyvfj3bj_1zmclw1lqh340000gn/T/crew-real-browser-proof-5FbMgx/{result.json,genuine-hosted-browser.png}`. The screenshot was visually reviewed. The first probe's noncanonical `/var` temporary path was rejected by the existing Runtime private-directory guard before native allocation or any turn; canonicalizing the disposable path corrected the helper. No product patch or repeated provider turn was required.

Environment inheritance was allowlisted and credentials were not inspected/printed. Temporary account secrets and provider login were kept out of repository/CI artifacts. This is genuine source/rich-browser acceptance, separate from the earlier Linux installed backend and process-restart proof. It does not establish external-host TLS/proxy or backup/restore acceptance.
