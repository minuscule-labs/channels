# Existing browser app: hosted integration review

Coordinator read-only inventory, 3 December 2026. This is a design checklist for the existing UI slice, not evidence that routes are implemented. MC-09 server composition and existing app wiring may land separately. Personal connectors and a connection switcher are outside V1.

## Reference flow

MinuNotes uses a real session client, shows the current account while accepting an invitation, explains mismatches, and navigates the whole page after accept/sign-out. Its authentication middleware derives user/session identity from verified credentials. References inspected: Notes `src/frontend/lib/auth-client.ts`, `src/frontend/routes/invite.$token.tsx` and `src/api/middleware/authentication.ts`. Reuse those interaction principles with Crew's existing username/password and manual link flow; email is not required.

Crew's `main.tsx` imports the router and AppShell immediately. Hosted bootstrap must precede their first queries. Establish one fixed account/service scope per page, initialize explicit scoped clients, then render the existing router. Changing accounts can use full navigation to discard in-memory state. Do not monkeypatch global fetch. Team setup/login/invite UI remains its existing entrypoint; it should lead into the main Conversation app.

## Required surface for the existing main view

| Existing consumer | Hosted requirement | Scope |
| --- | --- | --- |
| AppShell navigation | Workspaces, conversations, folders, current human identity, member identities | Verified account; active workspace membership; no global identity directory |
| ConversationPage | Metadata, paginated messages, threads, lifecycle, read cursors | Current workspace access; participant for writes; server derives actor |
| Composer/search/images | Idempotent send, search, image upload/content | Existing core service methods behind explicit guards; no caller author override |
| Live messages | Conversation-specific SSE, reconnect reconciliation | Fixed expected account/service, current membership; reload authoritative state after reconnect |
| Participant sidebar | Safe agent status, request-ID start/stop/cancel receipts | Current conversation participant; actual Host native admission; receipts restricted to submitting actor |
| Workspace agent management | Enabled configured agents; safe routine configuration for admins | Exact workspace; admin write; roots/adapters/credentials remain operator controlled |
| Team/account navigation | Open team management, sign out, visible account | Existing verified Team flow; full navigation clears private cache |

Existing closed routes cover much of the conversation behavior. Core `getConversation` uses a metadata suffix whereas the current hosted route returns metadata at the conversation root; an explicit adapter or safe alias resolves this. The control client also contains filesystem, terminal, global native-session and account-library operations that must not be exposed wholesale. Add only safe routes used by supported controls and hide unsupported controls using honest capabilities.

The inbox hook requests a global inbox stream in local mode. Hosted mode must not silently route that to an unrestricted internal stream: use a guarded account-aware stream if implemented, otherwise retain authoritative polling and supported conversation subscriptions. Do not report live inbox acceptance from a fake stub.

## Browser state

`optionalLocalStorage` is the common persistence wrapper. Known conversations, folder preferences, last workspace and composer drafts must be isolated by service/account in hosted mode before reading them; never import old unscoped local caches into another account. Current draft keys already include workspace/conversation/author, but hosted authority remains part of the namespace. Optional storage failure must remain harmless. Late old-page results are discarded by full navigation and/or existing abort guards. Private React Query state never persists across account changes.

## Acceptance for UI slice

Use one representative rich Conversation browser flow on real account/session/storage composition: setup/login, normal navigation, agent action receipt and addressed result, second-account history/live update, sign-out and stale-scope rejection. Keep one representative standalone local regression because shared entry/client code changes. Explicit unit tests cover adapter headers/path mapping and cache separation. This is separate from a genuine installed harness, Linux/proxy/TLS and restart proof.

Keep hosted streaming bounded. Current ingress caps all streams at64; do not fan out a stream for every known conversation in every browser tab. V1 can stream the open conversation and use existing authoritative inbox/background polling for the rest. Reflect polling honestly; don't manufacture a fake successful global stream. Preserve image authorization through scoped fetch/blob handling, since a plain `<img>` navigation cannot carry expected-account/service headers.

`shared-conversation-events.ts` currently creates a SharedWorker named by identity only, and that worker owns local unscoped transport. Hosted mode must bypass it or supply a genuinely scoped protocol/worker; do not let it fall through to local endpoints. A direct scoped stream for the open conversation plus existing background polling is the smaller V1 choice. Keep the established local SharedWorker path unchanged.
