# Execution Configuration

**Status:** Workspace-agent model/reasoning launch profiles, adapter-scoped model allowlists, and advisory Conversation working folders are implemented; named shared profiles, Conversation launch-profile overrides, and enforceable Runtime filesystem scopes remain future work.

## BLUF

MinuCrew owns the execution-configuration experience, while Conversations core remains communication-only. A Workspace provides the source and reusable agent defaults. A Conversation may later narrow the working directory beneath that source. Each Conversation-agent binding still receives an isolated Runtime session.

```text
Workspace
├── private source root
├── reusable agents
│   ├── persona
│   └── default Runtime launch profile
└── Conversations
    ├── optional relative working scope
    └── isolated Runtime session per assigned agent
```

## Source scope

The Workspace source root is the default execution boundary. For example:

```text
Workspace: minuscule-labs
Source root: /Users/example/Workspaces/minuscule-labs

#runtime   → runtime/
#conversations  → conversations/
#release   → Workspace root
```

Conversation creation does not require a source path. Conversations remain useful for human collaboration without agent execution. Explicit Runtime Start requires a configured Workspace source root.

A future Conversation working scope may narrow the Runtime working directory with a relative path. It must:

- default to the Workspace root;
- resolve to an existing directory beneath the Workspace root;
- reject absolute paths, `..` escapes, and symlink escapes;
- apply consistently to every agent session in that Conversation unless later evidence justifies a narrower override;
- remain restricted agent-host configuration rather than collaboration metadata;
- expose only a redacted or relative summary in ordinary browser responses; and
- apply to newly started sessions or explicit **New session** replacements, never mutate an active session.

This is filesystem scoping, not conversational context isolation. [Message-based threads](conversation-threads.md) use separate Conversation/session scopes and inherit the parent's working folders; they do not create filesystem sandboxes. Independently named subconversations remain outside that feature.

## Reusable Workspace agents

An identity may be globally stable, but execution configuration is Workspace-local. A reusable Workspace agent owns:

- its Workspace handle and public delegation profile;
- its restricted persona;
- its default Runtime launch profile; and
- membership in any number of Conversations.

The same Workspace agent may participate in several Conversations, but `(workspaceId, conversationId, agentIdentityId)` always maps to a distinct Runtime session and transcript. No global agent session is shared across Conversations.

Cross-Workspace identity reuse or cloning remains deferred. If added, each Workspace must supply its own handle, permissions, source access, persona, credentials, and launch profile.

## Runtime launch profiles

The UI configures a reusable launch profile on each Workspace agent rather than asking users to “build a Runtime.” A future profile library may name and share the same launch specification across several agents. An agent profile may describe:

```text
Name: Pi Deep Review
Adapter: pi
Model: provider/model identifier
Reasoning: high
Additional adapter options: capability-defined, validated values
Credential reference: write-only host reference
```

Useful examples include:

```text
Pi Fast       → pi + faster model + low reasoning
Pi Deep       → pi + stronger model + high reasoning
Review Agent  → Pi Deep + reviewer persona
Builder Agent → Pi Fast + builder persona
```

Profiles belong to restricted Workspace execution configuration. The current and future selection hierarchy is:

1. host-registered Runtime adapter and its advertised capabilities;
2. reusable Workspace launch profile;
3. Workspace agent default profile; and
4. a future Conversation-agent binding override only if real usage requires it.

Model names, reasoning levels, provider options, and effective launch defaults must come from adapter capabilities or validated adapter schemas. MinuCrew should not hard-code Pi-specific controls into the collaboration domain. Credentials remain write-only and must never enter collaboration data, messages, SSE, audit values, or ordinary browser responses.

### Runtime and harness extensibility

The source product now registers Pi and native Codex in the existing per-agent
**Private launch profile → Runtime → Harness** field. Pi remains the default for
new installations. There is no global or per-Conversation adapter selector. Changing
an agent's adapter affects future sessions, not existing bindings; omitted old model,
reasoning and skill choices are cleared rather than interpreted by another adapter.
Explicit replacements are validated against the selected adapter. Persisted bindings
keep their adapter and exact owner/session identity across controller restarts.

Codex installation/authentication is separate. Source and controlled-fixture checks
are not production deployment: the reviewed Runtime commit still needs release
pinning and exact-artifact acceptance. See [Codex agent integration](codex-agent-integration.md).

Model management is scoped to a Runtime adapter, not to Pi or to one global model catalog. The durable identity of a selectable model is the tuple `(runtimeAdapter, provider, modelId)`, so identical provider/model labels exposed by different harnesses cannot collide. Each registered adapter owns:

- capability discovery and user-facing model labels;
- authentication and remote-entitlement checks where the harness supports them;
- translation of the generic launch selection into harness-specific arguments;
- launch-time revalidation; and
- sanitized unavailable states that do not expose credentials or provider errors.

The model allowlist enables models per Runtime adapter and filters the adapter's discovered catalog for every Workspace agent using that adapter. Conversations shows enabled and disabled state, but it does not store provider credentials or infer access merely because a model exists in a static catalog. Newly started sessions and **New session** replacements fail closed when their configured model has since been disabled.

A native Codex harness should register as its own MinuRuntime adapter and implement the same capability/start contract. This remains distinct from selecting an `openai-codex` provider through the Pi adapter. Other harnesses can expose the common model and reasoning fields, omit unsupported capabilities, and later contribute capability-defined options without changing Conversations core or the collaboration schema.

Configuration changes apply only to newly started sessions and **New session** replacements. Existing sessions retain the launch specification with which they were created. Harness-discovered, per-agent skill selection follows the same lifecycle; [`skills.md`](skills.md) defines its MVP boundary and documents later invocation and Conversations-authored skill options.

## Shared workspace/conversation instructions

[Authored content](authored-content.md) adds private published workspace/conversation defaults alongside each agent's existing persona. Newly created sessions capture immutable publication references; threads inherit their parent's conversation scope. Retained sessions and recovery keep their original manifest, while explicit New session applies current publications. The owner/admin effective-context view distinguishes current publications from the revisions supplied at launch. Drafts and full playbook procedures are not injected into standing instructions; explicit playbook invocation remains unfinished.

## Current implementation

The current product supports:

- one private Workspace source root;
- one private persona and launch profile per reusable Workspace agent, readable only through authenticated local single-agent detail control;
- a Runtime adapter identifier per Workspace agent;
- authenticated adapter model discovery;
- a persisted Workspace allowlist scoped by Runtime adapter;
- validated provider/model and reasoning-level selection;
- harness-discovered, validated per-agent skill selection;
- redacted configured-state summaries;
- application of profile changes only to newly started sessions and **New session** replacements; and
- isolated Runtime sessions per Conversation-agent binding.

MinuRuntime's start contract accepts structured provider/model and reasoning selections in addition to `cwd`, `systemPrompt`, and `appendSystemPrompt`. The Pi adapter discovers configured models through RPC, verifies exact selections, checks the selected model's available thinking levels, and fails before registration rather than silently falling back. The complete product flow has been proved with `openai-codex/gpt-5.6-sol`, low reasoning, and genuine output `CHANNEL_PROFILE_OK`.

It does **not** yet support:

- enforceable Runtime filesystem scopes (Conversation working folders are advisory only);
- separately named profiles shared by several Workspace agents;
- arbitrary provider-option schemas;
- credential management in the profile UI; or
- per-Conversation launch-profile overrides.

## Ownership boundary

- **MinuCrew UI:** dedicated Workspace-agent administration combining readable public routing metadata with authenticated private launch configuration, selection, and lifecycle guidance. Saved inline instructions and launch selections are readable only on the local single-agent detail page; list and public Conversation responses remain redacted. Conversation-specific lifecycle actions remain in Conversations.
- **Private agent host:** authorization, validation, persistence, launch-spec resolution, audit metadata, and binding lifecycle.
- **MinuRuntime adapter:** capability declaration and faithful execution of validated launch options.
- **Conversations core:** identities, membership, Conversations, messages, targets, and events only; it never stores private launch configuration or executes agents.

## Promotion rule

Workspace-agent model/reasoning profiles were promoted after local usage demonstrated a need for materially different model cost and reasoning behavior and Pi exposed a stable RPC capability/selection contract. Do not promote the remaining Conversation scopes, named shared profile libraries, provider-option forms, or binding overrides merely because they are plausible. Require evidence such as:

- the Workspace root is too broad for safe or useful agent execution;
- users repeatedly duplicate the same profile across several agents;
- an additional adapter exposes a stable option schema that the UI can validate; or
- one agent demonstrably needs different launch behavior in different Conversations.
