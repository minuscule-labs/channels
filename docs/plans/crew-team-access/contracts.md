# Team access contract coordination

Use `/team/api/*` for access-only JSON APIs and `/team/*` for the separate UI. Real endpoint/DTO details are owned first by the backend writer in `packages/control/src/team-access-contracts.ts`; frontend imports its browser-safe types. Keep the request layer separate from React.

Required operations: safe status/current session, operator-proof setup, invitation-gated account registration, password sign-in, sign-out, invitation preview/accept, authorized workspace/member listing, authorized invite create/list/revoke and member removal. Product responses contain public account name/profile, service/account/human principal and workspace membership role; never provider user records, library synthetic email, cookie/provider-token/session-record secrets or server storage paths. Auth cookies travel only as HttpOnly headers.

Owner/invite links use URL fragments. The UI removes the fragment immediately and retains proof in memory across sign-in/create-account/review. Preview and acceptance send proof only in bounded POST JSON bodies; links are never automatic acceptance. Signup does not confer workspace membership until explicit acceptance except the operator owner-bootstrap transaction. Consumed invitation replay may report already accepted to the same account only while its actual membership is still active; never regrant removed membership.

Backend writer publishes exact DTOs/paths here via message to coordinator/frontend; coordinator updates this document. Frontend writer owns UI/assets/fixture; backend writer owns all backend and shared contract sources. Coordinate before changing agreed contracts. The separate built `team.html` is served only by the access server; existing local app index/API proxies are unchanged.

## Published initial contract

The backend contract is `packages/control/src/team-access-contracts.ts`, exported as `@minu/channels-control/team-access-contracts`. The access-only factory signature is `createTeamAccessServer({ auth, membership, origin, webDirectory, host?, port? })`; the public server does not issue operator setup proofs.

Base paths: status, setup, register, sign-in, sign-out, workspaces under `/team/api/`; invitation preview/accept use `/team/api/invitations/{preview,accept}`. Workspace member/invitation operations use encoded opaque workspace/record IDs and current owner/admin authorization; writers coordinate their exact dynamic path handlers before browser acceptance.

`POST /team/api/setup/preview` checks the current setup proof without consuming it and returns `{ "valid": true }` on success. First-owner links have no time limit. Starting an unconfigured service replaces its previous link. Completing setup disables further setup. Invitation and password reset links retain their own expiration times.

UI entry paths: `/team`, `/team/setup#setup=<proof>`, `/team/invite#invite=<token>`. TeamSession includes safe principal, accountName/displayName and expiresAt. TeamInvitationCreated alone returns the newly generated fragment invitationUrl once. No provider/session credential or internal email is returned. Admin/member invitation roles are server bounded (no owner invitation). Current membership policy, including admin versus owner capabilities, controls management actions.

## Denial-only account scope

Authenticated resource, invitation-accept/management, member-removal and sign-out requests carry `X-Minu-Team-Account` and `X-Minu-Team-Service` from the initiating account-keyed UI. The server resolves the real current session first and returns401 on any mismatch; these headers never authenticate a caller or provide a role. Public status/setup/register/sign-in/invitation-preview operations stay unscoped. This prevents an old A-scoped UI request from receiving B's resource response if another tab switched the shared cookie before local account-change observation. Client scope is explicit/per-instance, not a mutable global.

## Expiry and admitted recovery

Public `invitations/preview` expires at the invitation's original deadline for every state. Private `invitations/resume-preview` requires the current session and matching expected account/service headers; it may show only a pending join already claimed by that SAME account, within the persisted recovery window/session deadline. Completed, anonymous, other-account and elapsed requests are denied. On a public410, an already signed-in UI may request that scoped pending recovery. This preserves original link expiry without making interrupted cross-store recovery backend-only.

Invitation creation includes a client-generated requestId, frozen role and expiry. The same authorized actor/workspace/intent retries one persisted grant and recovers the same link; lists still reveal no bearer URL. Revoked/consumed/expired intents are never recreated. The client retains uncertain intents in scoped memory until a confirmed result or known rejected outcome.
