# Local MCP inspection delivery

Authorized scope: the user's 2026-11-28 sequence supersedes hosted-first sequencing for this delivery. Ship a usable local stdio adapter to the v0.0.48 inspection API independently of hosted account/Workspace work. Retrieval/search follows; agent-created threads follow their separate rule review.

- [x] Start from clean released source in an isolated worktree; preserve hosted-design and unrelated work.
- [x] Add `packages/control/src/agent-mcp.ts`: one typed `conversation_inspect` tool over the existing HTTP operation; private environment credentials; fixed numeric-loopback origin; bounded/cancelable requests; safe errors and response validation.
- [x] Wire `minu-channels mcp` in `packages/control/src/local-cli.ts`, including setup help, EOF/signal cleanup and clean protocol stdout.
- [x] Pin the official SDK/schema dependencies in `packages/control/package.json` / `pnpm-lock.yaml`, and carry them as external runtime dependencies in `scripts/build-release-package.mjs`.
- [x] Add focused `packages/control/test/agent-mcp.test.ts`: real SDK/stdio-to-daemon flow, target denial, key revocation, strict input, malformed/oversized upstream output, redirect refusal, cancellation/deadline and clean process shutdown. Reuse existing authorization coverage rather than repeating its full matrix.
- [x] Document private client setup and local-only limits in `docs/local-mcp.md`, `docs/agent-api-credentials.md`, `README.md` and `docs/product-boundary.md`; record implementation/acceptance evidence in `docs/verification/local-mcp.md`.
- [x] Compile control and dependencies; run only the new MCP file and the existing inspection HTTP regression file. A dependency/package boundary change also needs a focused bundled-command check and required combined CI, not routine full local suites.
- [x] Prove one genuine agent-issued MCP call against a disposable real Channels daemon/API using an isolated Pi config/session and the user's existing provider authorization privately. Record tool invocation/result and usage without credentials. Do not change the user's Pi config, live agent sessions or installed service.
- [x] Prepare the combined PR and use required CI for integration/package gates. A source/fixture pass is not installed-release acceptance.

One direct tool is intentional: Pi can supply its existing client-side discovery/code-mode wrapper. A server-side code sandbox, large operation catalog, hosted MCP, retrieval/search and writes are outside this bounded delivery.
