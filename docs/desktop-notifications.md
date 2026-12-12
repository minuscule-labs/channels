# Desktop notifications

Open **Workspace actions → Settings → General → Notifications** and choose **Enable desktop notifications**. Allow the browser permission prompt, then choose **Mentions and agent replies**, **All new messages**, or **Off**. If notification permission was already granted, choose a mode directly. Blocked permissions must be changed in the browser's site settings.

Desktop banners default off and are independent of sound. Preferences apply to this browser and identity across Workspaces, including non-admin members. Own messages, messages currently being read (including the active thread pane), duplicate live deliveries, and snapshot/reconnect catch-up stay silent. Clicking a banner focuses MinuCrew and opens the exact message; thread replies open in their parent Conversation with the thread/reply selected. Parent-message links explicitly clear remembered thread selection. Banners show the author and Conversation name, but hide message text and thread-root previews.

MinuCrew must remain open and connected in a browser that supports Notifications and Web Locks in a secure context (including the local app origin). Existing bounded live subscriptions are unchanged: inactive topics can expire, closed thread panels have no background consumer, and polling fallback does not produce notifications. Phone push and notifications with MinuCrew closed remain future work. Source changes require rebuilding/restarting the running app.

Implementation uses the browser Notifications API and Web Locks. An identity-scoped lock serializes a bounded, persisted delivery record across tabs. A focused timeline publishes a short-lived viewing record so other tabs suppress alerts for the same source. Reading state and read acknowledgements share a physical visibility check, so messages behind Search or another modal remain eligible for alerts. Listeners request pane snapshots on startup and immediately before a delivery claim. A single observer watches body children for portal mount/unmount, refreshing shared presence before another tab can use a stale lease; normal timeline/terminal updates and animation attributes are not observed. Pane unmount, blur, and pagehide clear viewing state; leases expire after 30 seconds if a tab crashes. Storage failures suppress optional banners rather than interrupting the timeline or delivering duplicates. Settings report failed preference writes, including blocked storage getters.

Focused verification:

```bash
pnpm web:test desktop-notifications channel-notifications
pnpm web:check
pnpm exec tsc -b packages/control
pnpm --filter @minu/channels-web test:browser desktop-notifications.spec.ts pane-read-state.spec.ts --grep 'desktop|split-view read ownership'
```

Browser tests use one worker and cover explicit permission requests, permission failures, preference persistence, non-admin access, live-message delivery, cross-tab deduplication/reading suppression, and Conversation/thread click-through. One native API check uses a disposable full Chromium profile (`channel: "chromium"`); the default headless shell cannot exercise granted Notifications permission. The native check confirms browser API construction, not visual OS banner placement or macOS Focus settings. Broad integration and release gates remain for CI.
