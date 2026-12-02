# MC-07 exposure and admission preparation

Read-only source inventory at MC-06 `0a38fb5`; the provider-neutral policy slice uses accepted MC-05; HTTP composition waits for accepted MC-06.

| Surface | Pilot treatment | Authority/freshness |
| --- | --- | --- |
| Team setup/login/invitation/membership `/team/api/*` | Reuse MC-06 closed handlers | Actual team session + expected account/service; current role; explicit bearer-link acceptance |
| Workspace discovery and conversation listing | Filter by current authenticated account's active workspace grants | Never expose service-wide identity/workspace lists |
| Conversation create/update/thread/message/read | Explicit supported methods only; derive acting human on server | Preserve current administrator/participant rules; validate actual destination workspace; no legacy implicit workspace provisioning |
| Message search | Bound workspace and optional conversation to current grants | Core currently checks active member; recheck after query before private output |
| Attachment upload/read | Explicit conversation-scoped route; bounded bytes | Recheck after body/content I/O and before storage admission/output; preserve staged-owner visibility |
| Conversation events | Explicit authenticated stream | Same verified account/session at setup, queued event flush and heartbeats; fail-closed cleanup; bounded queue |
| Local `/local/*`, launch exchange, service tokens | Unavailable from hosted browser listener | No proxy fallback; no credential translation |
| Internal collaboration delivery/admission/task transitions | Unavailable from public browser listener | Native/internal actors remain on independent trusted channel |
| Private libraries/configuration, host working directories, agent credentials | Unavailable until explicitly authorized support | Do not infer privilege from team membership |
| Native start/stop/terminal/preview/filesystem controls | Unavailable in this slice | Shared execution policy MC-08; actual composition MC-09 |
| Raw Better Auth provider handler | Unavailable | Public access is the narrow verified MC-06 API |

Source observations: `createConversationHttpServer` is an internal loopback/token server and intentionally includes service-wide and internal routes. `createLocalControlHttpServer`/`local-web-server` use local browser credentials and privileged native controls. Neither is a safe public API through a generic reverse proxy. `ConversationService.searchMessages` checks active workspace membership; creating a conversation with an explicit actor requires current workspace administration. Preserve these rules rather than silently broadening them.

A separate hosted listener uses actual team cookie authentication. Its live event adapter must support the account/service expectation fence (for example a fetch stream); do not weaken that fence simply to use native EventSource, which cannot set custom expectation headers. Browser/client wiring is a later explicit UI slice unless included with corresponding focused interaction checks.
