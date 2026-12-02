# Claude Code agent integration

Claude Code is selected per agent exactly like Pi and Codex (adapter id `claude-code`). Channels owns which harness an agent
uses; Runtime (`@minu/runtime-claude-code`) drives it.

- **Login and tools.** The adapter runs the installed `claude` from `PATH` with the user's own login (subscription or
  `ANTHROPIC_API_KEY` in the service environment). Channels never reads or stores credentials. Agents run with full native
  tools (`permissions: "full"`), matching Pi; Claude Code's user/project settings, hooks, MCP servers and skills load as if
  `claude` ran in the workspace folder. If there is no login, agent setup shows
  "Claude Code is not logged in; run `claude` to sign in".
- **Pickers.** Model, reasoning level and skills come from the harness (`capabilities`) for the workspace folder.
- **Sessions.** Durable owner-scoped sessions live under `~/.minu/runtime/claude-code`; stop, resume, force-stop and
  destroy follow the same contract as the other adapters (see the Runtime repository's process-family contract). Native
  transcripts stay in Claude Code's own config directory.
- **Packaging.** `dist/bin/claude-code/runtime-claude-code.js` and its `worker-entry.js` sit side by side so the worker URL
  resolves. No native engine ships; Claude Code must be installed on the machine that runs Channels. The development override is
  `--claude-code-runtime-module`.
- **Acceptance.** Run one real agent turn (Read) and a tiny Edit in a throwaway workspace on the target machine before release.

## Focused-task delegation source update

The isolated [focused-task implementation](plans/focused-tasks-other-harnesses/plan.md)
adds `channels_delegate_task` through a private SDK-hosted MCP server. Host tools
require Claude Code 2.1.311 or newer within the supported major version; older
engines fail before prompt dispatch. Native
qualified names include a stable session-specific namespace. No external API key
or user MCP configuration is required. The conversation checkbox controls current
execution permission, independently of tool visibility; native full-access mode
does not bypass that check. Children receive no delegation tool.

Claude imposes a native maximum of **2,147,483,647 ms, about 24.9 days, per tool
call**. Workspace deadlines and cancellation still apply. **Indefinite** removes
the Channels/Runtime deadline but cannot remove Claude's native maximum. The owner
approved that documented limit on 2026-12-01, and the native tool description
includes it. This adds no per-agent switch or per-task confirmation.

Explicit New session with context/Fresh session adopts the tool; ordinary restart
or resume retains the saved declaration set. The bridge preserves native history
and its tool namespace on cold resume, reattaching fresh callback authority.
Source checks include the real SDK/native engine with a synthetic provider and a
genuine installed-Claude/model main/child/test/report/continuation flow. The merged
Runtime pin and installed release still need their normal gates; see the
[verification record](verification/focused-tasks-other-harnesses.md).
