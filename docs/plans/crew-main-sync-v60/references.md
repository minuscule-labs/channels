# Source references

- Crew merge base: `4fda77556130023f02d1a0ad30157a293b2e195b`; exact released main: `f7f6fbce1b89483ede917b4deb1052579e5c2989`; Runtime: `65815a2a28526dc53378b12c13c89c3c598b0062`.
- Native authority and final effect wiring: [agent-host.ts](../../../packages/control/src/agent-host.ts), [Core service](../../../packages/core/src/conversation-service.ts), [native tool tests](../../../packages/control/test/native-conversation-tools.test.ts), [child task tests](../../../packages/control/test/native-thread-tasks.test.ts).
- Membership transaction overlap: [Core storage](../../../packages/core/src/storage.ts), [SQLite storage](../../../packages/storage-drizzle/src/storage.ts), [independence/upgrade tests](../../../packages/storage-drizzle/test/team-membership.test.ts).
- Immutable released public SQL: [0023 autonomy](../../../packages/storage-drizzle/drizzle/0023_agent_autonomy.sql); appended unshipped Crew SQL: [0024 receipts](../../../packages/storage-drizzle/drizzle/0024_team_join_receipts.sql).
- Closed hosted surface: [facade](../../../packages/control/src/hosted-app-routes.ts), [actions/status](../../../packages/control/src/hosted-agent-actions.ts), [browser bridge](../../../packages/web/src/lib/hosted-transport.ts), [ingress tests](../../../packages/control/test/hosted-server.test.ts).
- Active operator compatibility: [Docker preview](../crew-docker-preview/operator.md), [MC-31 install](../crew-install-https/operator.md). Historical Runtime/model proof documents are not evidence of new execution on this pin.
- [Author summary and exact checks](author-summary.md). Coordinator owns independent review and acceptance.
