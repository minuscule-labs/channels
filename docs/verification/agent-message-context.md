# Agent message context verification

Source delivery from main `3f38d754ca0d29ac0d63a434f5b090799e951163` after local MCP inspection (#120). The installed v0.0.48 service, ordinary Pi configuration and production grants remain unchanged. This is implementation/fixture evidence; release publication and installed-data acceptance are separate.

## Behavior and authority

- Added explicit `conversation.read`, unchecked by default, for bounded message retrieval/search. Existing keys retain their capabilities. Read and status permissions can be granted independently with the existing Conversation/thread scope, expiry, rotation and revocation.
- Extracted the shared read authorization/final-release contract. Inspection retains its compatibility wrapper and error codes. Content uses its own explicit owner/admin resource-policy port and never implies participation or parent-content authority from a direct thread grant.
- Added two POST operations on the same generic API and two local MCP tools, `conversation_messages` / `conversation_search`. No write, Runtime action, hosted listener, database schema/index or MCP code executor was added.
- Full message bodies are retained within a 512 KiB page budget. Sequence pagination is exclusive in either direction; pages are chronological and byte limits shorten pages without skipping messages. Search checks up to 50 messages per call and returns a continuation even when the matching page is empty. It is Unicode-lowercase literal matching, not a silently truncated full-history query.
- Projection omits attachment content URLs/bytes, private execution configuration and authored Runtime linkage. No message, binding or read cursor is modified. Four content/source reads are bounded; source slots survive caller cancellation until actual promise settlement. Parsing and final release share a five-second deadline and elapsed-time guards.

## Focused checks

- Control/dependency TypeScript compilation and web type checks passed.
- The six affected backend files passed 60 checks in the initial combined run: credentials, shared inspection authorization, inspection HTTP, inspection status, MCP and new message context. The later added content deadline case brings the applicable total to 61; the affected content file and narrowed changed cases were rerun afterward rather than repeating the whole matrix.
- Seven content checks passed: real daemon/SQLite read and search pagination, empty matching continuation, Unicode case matching, exact/inherited thread grants, inspection-only denial, strict input/no credential crossover, safe complete projections/byte-limited pages, held-read revocation, cancellation/source admission, deadline/late-admission guards and a real SDK stdio content round trip. The MCP round trip also accepts a content page larger than the unchanged 128 KiB inspection limit.
- Real HTTP result pages and the content error example validate against the updated OpenAPI schemas using the existing SDK JSON Schema validator.
- Fifteen credential-form logic checks passed, including opt-in defaults and independent permission preservation during stale-draft review.
- Two single-worker browser flows passed in `integrations.spec.ts`: existing create/edit/conflict/rotate/revoke behavior and a content-only key created through real human administration routes. No full browser/viewport cross-product was run locally.
- A secret-free desktop screenshot and accessibility snapshot were captured using existing Testkit helpers against a disposable browser fixture. The form was visually inspected; no key was created for the screenshot.
- JSON/local-reference/link review and `git diff --check` complete the documentation checks. Required combined CI remains the broad integration/package gate.

## Genuine agent acceptance

An isolated Pi 1.4.0 / `openai-codex/gpt-6.1-sol` invocation submitted one prompt and made two successful tools calls: search, then message retrieval. It returned `MCP_CONTEXT_OK` and the exact random token present only in the fixture's message body, demonstrating actual authorized context use. The grant contained only `conversation.read`. Provider-reported input/output usage was 2,536 tokens.

The caller used a temporary private configuration, only the built-in MCP extension and those two tools. No refresh token was copied. The real daemon/HTTP/private SQLite fixture's messages, cursor and bindings were unchanged; its key was revoked, fixture closed and temporary configuration removed. Host credential contents, mode and ownership were checked unchanged.

Evidence: `/Users/davidkennedy/Workspaces/minuscule-labs/artifacts/agent-message-context-20261128/`, including `real-agent-result.json`, `agent-events.jsonl`, `pi-mcp-discovery.json`, `read-messages-access.png`, `accessibility.json`, `ui-evidence.json` and coordinator check scripts. No credentials appear in the evidence. The screenshot is development UI, not the installed release.

Thread creation remains the next write slice after resolving its outstanding rules. Hosted access remains independent.
