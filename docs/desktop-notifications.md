# Desktop notifications

These instructions apply to the local app. Hosted Crew provides Activity and unread counts. Its Settings entry opens Team, and desktop banners are disabled there pending account preferences and access checks at delivery. Neither mode sends Web Push when Crew is closed.

Open **Workspace actions → Settings → General → Notifications** and choose **Enable desktop notifications**. Allow the browser permission prompt, then choose **Mentions and agent replies**, **All new messages**, or **Off**. If notification permission was already granted, choose a mode directly. Blocked permissions must be changed in the browser's site settings.

Desktop banners default off and are independent of sound. Preferences apply to this browser and identity across Workspaces, including non-admin members. Own messages, messages currently being read (including the active thread pane), duplicate live deliveries, and snapshot/reconnect catch-up stay silent. Clicking a banner focuses MinuCrew and opens the exact message. Thread replies open in their parent Conversation with the thread and reply selected. Parent-message links clear remembered thread selection.

Banners identify the sender and Conversation, including the parent Conversation for threads and the Workspace when available. By default the body describes the activity, such as a mention or agent reply. Select **Show message previews** to replace that description with up to 140 characters of the incoming message. Previews are off by default because they can appear on your lock screen and in notification history. The original thread message is never included as context.

Choose **Test notification** with desktop alerts enabled to request a local banner without sending a message. The browser can accept the request even if the operating system hides the banner. On macOS, select your browser in **System Settings → Notifications**, allow notifications, enable **Desktop** or **Banners** for your version of macOS, and check Focus.

MinuCrew must remain open and connected in a browser that supports Notifications and Web Locks in a secure context (including the local app origin). With desktop alerts enabled and permission granted, open Conversations and thread panes stay subscribed when a tab is hidden. Visible panes get priority within the shared limit of 100 live topics. Hidden panes without alerts still expire after five minutes. Suspended Conversations, closed thread panels, frozen tabs, and polling fallback can miss alerts. Phone push and notifications with MinuCrew closed remain future work. Source changes require rebuilding/restarting the running app.

Implementation uses the browser Notifications API and Web Locks. An identity-scoped lock serializes a bounded, persisted delivery record across tabs. A focused timeline publishes a short-lived viewing record so other tabs suppress alerts for the same source. Reading state and read acknowledgements share a physical visibility check, so messages behind Search or another modal remain eligible for alerts. Listeners request pane snapshots on startup and immediately before a delivery claim. A single observer watches body children for portal mount/unmount, refreshing shared presence before another tab can use a stale lease; normal timeline/terminal updates and animation attributes are not observed. Pane unmount, blur, and pagehide clear viewing state; leases expire after 30 seconds if a tab crashes. Storage failures suppress optional banners rather than interrupting the timeline or delivering duplicates. Settings report failed preference writes, including blocked storage getters.

Focused verification:

```bash
pnpm web:test desktop-notifications channel-notifications conversation-event-hub shared-conversation-events
pnpm web:check
pnpm exec tsc -b packages/control
pnpm --filter @minu/channels-web test:browser desktop-notifications.spec.ts pane-read-state.spec.ts --grep 'desktop|unfocused window|live banners|split-view read ownership' --workers=1
```

Browser tests use one worker and cover explicit permission requests, permission failures, preference persistence, non-admin access, live-message delivery, cross-tab deduplication/reading suppression, and Conversation/thread click-through. One native API check uses a disposable full Chromium profile (`channel: "chromium"`); the default headless shell cannot exercise granted Notifications permission. The native check confirms browser API construction, not visual OS banner placement or macOS Focus settings. Broad integration and release gates remain for CI.
