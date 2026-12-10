# Workspace agents in the single-server V1

The first hosted V1 has MinuCrew, Runtime and installed agent harnesses on one server. An operator/admin configures agents for a workspace. Active workspace members may use those enabled agents in conversations they can participate in. Configuring/enabling the workspace agent is the admin's decision; the user does not complete a second sharing-consent ceremony.

## Availability

New active configured workspace agents are enabled by default. Owners/admins can disable or enable future use. Existing stored revoked/disabled overrides stay disabled across upgrade and restart. Enabling must be a fresh admin action against the current revision; an old uncertain request cannot overwrite a later disable. Members can view availability and use enabled agents, while admin controls remain restricted.

Routine model, persona/prompt, skill, timeout and metadata changes do not require sharing approval again. Existing native sessions retain the configuration they were actually launched with until their normal replacement/restart; an updated default is not relabeled onto a running session. Changed execution assignment, unknown session ownership or invalid configuration may require a fresh start/operator correction. That is normal session/configuration handling, not an approval workflow.

## Checks that remain

The account, service, workspace and conversation must be correct. Invoking identities/participants must be active. Native sessions retain their recorded workspace/config/agent/owner mapping and current binding generation. A current check before new native launch/resume/dispatch/delegation/steering prevents disabled agents or removed members from starting new work. Protected admin changes use the genuine original login session and current role at commit. Caller-supplied filesystem, command, author or native-session authority stays closed.

Child progress observation retains cancellation, binding/generation/lease checks rather than repeatedly reading the complete membership, agent configuration and filesystem policy. Full execution admission remains before new native actions, and existing parent report/continuation checks remain. Ordinary accepted replies keep their current roster/lease/core publication checks; disabling future use alone must not discard them. Disable prevents future admissions; already admitted work may continue. Explicit Stop/cancel remains separate and must still function.

These are authorization checks across existing application state, not a distributed transaction or an OS sandbox. The current installed harnesses retain broad service-OS-user access. Explain that once during hosted setup and run the trusted-team pilot under a dedicated OS account with the intended repositories, tools and credentials.

## Scope and delivery

No personal-agent connector or new personal-agent ownership mode is added here. A future connector must let the personal computer's owner explicitly choose what to publish and where. Remote enrollment/transport, local/hosted switching, external services and Slack are later work.

This followup supplies the simpler workspace policy and enable/disable controls. MC-09 assembles the runnable hosted process, existing rich Conversation UI and same-server harness management/real-agent proof. MC-10 backup/restore/recovery is required before go-live, using the owner's additional notes at that stage. No deployment, installed-service restart or purchased-resource action is included in this policy change.
