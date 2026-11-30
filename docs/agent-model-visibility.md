# Agent model and effort visibility

The Workspace agent table shows saved launch model and effort. The editor uses a
plain summary, with conversation assignments in a collapsed list. Harness
selection remains in the launch settings.

Conversation mentions, participant rows and participant details show an observed
session profile when Runtime can verify it. Otherwise saved choices provide the fallback. Mention suggestions use
`model • effort`; participant rows identify saved choices as **Launch** settings.
Details show observed and saved values separately. Missing observed fields are never filled from saved settings, and
adapter defaults are not presented as resolved model or effort selections.
Threads use their parent channel's effective launch settings, including channel
overrides, while observing their own independent Runtime sessions.

`GET /local/conversations/:id/agent-profiles` is a browser-session-authenticated,
owner/admin read for conversation participants. It projects only model, effort,
public agent identity and observation time. Existing session inspection supplies
binding fences, authorization checks and bounded reads. The compact read skips
integration discovery and never starts, resumes or wakes a worker. Authorization,
roster membership and the browser session are rechecked before delivery.

The browser shares one snapshot across the conversation surfaces, refreshes it
after lifecycle actions or explicit participant refresh, and does not poll it with
Runtime status. Refresh failures discard the compact display; observed values
are snapshots, not a continuous assertion of the current profile.

Token monitoring and budgets are a separate follow-up. Consumption must be
attributed to main and child sessions without double counting, and kept separate
from context-window occupancy. Daily allocations (for example, core versus
exploratory work), pausing at a cap, and continuing after reset require explicit
accounting and scheduling policy; this change introduces no enforcement.
