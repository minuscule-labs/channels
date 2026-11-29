# Agent message context delivery

Authorized continuation after local MCP inspection (#120). This slice adds explicit content reads and scoped search; thread creation and hosted access remain separate.

## Contract

- New `conversation.read` capability, unchecked by default. Existing inspection-only keys retain their current authority. The human key editor uses the same explicit Conversation/thread grants and expiry/revocation rules.
- Two POST operations on the generic agent API: `/api/agent/v1/conversation/messages/list` and `/api/agent/v1/conversation/messages/search`. Both require a known permitted Conversation/thread ID, accept at most one exclusive sequence cursor and return chronological messages plus an explicit continuation.
- Default traversal starts with recent history; `beforeSequence` continues older and `afterSequence` traverses newer. Page size defaults to 20 and is at most 20. Full message text is preserved; byte limits can shorten a page without skipping a message.
- Search performs Unicode lowercase literal substring matching over at most 50 source messages per call. `scannedMessages` and a continuation distinguish an empty matching page from exhausted history. No implicit Workspace-wide search or unbounded full-history scan.
- Read-only projection includes message/author IDs, sequence, addressing, body, reply reference, creation time and attachment IDs; no attachment content URLs/bytes, Runtime bindings, private configuration or read-cursor acknowledgments. Response limit 512 KiB; input 4 KiB; five-second service budget; bounded outstanding source reads.
- Extract and reuse the existing read authorization/final-release checks with explicit status versus content resource policies. Current local policy remains an active human Workspace owner/admin, including nonparticipants, narrowed by the key's grants; future restricted-resource policies must narrow it further.

## Files and checks

- [x] Shared authority: extract `packages/control/src/agent-conversation-authorization.ts`, retain the inspection compatibility boundary; extend credential types/parsing in control contracts/credentials and restricted JSON storage types. Check existing authorization/credential tests plus content-only/inspection-only and held-read revocation cases.
- [x] Content API: new `agent-messages.ts` and `agent-messages-http.ts`, wire daemon/server. Use bounded existing message pagination; no collaboration schema/search-index change. Focused real-daemon tests prove paging/search continuation, target/thread isolation, immutable cursors/bindings, byte limits, cancellation/deadline and retained source-read admission.
- [x] Local MCP: extend the existing owned HTTP adapter with two typed tools, strict per-operation result schemas and existing cancellation/byte limits. Run the affected MCP file including forced-GC regression and one actual SDK context round trip.
- [x] Key UI: update `packages/web/src/lib/agent-credentials.ts`, access form and integration copy. Preserve independent permission edits during conflict review. Focused credential logic tests, web type check and one existing real-route browser flow. Capture a secret-free screenshot with Testkit against a disposable fixture.
- [x] API/setup docs: update `docs/openapi.json`, `docs/agent-api-credentials.md`, `docs/local-mcp.md`, README/product scope and add `docs/verification/agent-message-context.md`. Validate local links, JSON and strict input/result contracts.
- [x] Genuine agent acceptance: isolated Pi caller uses search/read against a disposable real daemon and reports a marker present only in its messages. Verify exact tool calls, unchanged messages/cursor/bindings and credential/config cleanup.
- [ ] Combined PR and required CI; merge only after required checks pass. No release tagging, production key creation, installed-service restart or normal Pi configuration change in development.

Use focused affected checks during development and required CI for broad integration. This plan does not claim shipped functionality or a release/package acceptance.
