# Connected agent acceptance

Use [device setup](../crew-host-enrollment.md) for the commands and access requirements. This drill covers one Crew service. Hosts initiate outbound connections. Give each tester a separate disposable project and OS account. Device commands run with that account’s permissions.

## Reproduce the local routing check

Build the Runtime revision selected by this checkout. Set `MINU_RUNTIME_ROOT` to its absolute path. From the Crew repository root, run the following with Node and pnpm.

```sh
pnpm exec tsc -b packages/control
MINU_RUNTIME_INTEGRATION_REQUIRED=1 node --test --test-name-pattern='three independent devices|connected Codex slot' packages/control/dist/test/hosted-app.test.js
node --test packages/control/dist/test/host-delivery.test.js
node --test --test-name-pattern='offline backup and new-directory restore' packages/control/dist/test/hosted-data-recovery.test.js
```

The local check uses three Crew accounts and three connector processes on loopback. Two load the Codex adapter and one loads Pi. Each uses a scripted native peer from Runtime. The server agent is a test double. The check sends five requests, reconnects Pi for the follow-up, holds one Codex device offline and checks the input logs and public replies for every participant. A separate restart case checks a lost credential acknowledgement and session reuse. These checks require no provider login.

For the settings flow, build web assets and run the isolated Chromium case.

```sh
pnpm --filter @minu/channels-web build
pnpm --filter @minu/channels-web exec playwright test --config hosted-app.playwright.config.ts --workers=1 devices.spec.ts
```

## Separate-machine pilot

Record the Crew and Runtime revisions, machine platforms, selected harness versions and the outcomes below. Keep credentials, challenge files, private paths and native logs out of the record.

1. Use an approved private HTTPS service with a dedicated server agent and three distinct connected agents. Sign in as three people on separate machines, with one workspace admin. Use at least two supported harnesses.
2. Have each owner pair their own computer and request its agent. Check that a member cannot approve their own request. The admin should verify each request against the owner’s device policy before approval.
3. Create one conversation containing all seven participants. Choose Start for each agent. Keep one connector offline. Have each person directly address someone else’s agent with a different harmless text request, then ask the server agent a separate question.
4. Confirm only the addressed agents respond and that the offline agent’s request waits. Reconnect the missing device and look for one reply on its original message. Verify an additional Pi request uses the same session and all three users see the same history after reload.
5. Disconnect during execution. Check that the work is either reconciled to the original turn or remains unconfirmed. Verify there is no duplicate execution. Revoke an assignment while disconnected and check that reconnect cannot admit work or publish an old result.
6. Test an eligible Pi parent with explicit delegation permission separately. Verify one child result, one parent continuation and no extra result after restart. Record which side ran the parent. The current device connector supports addressed text only. A server-side delegation check cannot establish connected-device callback support.

Keep the pilot open until evidence identifies the machines and harnesses actually exercised, the child-task outcome and the remaining capability gaps. Revoke test assignments, stop the connectors and retire the disposable sessions after the drill.
