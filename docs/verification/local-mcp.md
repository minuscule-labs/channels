# Local MCP inspection verification

Implemented in `feat/local-mcp-inspection` from v0.0.48 source `8151d52ec68c74e2616bf7a224486c6e3e659b8f`. The user explicitly selected local inspection as the first bounded delivery, independently of the hosted-access track. No hosted-design worktree, installed service, existing Pi configuration or production credential was changed.

## Behavior

`minu-channels mcp` exposes one typed `conversation_inspect` tool over stdio. It calls the existing credential-authorized HTTP operation with privately configured credentials, no browser session and no target/authority cache. The server remains responsible for current permissions, grant scope, expiry, rotation and revocation. Model arguments cannot supply a URL, key, identity or Runtime binding.

The adapter validates numeric-loopback origin configuration and v1 status responses, refuses redirects and mismatched targets, bounds requests/responses/concurrency, propagates cancellation, and cancels work on stdin EOF or termination. Fixed errors replace upstream bodies/network exceptions. No message access, writes, new API endpoint, database migration, hosted listener or server-side code executor was added.

## Focused development checks

- `pnpm exec tsc -b packages/control --pretty false` — passed, including affected dependencies and test types.
- `node --test packages/control/dist/test/agent-mcp.test.js` — seven tests passed after the final functional change: configuration/diagnostic redaction; real stdio + daemon + SQLite + permission/revocation round trip; unsafe upstream handling; cancellation/deadline; in-flight EOF shutdown. Tests also verify strict arguments, one-tool discovery, no public/private data mutation and no key disclosure.
- `node --test packages/control/dist/test/agent-inspection-http.test.js` — seven existing HTTP tests passed in the initial combined run, including held-read rotation/revocation, disconnect and body deadline. The underlying API/authorization/status implementation was not changed afterward, so this evidence was reused.
- Focused esbuild CLI check — help, real SDK stdio discovery and real API inspection passed using the release bundling options and linked production dependencies. This is not an npm-installed release test.
- JavaScript syntax checks for the changed release scripts, local documentation link review and `git diff --check` — passed.

The official SDK and Zod are pinned and retained as external installed dependencies by the package builder. The existing installed-package smoke now loads `mcp --help`, checking the packaged entry point and external SDK/schema resolution. The first CI run passed installed-package checks but exposed a pending-body deadline hang. Forced garbage collection reproduced it locally: the abort signal fired while the Fetch body reader remained pending. The adapter now owns a Node HTTP request/response and explicitly destroys both on abort, without a shared connection pool. The regression runs with forced GC, checks that its child actually executed, and verifies response closure. Cancellation and deadline checks use independent origins and bounded stage-specific waits. Required combined CI supplies the full integration and installed-package gates; broad suites/packaging were not repeated locally as routine development checks.

## Genuine agent acceptance

Final acceptance used one installed Pi 1.4.0 invocation with `openai-codex/gpt-6.1-sol` with minimal reasoning. A temporary private agent directory enabled only the built-in MCP extension and the direct `mcp__channels__conversation_inspect` tool. MCP connection/discovery was checked before submitting the model prompt.

The agent issued exactly one MCP tool call with the disposable permitted Conversation ID, received a successful status result and returned `MCP_INSPECTION_OK` with two participants and agent state `unbound`. The provider reported 1,687 input/output tokens across the final responses. The earlier successful 1,689-token acceptance was preserved under `attempt-1/`; acceptance was repeated once after the HTTP ownership correction, with one prompt and one tool call in each attempt. This proves a genuine model-issued inspection through Pi → stdio adapter → real Channels daemon/API/private SQLite. The target deliberately had no running worker; it does not claim a new native Runtime execution test.

Conversation messages, cursor and bindings were unchanged. The disposable key was revoked, the fixture was closed and the temporary Pi configuration was removed. Only the existing short-lived provider access credential was supplied privately to the temporary config; no refresh token was copied. Host credential contents, mode and ownership were verified unchanged. Neither the actual key nor provider credential appears in the evidence.

Evidence is in `/Users/davidkennedy/Workspaces/minuscule-labs/artifacts/local-mcp-inspection-20261128/`: `real-agent-result.json`, `agent-events.jsonl`, `pi-mcp-discovery.json`, `agent-stderr.log`, `bundle-result.json`, and the check scripts. Source usage and private client setup are in [local MCP](../local-mcp.md).

## Delivery boundary

The source adapter works with the existing v0.0.48 API. The installed v0.0.48 executable itself has no `mcp` command; a subsequent release must include this change before its packaged command is available. Source/fixture checks are not published-release acceptance. Message retrieval/search is the next bounded capability; thread writes remain subject to their outstanding rules.
