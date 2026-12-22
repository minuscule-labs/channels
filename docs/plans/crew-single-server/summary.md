# MC-09 first slice: persistent hosted composition

Independent review completed on 3 December 2026 against accepted integration `d7973b5` (application merge `e5c43ee`). Backend scoped CI and integration acceptance are complete. MC-09 remains In Progress.

This slice supplies `createHostedProductApp` and foreground `minu-crew-hosted`, a dedicated profile, stable private auth key, public/private SQLite, filesystem attachments and the existing data-directory lock. Team owner setup provisions stable configured agents; restart preserves disabled identity/member/config/availability and native session ownership. Trusted operator registration refreshes the policy without restarting or relabeling original session assignments. The same exact public/private authorities serve account authorization, guarded Host, collaboration and explicit actor-owned Start/Stop receipts.

Members may use configured agents in conversations they participate in. Admins still control configuration and availability. Stop remains available after Disable. The actual original session is pinned through acceptance, not retained as continuing cookie authority on background bindings. A server-observed disconnect before admission creates neither receipt nor native launch. Accepted work may outlive its browser. Existing process-only receipt semantics are preserved; missing after restart means unknown and never automatic replay. No durable job journal was added.

## Focused checks and review

Writer: affected Control/dependency compilation; hosted app4 + CLI1, trusted registry1, lifecycle composition1, local receipts3, representative native/local Host1 and existing release workflow guard1: **12 unique focused cases passed**. Both changed package scripts passed syntax checks. Final disconnect rerun is included in that count.

Coordinator: affected Control compilation; all hosted app4, registry replacement1, lookalike composition1 and local receipt retention1: **7 focused cases passed**. Reviewed factory cleanup/key/data isolation, session/action admission, member use, disabled Stop, profile replacement and package entry/dependency changes. No actionable findings remain after fixed pre-admission closure checking, deterministic server-close test barrier, adapter composition reassertion and bundle placement. Whitespace/content/command review passed.

Application/packaging snapshot: `f47af4bec43557b6e88d8a4b6787741231ae3b0d0c3e4986e7796f85ca8d6932`, 16 paths, SHA-256 of sorted path + NUL + content + NUL. No lockfile, migration, Runtime source or Runtime pin delta. New distributed entry and auth dependencies are covered by required package CI; existing installed-package smoke now invokes the hosted command's help. No local full-suite/release/packaging run was performed.

## Scope and remaining acceptance

This first slice serves **Team + closed API**. It does not yet serve a functional rich Conversation app. The following UI slice reuses existing navigation/Conversation/Composer/search/images and wires scoped bootstrap, transport, storage and bounded live events, with honest capability gates. See `ui-contract-review.md`.

No browser, genuine harness, Linux/target host, TLS/proxy, installed hosted-service execution or deployment is claimed by the focused fake-Runtime tests. Genuine isolated harness and target/platform acceptance remain explicit MC-09 work. MC-10 consistent backup/restore/recovery precedes go-live, incorporating the owner's later notes. The installed local product, existing native sessions and original Runtime checkout remain untouched.


## Backend integration acceptance

PR #161, source `ef349ea273c0ad061a144933f5f740ffe53276fc`, merged into hosted integration as `42ba36cca4de2515925683b08bbc966ed5740f17`. All seven required jobs passed in [CI47148131975](https://github.com/minuscule-labs/channels/actions/runs/47148131975), attempt2, on base `d7973b5abafd27cc1672165cb21fd3aee2b7d819`. Linux/package/shards2/3 passing evidence was retained; macOS had no executed steps and shard1 stalled in system-prerequisite installation for over15min. The stalled run was cancelled and only uncompleted gates retried. No source assertion was waived.

Separate real Codex source/macOS and installed-package/Linux proofs passed, including two actual accounts, native reply, whole process restart and explicit Stop. See `native-proof.md` for exact versions/artifact/evidence and limits. These do not claim the following rich UI source or external-host TLS acceptance.

The existing rich UI slice remains In Progress in `codex/crew-hosted-ui`. This acceptance-tracking update changes documentation only, with content/link/command review; app evidence belongs to the exact accepted source. MC-09 is not marked Done and milestone #152 remains draft.
