import { effortLabel } from "../lib/agent-profile";
import { harnessDiscoveryMessage } from "../lib/harness-errors";
import { HarnessSelect } from "./harness-select";
import type {
  LocalWorkspaceAgentConfigurationSummary,
  LocalReasoningLevel,
  UpdateLocalWorkspaceAgentConfigurationInput,
} from "@minu/channels-control/contracts";
import type { Identity, WorkspaceMember } from "@minu/channels-core/types";
import { isReservedMentionHandle } from "@minu/channels-core/mentions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { AlertCircle, ArrowLeft, Check, EllipsisVertical, LoaderCircle, Plus } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "./ui/dropdown-menu";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { conversations, localControl } from "../lib/api";
import {
  initialLaunchModel,
  initialLaunchModelForProvider,
  initialLaunchReasoning,
  launchSkillIds,
  missingSkillIds,
  missingSkillsMessage,
  skillReset,
} from "../lib/launch-profile";
import { queryKeys } from "../lib/query-keys";
import { clearConfigurationWarning, optionalLocalStorage, readConfigurationWarning, rememberConfigurationWarning } from "../lib/browser-storage";
import { LocalControlClientError } from "@minu/channels-control/client";
import { WorkspaceAgentSkills } from "./workspace-agent-skills";
import { AddAccountAgentForm } from "./add-account-agent-form";
import { AddWorkspaceParticipantForm } from "./add-workspace-participant-form";
import { useAppToast } from "./ui/toast";
import { ErrorNotice } from "./ui/error-notice";
import { WorkspaceSettingsLayout } from "./workspace-settings-page";

function modelKey(model: { provider: string; id: string }): string {
  return JSON.stringify([model.provider, model.id]);
}

function AgentIdentityForm({
  workspaceId,
  actorIdentityId,
  identity,
  member,
}: {
  workspaceId: string;
  actorIdentityId: string;
  identity: Identity;
  member: WorkspaceMember;
}) {
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState(identity.displayName ?? "");
  const [mentionHandle, setMentionHandle] = useState(member.mentionHandle);
  useEffect(() => setDisplayName(identity.displayName ?? ""), [identity.displayName]);
  useEffect(() => setMentionHandle(member.mentionHandle), [member.mentionHandle]);
  const normalizedName = displayName.trim();
  const normalizedHandle = mentionHandle.trim().replace(/^@+/, "").toLowerCase();
  const nameChanged = normalizedName !== (identity.displayName ?? "");
  const handleChanged = normalizedHandle !== member.mentionHandle;
  const changed = nameChanged || handleChanged;
  const handleReserved = handleChanged && isReservedMentionHandle(normalizedHandle);
  const mutation = useMutation({
    mutationFn: async () => {
      const updatedIdentity = nameChanged
        ? await conversations.updateIdentity(identity.id, { workspaceId, actorIdentityId, displayName: normalizedName })
        : identity;
      const updatedMember = handleChanged
        ? await conversations.updateWorkspaceMember(workspaceId, member.identityId, {
            actorIdentityId,
            mentionHandle: normalizedHandle,
          })
        : member;
      return { updatedIdentity, updatedMember };
    },
    onSuccess: ({ updatedIdentity, updatedMember }) => {
      queryClient.setQueryData<Identity[]>(queryKeys.identities(), (current = []) =>
        current.map((candidate) => candidate.id === updatedIdentity.id ? updatedIdentity : candidate));
      queryClient.setQueryData<WorkspaceMember[]>(queryKeys.workspaceMembers(workspaceId), (current = []) =>
        current.map((candidate) => candidate.identityId === updatedMember.identityId ? updatedMember : candidate));
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceConversations(workspaceId) });
    },
  });

  return (
    <form
      className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && normalizedName && normalizedHandle && !handleReserved && !mutation.isPending) mutation.mutate();
      }}
    >
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Identity</h3>
        <p className="mt-1 text-[11px] leading-5 text-[var(--muted)]">The name identifies the agent; the handle is used for mentions.</p>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="block text-xs font-medium">
        Name
        <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={200} className="settings-input mt-1.5" />
      </label>
      <label className="block text-xs font-medium">
        Mention handle
        <div className="mt-1.5">
          <input
            value={mentionHandle}
            onChange={(event) => setMentionHandle(event.target.value.replace(/^@+/, ""))}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={63}
            className="settings-input font-mono"
          />
        </div>
        {handleReserved ? <p className="mt-1 text-[10px] text-[var(--danger)]">@channel and @conversation are reserved for broadcast mentions.</p> : null}
      </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {mutation.error ? <ErrorNotice className="mr-auto" onDismiss={mutation.reset}>{mutation.error.message}</ErrorNotice> : null}
        {mutation.isSuccess ? <span className="mr-auto inline-flex items-center gap-1 text-xs text-[var(--success)]"><Check className="h-3 w-3" /> Identity saved</span> : null}
        <button className="button-primary" type="submit" disabled={!changed || !normalizedName || !normalizedHandle || handleReserved || mutation.isPending}>
          {mutation.isPending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
          Save identity
        </button>
      </div>
    </form>
  );
}

function AgentChannelsApproval({ workspaceId, actorIdentityId, member }: { workspaceId: string; actorIdentityId: string; member: WorkspaceMember }) {
  const queryClient = useQueryClient();
  const save = useMutation({ mutationFn: (manageChannels: boolean) => conversations.updateWorkspaceMember(workspaceId, member.identityId, { actorIdentityId, manageChannels }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.workspaceMembers(workspaceId), exact: true }) });
  return <section className="mt-4 rounded-lg border border-[var(--border)] p-4">
    <label className="flex items-start gap-2 text-sm font-medium"><input type="checkbox" checked={member.manageChannels === true}
      disabled={save.isPending || Boolean(save.error)} onChange={event => save.mutate(event.target.checked)} />
      Allow this agent to manage Channels in this Workspace</label>
    <p className="mt-2 text-xs text-[var(--muted)]">The agent can review all conversations, post as itself, create threads and run focused tasks. It does not need to join conversations to review them. Turn this off to revoke approval.</p>
    {save.error ? <p role="alert" className="mt-2 text-xs">Approval could not be confirmed. <button type="button" className="underline" onClick={async () => {
      try { await queryClient.fetchQuery({ queryKey: queryKeys.workspaceMembers(workspaceId), queryFn: () => conversations.listWorkspaceMembers(workspaceId), staleTime: 0 }); save.reset(); } catch { /* Keep uncertain state blocked until reload succeeds. */ }
    }}>Reload approval</button></p> : null}
  </section>;
}

function AgentLaunchProfileForm({
  workspaceId,
  agent,
  assignedConversations,
  onConfigurationSaved,
}: {
  workspaceId: string;
  agent: LocalWorkspaceAgentConfigurationSummary;
  assignedConversations: readonly { id: string; name: string }[];
  onConfigurationSaved?(): void;
}) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"general" | "skills" | "runtime">("general");
  const [runtimeAdapter, setRuntimeAdapter] = useState("");
  const [selectedProvider, setSelectedProvider] = useState("");
  const [selectedModelKey, setSelectedModelKey] = useState("");
  const [reasoningLevel, setReasoningLevel] = useState("");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [handoffSummaryTokens, setHandoffSummaryTokens] = useState("4000");
  const [recentContextTokens, setRecentContextTokens] = useState("8000");
  const [recentContextMessages, setRecentContextMessages] = useState("50");
  // undefined leaves the saved selection untouched; null explicitly requests native defaults.
  const [skillDraft, setSkillIds] = useState<string[] | null>();
  const [enabledModelKeys, setEnabledModelKeys] = useState<string[] | null>(null);
  const [status, setStatus] = useState<"active" | "disabled">(
    agent.status === "disabled" ? "disabled" : "active",
  );
  const agentConfiguration = useQuery({
    queryKey: queryKeys.workspaceAgentConfiguration(workspaceId, agent.identityId),
    queryFn: () => localControl.getWorkspaceAgentConfiguration(workspaceId, agent.identityId),
    enabled: agent.configured,
    retry: false,
    staleTime: 60_000,
  });
  const savedConfiguration = agentConfiguration.data;
  const savedPersonaPrompt = savedConfiguration?.instructions.source === "inline"
    ? savedConfiguration.instructions.text
    : "";
  const savedModelKey = savedConfiguration?.modelProvider && savedConfiguration.modelId
    ? modelKey({ provider: savedConfiguration.modelProvider, id: savedConfiguration.modelId })
    : "";
  const configurationReady = !agent.configured || savedConfiguration !== undefined;
  const runtimeAdapterChanged = configurationReady
    && Boolean(runtimeAdapter.trim())
    && runtimeAdapter.trim() !== (savedConfiguration?.runtimeAdapter ?? "");
  const configuredRuntimeOptions = useQuery({
    queryKey: queryKeys.agentRuntimeOptions(workspaceId, agent.identityId),
    queryFn: () => localControl.getAgentRuntimeOptions(workspaceId, agent.identityId),
    enabled: agent.runtimeConfigured,
    retry: false,
    staleTime: 60_000,
  });
  const replacementRuntimeOptions = useQuery({
    queryKey: queryKeys.workspaceRuntimeOptions(workspaceId, runtimeAdapter.trim()),
    queryFn: () => localControl.getWorkspaceRuntimeOptions(workspaceId, runtimeAdapter.trim()),
    enabled: runtimeAdapterChanged && /^[a-zA-Z0-9._-]+$/.test(runtimeAdapter.trim()),
    retry: false,
    staleTime: 60_000,
  });
  const runtimeOptions = runtimeAdapterChanged ? replacementRuntimeOptions : configuredRuntimeOptions;
  // A skill-only save must not reset unsaved instructions, model or context fields.
  useEffect(() => {
    if (savedConfiguration) {
      setRuntimeAdapter(savedConfiguration.runtimeAdapter ?? "");
      setSelectedProvider(savedConfiguration.modelProvider ?? "");
      setSelectedModelKey(savedModelKey);
      setReasoningLevel(savedConfiguration.reasoningLevel ?? "");
      setPersonaPrompt(savedPersonaPrompt);
      setHandoffSummaryTokens(String(savedConfiguration.handoffSummaryTokens));
      setRecentContextTokens(String(savedConfiguration.recentContextTokens));
      setRecentContextMessages(String(savedConfiguration.recentContextMessages));
      setStatus(savedConfiguration.status);
    } else if (!agent.configured) {
      setStatus(agent.status === "disabled" ? "disabled" : "active");
    }
  }, [agent.configured, agent.status, savedConfiguration?.identityId, savedConfiguration?.runtimeAdapter,
    savedConfiguration?.modelProvider, savedModelKey, savedConfiguration?.reasoningLevel, savedPersonaPrompt,
    savedConfiguration?.handoffSummaryTokens, savedConfiguration?.recentContextTokens,
    savedConfiguration?.recentContextMessages, savedConfiguration?.status]);
  useEffect(() => {
    if (configuredRuntimeOptions.data) {
      setEnabledModelKeys(configuredRuntimeOptions.data.models.filter((model) => model.enabled).map(modelKey));
    }
  }, [configuredRuntimeOptions.data?.models]);
  const savedEnabledModelKeys = configuredRuntimeOptions.data?.models.filter((model) => model.enabled).map(modelKey) ?? [];
  const modelPolicyChanged = enabledModelKeys !== null
    && JSON.stringify([...enabledModelKeys].sort()) !== JSON.stringify([...savedEnabledModelKeys].sort());
  const statusChanged = configurationReady
    && status !== (savedConfiguration?.status ?? (agent.status === "disabled" ? "disabled" : "active"));
  const claude = runtimeAdapter === "claude-code";
  const savedSkillIds = runtimeAdapterChanged ? null : configuredRuntimeOptions.isSuccess
    ? (configuredRuntimeOptions.data.skillSelectionConfigured ? configuredRuntimeOptions.data.selectedSkillIds : null)
    : savedConfiguration?.skillIds ?? null;
  const skillIds = skillDraft === undefined ? savedSkillIds : skillDraft;
  const availableSkillIds = runtimeOptions.data?.skills.map(({ id }) => id) ?? [];
  const skillsChanged = !runtimeAdapterChanged && skillDraft !== undefined && (
    (claude && (skillIds === null) !== (savedSkillIds === null))
    || (skillIds !== null && JSON.stringify([...skillIds].sort()) !== JSON.stringify([...(savedSkillIds ?? availableSkillIds)].sort()))
  );
  const reset = configuredRuntimeOptions.isSuccess && agentConfiguration.isSuccess && !runtimeAdapterChanged
    && runtimeAdapter === savedConfiguration?.runtimeAdapter && !skillsChanged
    ? skillReset(runtimeAdapter, configuredRuntimeOptions.data) : undefined;
  const missingSkills = runtimeAdapterChanged || !configuredRuntimeOptions.isSuccess || !skillIds
    ? []
    : missingSkillIds(configuredRuntimeOptions.data, skillIds);
  const personaChanged = configurationReady && personaPrompt !== savedPersonaPrompt;
  const handoffSummaryChanged = configurationReady
    && Number(handoffSummaryTokens) !== (savedConfiguration?.handoffSummaryTokens ?? 4_000);
  const recentContextTokensChanged = configurationReady
    && Number(recentContextTokens) !== (savedConfiguration?.recentContextTokens ?? 8_000);
  const recentContextMessagesChanged = configurationReady
    && Number(recentContextMessages) !== (savedConfiguration?.recentContextMessages ?? 50);
  const contextLimitsValid = Number.isSafeInteger(Number(handoffSummaryTokens))
    && Number(handoffSummaryTokens) >= 0 && Number(handoffSummaryTokens) <= 8_000
    && Number.isSafeInteger(Number(recentContextTokens))
    && Number(recentContextTokens) >= 1_000 && Number(recentContextTokens) <= 16_000
    && Number.isSafeInteger(Number(recentContextMessages))
    && Number(recentContextMessages) >= 1 && Number(recentContextMessages) <= 100;
  const modelChanged = configurationReady
    && (selectedProvider !== (savedConfiguration?.modelProvider ?? "")
      || selectedModelKey !== savedModelKey);
  const reasoningChanged = configurationReady
    && reasoningLevel !== (savedConfiguration?.reasoningLevel ?? "");
  const providers = [...new Set([
    ...(runtimeOptions.data?.models.filter((model) => model.enabled).map((model) => model.provider) ?? []),
    ...(savedConfiguration?.modelProvider ? [savedConfiguration.modelProvider] : []),
  ])].sort();
  const selectedModel = runtimeOptions.data?.models.find(
    (model) => model.provider === selectedProvider
      && JSON.stringify([model.provider, model.id]) === selectedModelKey,
  );
  // modelKey retains the selected ID even when Runtime discovery is unavailable.
  const selectedModelId = selectedModelKey ? (JSON.parse(selectedModelKey) as [string, string])[1] : undefined;
  const defaultModel = runtimeOptions.data?.defaultModel;
  const defaultModelName = runtimeOptions.data?.models.find(
    (model) => model.provider === defaultModel?.provider && model.id === defaultModel?.id,
  )?.name ?? defaultModel?.id;
  useEffect(() => {
    const options = runtimeOptions.data;
    if (!options) return;
    const configuredModel = !runtimeAdapterChanged && savedConfiguration?.modelProvider
      && savedConfiguration.modelId
      ? { provider: savedConfiguration.modelProvider, id: savedConfiguration.modelId }
      : undefined;
    const initialModel = initialLaunchModel(options, configuredModel);
    if (!selectedProvider && initialModel) setSelectedProvider(initialModel.provider);
    if (!selectedModelKey && initialModel) setSelectedModelKey(modelKey(initialModel));
    if (!reasoningLevel) {
      setReasoningLevel((!runtimeAdapterChanged ? savedConfiguration?.reasoningLevel : undefined)
        ?? initialLaunchReasoning(options, initialModel)
        ?? "");
    }
  }, [reasoningLevel, runtimeAdapterChanged, runtimeOptions.data, savedConfiguration, selectedModelKey, selectedProvider]);
  const hasUpdate = configurationReady && Boolean(
    runtimeAdapterChanged || modelChanged || reasoningChanged || personaChanged || statusChanged || skillsChanged
      || handoffSummaryChanged || recentContextTokensChanged || recentContextMessagesChanged,
  ) && contextLimitsValid;
  const modelPolicyMutation = useMutation({
    mutationFn: () => localControl.updateAgentRuntimeModelPolicy(workspaceId, agent.identityId, {
      enabledModels: configuredRuntimeOptions.data?.models
        .filter((model) => enabledModelKeys?.includes(modelKey(model)))
        .map(({ provider, id }) => ({ provider, id })) ?? [],
    }),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.agentRuntimeOptions(workspaceId, agent.identityId), next);
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[0] === "workspace"
          && queryKey[1] === workspaceId
          && ((queryKey[2] === "agent"
            && queryKey.at(-1) === "runtime-options"
            && queryKey[3] !== agent.identityId)
            || (queryKey[2] === "runtime" && queryKey.at(-1) === "options")),
      });
    },
  });
  const mutation = useMutation({
    retry: false,
    mutationFn: async ({ input, restore }: { input: UpdateLocalWorkspaceAgentConfigurationInput; restore?: boolean }) => {
      if (restore) {
        // The editor and discovery rows can be cached independently or edited in another tab.
        const current = await localControl.getWorkspaceAgentConfiguration(workspaceId, agent.identityId);
        if (current.runtimeAdapter !== runtimeAdapter || JSON.stringify(current.skillIds) !== JSON.stringify(savedSkillIds)) {
          throw new Error("The saved harness or skill selection changed. Reload the agent before restoring defaults.");
        }
      }
      return localControl.updateWorkspaceAgentConfiguration(workspaceId, agent.identityId, input);
    },
    onSuccess: async (next) => {
      queryClient.setQueryData(queryKeys.workspaceConfiguration(workspaceId), next);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agentRuntimeOptions(workspaceId, agent.identityId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAgentConfiguration(workspaceId, agent.identityId) }),
      ]);
      setSkillIds(undefined);
      if (next.agents.find((candidate) => candidate.identityId === agent.identityId)?.runtimeConfigured) {
        onConfigurationSaved?.();
      }
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!hasUpdate || mutation.isPending) return;
    const input: UpdateLocalWorkspaceAgentConfigurationInput = {};
    if (runtimeAdapterChanged) input.runtimeAdapter = runtimeAdapter.trim() || null;
    if (modelChanged) {
      input.modelProvider = selectedModel?.provider ?? null;
      input.modelId = selectedModel?.id ?? null;
    }
    if (reasoningChanged) {
      input.reasoningLevel = (reasoningLevel
        || null) as UpdateLocalWorkspaceAgentConfigurationInput["reasoningLevel"];
    }
    if (personaChanged) input.personaPrompt = personaPrompt.trim() ? personaPrompt : null;
    if (handoffSummaryChanged) input.handoffSummaryTokens = Number(handoffSummaryTokens);
    if (recentContextTokensChanged) input.recentContextTokens = Number(recentContextTokens);
    if (recentContextMessagesChanged) input.recentContextMessages = Number(recentContextMessages);
    if (runtimeAdapterChanged && runtimeAdapter.trim() && replacementRuntimeOptions.data) {
      const replacementSkillIds = launchSkillIds(runtimeAdapter.trim(), replacementRuntimeOptions.data, skillIds);
      if (replacementSkillIds) input.skillIds = replacementSkillIds;
    } else if (skillsChanged) {
      input.skillIds = skillIds === null ? null : launchSkillIds(runtimeAdapter.trim(), configuredRuntimeOptions.data!, skillIds) ?? null;
    }
    if (statusChanged || agent.status === "unconfigured") input.status = status;
    mutation.mutate({ input });
  };

  return (
    <form className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4" onSubmit={submit}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Private launch profile</h3>
          <p className="mt-1 text-[11px] leading-5 text-[var(--muted)]">
            Visible only in authenticated local control. Changes apply to new sessions.
          </p>
        </div>
        <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] uppercase tracking-wide text-[var(--muted)]">{agent.status}</span>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
        <div><dt className="text-[var(--muted)]">Model</dt><dd className="mt-0.5 break-words">{configurationReady ? selectedModel?.name ?? selectedModelId ?? defaultModelName ?? "Adapter default" : agentConfiguration.isError ? "Unavailable" : "Loading…"}</dd></div>
        <div><dt className="text-[var(--muted)]">Effort</dt><dd className="mt-0.5">{configurationReady ? effortLabel((reasoningLevel || runtimeOptions.data?.defaultReasoningLevel) as LocalReasoningLevel | undefined) : agentConfiguration.isError ? "Unavailable" : "Loading…"}</dd></div>
        <div><dt className="text-[var(--muted)]">Skills for new sessions</dt><dd className="mt-0.5">{agent.skillsConfigured ? `${agent.selectedSkillCount} selected` : "Adapter defaults"}</dd></div>
        <div><dt className="text-[var(--muted)]">Agent instructions</dt><dd className="mt-0.5">{agent.personaConfigured ? "Configured" : "Not configured"}</dd></div>
      </dl>
      {missingSkills.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[var(--danger)]">
          <p>{missingSkillsMessage(savedConfiguration?.runtimeAdapter ?? agent.runtimeAdapter ?? "", missingSkills)}</p>
          {reset ? <button type="button" className="button-primary"
            disabled={mutation.isPending || configuredRuntimeOptions.isFetching || agentConfiguration.isFetching}
            onClick={() => mutation.mutate({ input: { skillIds: reset.skillIds }, restore: true })}
          >{reset.label}</button> : null}
          <button
            type="button"
            disabled={mutation.isPending}
            className="button-secondary"
            onClick={() => setSkillIds(skillIds!.filter((id) => !missingSkills.includes(id)))}
          >
            Remove from selection
          </button>
        </div>
      ) : null}
      {mutation.isSuccess && mutation.variables.restore && !runtimeAdapterChanged && !skillsChanged
        && agentConfiguration.isSuccess && JSON.stringify(savedConfiguration?.skillIds ?? null) === JSON.stringify(mutation.variables.input.skillIds)
        && !missingSkills.length && assignedConversations.length > 0 ? (
        <nav aria-label="Session recovery" className="mt-3 flex flex-wrap gap-2">
          {assignedConversations.map(({ id, name }) => <Link key={id} className="button-secondary"
            to="/app/workspaces/$workspaceId/conversations/$conversationId" params={{ workspaceId, conversationId: id }}
            hash={`review-session-${agent.identityId}`}>Review session in #{name}</Link>)}
        </nav>
      ) : null}
      <div className="mt-4 flex gap-1 border-b border-[var(--border)]" role="tablist" aria-label="Launch profile settings">
        {(["general", "skills", "runtime"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            tabIndex={activeTab === tab ? 0 : -1}
            onClick={() => setActiveTab(tab)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const tabs = ["general", "skills", "runtime"] as const;
              const offset = event.key === "ArrowRight" ? 1 : tabs.length - 1;
              const nextIndex = (tabs.indexOf(tab) + offset) % tabs.length;
              setActiveTab(tabs[nextIndex]!);
              (event.currentTarget.parentElement?.children[nextIndex] as HTMLElement | undefined)?.focus();
            }}
            className={`border-b-2 px-3 py-2 text-xs font-medium capitalize ${activeTab === tab
              ? "border-[var(--accent)] text-[var(--text)]"
              : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"}`}
          >
            {tab}
          </button>
        ))}
      </div>
      {agentConfiguration.error ? (
        <p className="mt-3 text-xs text-[var(--danger)]">Saved launch configuration could not be loaded.</p>
      ) : null}
      {activeTab === "general" ? (
        <div className="mt-4" role="tabpanel">
          <label className="block text-xs font-medium">
            Configuration status
            <select value={status} onChange={(event) => setStatus(event.target.value as "active" | "disabled")} className="settings-input mt-1.5 max-w-xs">
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </select>
          </label>
          <label className="mt-3 block text-xs font-medium">
            Agent instructions
            <textarea value={personaPrompt} onChange={(event) => setPersonaPrompt(event.target.value)} rows={7} placeholder="Private responsibilities, behavior, and working style" className="settings-input mt-1.5 resize-y leading-5" disabled={agent.configured && !configurationReady} />
            {savedConfiguration?.instructions.source === "managed_reference" && !personaPrompt ? (
              <span className="mt-1 block text-[10px] text-[var(--muted)]">Instructions are managed by a private reference. Enter text to replace them.</span>
            ) : null}
          </label>
          <fieldset className="mt-4">
            <legend className="text-xs font-medium">Fresh-session context</legend>
            <p className="mt-1 text-[10px] leading-4 text-[var(--muted)]">A replacement creates a temporary handoff from public Conversation history; it is not stored as memory. Recent context is sent with each future turn.</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium">Handoff tokens
                <input type="number" min={0} max={8000} step={1} value={handoffSummaryTokens} onChange={(event) => setHandoffSummaryTokens(event.target.value)} className="settings-input mt-1.5" />
              </label>
              <label className="block text-xs font-medium">Recent context tokens
                <input type="number" min={1000} max={16000} step={1} value={recentContextTokens} onChange={(event) => setRecentContextTokens(event.target.value)} className="settings-input mt-1.5" />
              </label>
              <label className="block text-xs font-medium">Recent messages
                <input type="number" min={1} max={100} step={1} value={recentContextMessages} onChange={(event) => setRecentContextMessages(event.target.value)} className="settings-input mt-1.5" />
              </label>
            </div>
            {!contextLimitsValid ? <p className="mt-1 text-[10px] text-[var(--danger)]">Use 0–8,000 handoff tokens, 1,000–16,000 recent-context tokens, and 1–100 messages.</p> : null}
          </fieldset>
        </div>
      ) : null}
      {activeTab === "runtime" ? <div role="tabpanel">
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium">
          Harness
          <HarnessSelect
            value={runtimeAdapter}
            onChange={(nextAdapter) => {
              setRuntimeAdapter(nextAdapter);
              if (!nextAdapter.trim()
                || nextAdapter.trim() === (savedConfiguration?.runtimeAdapter ?? "")) {
                setSelectedProvider(savedConfiguration?.modelProvider ?? "");
                setSelectedModelKey(savedModelKey);
                setReasoningLevel(savedConfiguration?.reasoningLevel ?? "");
              } else {
                setSelectedProvider("");
                setSelectedModelKey("");
                setReasoningLevel("");
              }
              setSkillIds(undefined);
            }}
            disabled={mutation.isPending || (agent.configured && !configurationReady)}
          />
        </label>
        <label className="block text-xs font-medium">
          Provider
          <select
            value={selectedProvider}
            onChange={(event) => {
              const provider = event.target.value;
              const nextModel = runtimeOptions.data
                ? initialLaunchModelForProvider(runtimeOptions.data, provider)
                : undefined;
              setSelectedProvider(provider);
              setSelectedModelKey(nextModel ? modelKey(nextModel) : "");
              setReasoningLevel(runtimeOptions.data
                ? initialLaunchReasoning(runtimeOptions.data, nextModel) ?? ""
                : "");
            }}
            className="settings-input mt-1.5"
            disabled={!runtimeOptions.data}
          >
            {providers.map((provider) => <option key={provider} value={provider}>{provider}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium">
          Model
          <select
            value={selectedModelKey}
            onChange={(event) => {
              const value = event.target.value;
              setSelectedModelKey(value);
              const model = runtimeOptions.data?.models.find(
                (candidate) => JSON.stringify([candidate.provider, candidate.id]) === value,
              );
              if (model && !model.reasoning) setReasoningLevel("off");
            }}
            className="settings-input mt-1.5"
            disabled={!selectedProvider || !runtimeOptions.data}
          >
            {runtimeOptions.data?.models.filter((model) => model.provider === selectedProvider
              && (model.enabled || modelKey(model) === savedModelKey)).map((model) => (
              <option key={`${model.provider}/${model.id}`} value={modelKey(model)}>
                {model.name}{model.enabled ? "" : " (currently disabled)"}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium">
          Reasoning
          <select value={reasoningLevel} onChange={(event) => setReasoningLevel(event.target.value)} className="settings-input mt-1.5" disabled={!runtimeOptions.data}>
            {runtimeOptions.data?.reasoningLevels.map((level) => <option key={level} value={level}>{level}</option>)}
          </select>
        </label>
      </div>
        {runtimeOptions.isPending ? <p className="mt-2 text-[10px] text-[var(--muted)]">Discovering harness providers and models…</p> : null}
        {runtimeOptions.error ? <p className="mt-2 text-[10px] text-[var(--danger)]">{harnessDiscoveryMessage(runtimeOptions.error, "Harness discovery unavailable.")}</p> : null}
      </div> : null}
      {activeTab === "skills" ? (
        <div className="mt-4" role="tabpanel">
        {claude && configurationReady ? (
          <label className="mb-2 flex items-center gap-2 text-xs">
            <input type="checkbox" checked={skillIds === null}
              disabled={mutation.isPending || (skillIds === null && savedSkillIds === null && !runtimeOptions.data)}
              onChange={(event) => setSkillIds(event.target.checked ? null : savedSkillIds ?? availableSkillIds)} />
            Use Claude Code defaults
          </label>
        ) : null}
        {runtimeOptions.data?.skills.length ? (
        <fieldset>
          <legend className="text-xs font-medium">Skills configured for new sessions</legend>
          <p className="mb-2 text-[11px] text-[var(--muted)]">Available in this session: Not verified</p>
          <p className="mt-1 text-[10px] text-[var(--muted)]">Changes apply when starting fresh.</p>
          <div className="mt-2 grid max-h-48 gap-1 overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--panel)] p-2 sm:grid-cols-2">
            {runtimeOptions.data.skills.map((skill) => (
              <label key={skill.id} className="flex items-start gap-2 rounded px-2 py-1.5 text-xs hover:bg-[var(--hover)]">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  disabled={mutation.isPending}
                  checked={skillIds?.includes(skill.id) ?? true}
                  onChange={(event) => {
                    const selected = skillIds ?? availableSkillIds;
                    setSkillIds(event.target.checked
                      ? [...new Set([...selected, skill.id])]
                      : selected.filter((id) => id !== skill.id));
                  }}
                />
                <span><span className="block font-medium">{skill.name}</span><span className="block text-[10px] leading-4 text-[var(--muted)]">{skill.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        ) : runtimeOptions.isPending || runtimeOptions.error ? null : <p className="text-xs text-[var(--muted)]">No skills were discovered for this harness.</p>}
        {runtimeOptions.isPending ? <p className="mt-1.5 text-[10px] text-[var(--muted)]">Discovering configured harness skills…</p> : null}
        {runtimeOptions.error ? <p className="mt-1.5 text-[10px] text-[var(--danger)]">{harnessDiscoveryMessage(runtimeOptions.error, "Harness skill discovery unavailable.")}</p> : null}
        </div>
      ) : null}
      {activeTab === "runtime" && configuredRuntimeOptions.data ? (
        <details className="mt-3 rounded-md border border-[var(--border)] bg-[var(--panel)] p-3">
          <summary className="cursor-pointer text-xs font-medium">Manage available provider models</summary>
          <p className="mt-2 text-[10px] leading-4 text-[var(--muted)]">
            This harness-scoped allowlist applies to every Workspace agent using the same harness. Provider credentials remain managed by the harness.
          </p>
          <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
            {configuredRuntimeOptions.data.models.map((model) => {
              const key = modelKey(model);
              return (
                <label key={key} className="flex items-start gap-2 rounded px-2 py-1.5 text-xs hover:bg-[var(--hover)]">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    aria-label={`Enable ${model.name}`}
                    checked={enabledModelKeys?.includes(key) ?? false}
                    onChange={(event) => setEnabledModelKeys((current) => event.target.checked
                      ? [...new Set([...(current ?? []), key])]
                      : (current ?? []).filter((candidate) => candidate !== key))}
                  />
                  <span><span className="block">{model.name}</span><span className="font-mono text-[10px] text-[var(--muted)]">{model.provider}/{model.id}</span></span>
                </label>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-end gap-2">
            {modelPolicyMutation.error ? <ErrorNotice className="mr-auto" onDismiss={modelPolicyMutation.reset}>{modelPolicyMutation.error.message}</ErrorNotice> : null}
            {modelPolicyMutation.isSuccess && !modelPolicyChanged ? <span className="mr-auto text-xs text-[var(--success)]">Model access saved</span> : null}
            <button type="button" className="button-secondary" disabled={!modelPolicyChanged || modelPolicyMutation.isPending} onClick={() => modelPolicyMutation.mutate()}>
              Save available models
            </button>
          </div>
        </details>
      ) : null}
      <p className="mt-3 text-[10px] leading-4 text-[var(--muted)]">
        Changes apply only when starting or explicitly replacing a session.
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {mutation.error ? <ErrorNotice className="mr-auto" onDismiss={mutation.reset}>{mutation.error.message}</ErrorNotice> : null}
        {mutation.isSuccess ? <span className="mr-auto inline-flex items-center gap-1 text-xs text-[var(--success)]"><Check className="h-3 w-3" /> Launch profile saved</span> : null}
        <button className="button-primary" type="submit" disabled={!hasUpdate || mutation.isPending}>
          {mutation.isPending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
          Save launch profile
        </button>
      </div>
    </form>
  );
}

function useAgentManagementData(workspaceId: string) {
  const workspace = useQuery({ queryKey: queryKeys.workspace(workspaceId), queryFn: () => conversations.getWorkspace(workspaceId) });
  const session = useQuery({ queryKey: queryKeys.localCurrentSession(), queryFn: () => localControl.currentSession(), retry: false });
  const configuration = useQuery({
    queryKey: queryKeys.workspaceConfiguration(workspaceId),
    queryFn: () => localControl.getWorkspaceConfiguration(workspaceId),
    enabled: session.isSuccess,
    retry: false,
  });
  const members = useQuery({ queryKey: queryKeys.workspaceMembers(workspaceId), queryFn: () => conversations.listWorkspaceMembers(workspaceId) });
  const identities = useQuery({ queryKey: queryKeys.identities(), queryFn: () => conversations.listIdentities() });
  const workspaceConversations = useQuery({ queryKey: queryKeys.workspaceConversations(workspaceId), queryFn: () => conversations.listWorkspaceConversations(workspaceId) });
  const identitiesById = useMemo(() => new Map((identities.data ?? []).map((identity) => [identity.id, identity])), [identities.data]);
  const agentConfigs = useMemo(() => new Map((configuration.data?.agents ?? []).map((agent) => [agent.identityId, agent])), [configuration.data]);
  const agents = (members.data ?? []).flatMap((member) => {
    const identity = identitiesById.get(member.identityId);
    const config = agentConfigs.get(member.identityId);
    return identity && config && (identity.type === "agent" || identity.type === "service")
      ? [{ identity, member, config }]
      : [];
  });
  return {
    workspace,
    session,
    configuration,
    members,
    identities,
    workspaceConversations,
    agents,
    error: workspace.error ?? session.error ?? configuration.error ?? members.error ?? identities.error ?? workspaceConversations.error,
    pending: workspace.isPending || session.isPending || members.isPending || identities.isPending
      || workspaceConversations.isPending || (session.isSuccess && configuration.isPending),
  };
}

function AgentPageError({ error }: { error: unknown }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="empty-state max-w-lg">
        <AlertCircle className="h-5 w-5 text-[var(--danger)]" />
        <h1 className="font-semibold">Unable to open agent management</h1>
        <p>{error instanceof Error ? error.message : "Workspace agent configuration is unavailable."}</p>
      </div>
    </div>
  );
}

function AddAgentLink({ workspaceId }: { workspaceId: string }) {
  return (
    <Link to="/app/workspaces/$workspaceId/agents/new" params={{ workspaceId }} className="button-secondary">
      <Plus className="h-3.5 w-3.5" /> Add agent
    </Link>
  );
}

export function AgentManagementPage() {
  const { workspaceId } = useParams({ from: "/app/workspaces/$workspaceId/agents" });
  const navigate = useNavigate();
  const data = useAgentManagementData(workspaceId);
  if (data.pending) return <div className="grid h-full place-items-center text-sm text-[var(--muted)]">Loading Workspace agents…</div>;
  if (data.error || !data.workspace.data || !data.session.data || !data.configuration.data) return <AgentPageError error={data.error} />;

  return <WorkspaceSettingsLayout>
    <section aria-label="Workspace agents" className="space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Workspace agents</h2><AddAgentLink workspaceId={workspaceId} /></div>
      <p className="text-xs text-[var(--muted)]">Model and effort are launch settings for new sessions. Existing sessions may differ.</p>
      <div className="overflow-hidden rounded-md border border-[var(--border)]">
        <table aria-label="Agents" className="w-full table-fixed text-sm">
          <colgroup><col className="w-[28%]" /><col /><col className="w-24" /><col className="hidden lg:table-column" /><col className="w-14" /></colgroup>
          <thead className="bg-[var(--panel)] text-left text-xs text-[var(--muted)]"><tr><th scope="col" className="px-3 py-2 font-medium">Name</th><th scope="col" className="px-3 py-2 font-medium">Model</th><th scope="col" className="px-3 py-2 font-medium">Effort</th><th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">Description</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data.agents.map(({ identity, member, config }) => {
            const name = identity.displayName ?? `@${member.mentionHandle}`;
            return <tr key={identity.id} className="border-t border-[var(--border)] align-top">
              <td className="break-words px-3 py-3 font-medium">{name}<div className="mt-1 break-words font-mono text-xs font-normal text-[var(--muted)]">@{member.mentionHandle}</div></td>
              <td className="break-words px-3 py-3 text-[var(--muted)]" title={config.model ? `${config.model.provider}/${config.model.id}` : undefined}>{config.configured ? config.model?.id ?? "Adapter default" : "Not configured"}</td>
              <td className="break-words px-3 py-3 text-[var(--muted)]">{config.configured ? effortLabel(config.reasoningLevel) : "Not configured"}</td>
              <td className="hidden break-words px-3 py-3 text-[var(--muted)] lg:table-cell">{member.profileOverride ?? identity.publicProfile ?? member.roleLabel ?? identity.type}</td>
              <td className="px-2 py-2"><DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="icon-button inline-flex" aria-label={`Agent actions for ${name}`}><EllipsisVertical className="h-4 w-4" aria-hidden="true" /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => void navigate({ to: "/app/workspaces/$workspaceId/agents/$agentId", params: { workspaceId, agentId: identity.id } })}>Edit</DropdownMenuItem></DropdownMenuContent>
              </DropdownMenu></td>
            </tr>;
          })}</tbody>
        </table>
        {!data.agents.length ? <p className="p-5 text-sm text-[var(--muted)]">No agents belong to this Workspace yet.</p> : null}
      </div>
    </section>
  </WorkspaceSettingsLayout>;
}

export function AgentCreatePage() {
  const { workspaceId } = useParams({ from: "/app/workspaces/$workspaceId/agents/new" });
  const navigate = useNavigate();
  const { showToast } = useAppToast();
  const [source, setSource] = useState<"new" | "account">("new");
  const data = useAgentManagementData(workspaceId);
  if (data.pending) return <div className="grid h-full place-items-center text-sm text-[var(--muted)]">Loading agent editor…</div>;
  if (!data.workspace.data || !data.session.data || !data.configuration.data
    || (data.error instanceof LocalControlClientError && [401, 403].includes(data.error.status))) return <AgentPageError error={data.error} />;

  return (
    <WorkspaceSettingsLayout>
      <div className="space-y-5">
          <Link to="/app/workspaces/$workspaceId/agents" params={{ workspaceId }} className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] hover:text-[var(--text)]"><ArrowLeft className="h-3.5 w-3.5" /> All agents</Link>
          <article className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 md:p-5">
            <div>
              <h2 className="text-lg font-semibold">New Workspace agent</h2>
              <p className="mt-1 text-sm leading-6 text-[var(--muted)]">Configure the agent using the same settings available after creation.</p>
            </div>
            {data.error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{data.error.message}</p> : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={source === "new" ? "button-primary" : "button-secondary"} aria-pressed={source === "new"} onClick={() => setSource("new")}>New agent</button>
              <button type="button" className={source === "account" ? "button-primary" : "button-secondary"} aria-pressed={source === "account"} onClick={() => setSource("account")}>Add from account agents</button>
            </div>
            <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4">
              {source === "account" ? <AddAccountAgentForm key={data.session.data.identityId} workspaceId={workspaceId} actorIdentityId={data.session.data.identityId} existingMembers={data.members.data ?? []} onCreated={identity => {
                void navigate({ to: "/app/workspaces/$workspaceId/agents/$agentId", params: { workspaceId, agentId: identity.id } });
              }} /> : <AddWorkspaceParticipantForm
                workspaceId={workspaceId}
                existingMembers={data.members.data ?? []}
                mode="agent"
                onCreated={(identity, _member, configurationWarning) => {
                  if (configurationWarning) {
                    rememberConfigurationWarning(optionalLocalStorage, identity.id, configurationWarning);
                    void navigate({
                      to: "/app/workspaces/$workspaceId/agents/$agentId",
                      params: { workspaceId, agentId: identity.id },
                    });
                    return;
                  }
                  void navigate({
                    to: "/app/workspaces/$workspaceId/agents",
                    params: { workspaceId },
                  });
                  showToast({
                    message: `Agent “${identity.displayName ?? identity.id}” created`,
                    actionLabel: "Edit agent",
                    onAction: () => void navigate({
                      to: "/app/workspaces/$workspaceId/agents/$agentId",
                      params: { workspaceId, agentId: identity.id },
                    }),
                  });
                }}
              />}
            </div>
            <div className="mt-4 flex justify-end"><Link to="/app/workspaces/$workspaceId/agents" params={{ workspaceId }} className="button-secondary">Cancel</Link></div>
          </article>
      </div>
    </WorkspaceSettingsLayout>
  );
}

export function AgentDetailPage() {
  const { workspaceId, agentId } = useParams({ from: "/app/workspaces/$workspaceId/agents/$agentId" });
  const [configurationWarning, setConfigurationWarning] = useState(() => readConfigurationWarning(optionalLocalStorage, agentId));
  const data = useAgentManagementData(workspaceId);
  if (data.pending || (!data.agents.some(({ identity }) => identity.id === agentId) && data.configuration.isFetching)) {
    return <div className="grid h-full place-items-center text-sm text-[var(--muted)]">Loading agent…</div>;
  }
  if (!data.workspace.data || !data.session.data || !data.configuration.data
    || (data.error instanceof LocalControlClientError && [401, 403].includes(data.error.status))) return <AgentPageError error={data.error} />;
  const agent = data.agents.find(({ identity }) => identity.id === agentId);
  if (!agent) return <AgentPageError error={new Error("Agent does not belong to this Workspace.")} />;
  const assignedConversations = (data.workspaceConversations.data ?? []).filter((conversation) =>
    conversation.participants.some((participant) => participant.id === agent.identity.id));

  return (
    <WorkspaceSettingsLayout>
      <div className="space-y-5">
          <Link to="/app/workspaces/$workspaceId/agents" params={{ workspaceId }} className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] hover:text-[var(--text)]"><ArrowLeft className="h-3.5 w-3.5" /> All agents</Link>
          <article className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 md:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="avatar shrink-0">{(agent.identity.displayName ?? agent.member.mentionHandle).slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">{agent.identity.displayName ?? `@${agent.member.mentionHandle}`}</h2>
                  <p className="truncate font-mono text-[11px] text-[var(--muted)]">@{agent.member.mentionHandle} · {agent.identity.type} · {agent.member.status}</p>
                </div>
              </div>
            </div>
            <details className="mt-3 text-xs text-[var(--muted)]">
              <summary className="cursor-pointer">Conversations ({assignedConversations.length})</summary>
              {assignedConversations.length ? <ul className="mt-2 space-y-1">{assignedConversations.map(conversation => <li key={conversation.id}><Link to="/app/workspaces/$workspaceId/conversations/$conversationId" params={{ workspaceId, conversationId: conversation.id }} className="hover:text-[var(--text)]">#{conversation.name}</Link></li>)}</ul> : <p className="mt-2">Not assigned to a Conversation</p>}
            </details>
            {configurationWarning ? (
              <div className="mt-4 rounded-lg border border-[var(--warning)]/40 bg-[var(--bg)] p-3 text-sm text-[var(--warning)]" role="alert">
                Agent created, but its launch profile needs attention: {configurationWarning}
              </div>
            ) : null}
            {data.error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{data.error.message}</p> : null}
            <AgentIdentityForm workspaceId={workspaceId} actorIdentityId={data.session.data.identityId} identity={agent.identity} member={agent.member} />
            {agent.identity.type === "agent" ? <AgentChannelsApproval workspaceId={workspaceId} actorIdentityId={data.session.data.identityId} member={agent.member} /> : null}
            <AgentLaunchProfileForm
              key={`${workspaceId}:${agentId}`}
              assignedConversations={assignedConversations}
              workspaceId={workspaceId}
              agent={agent.config}
              onConfigurationSaved={() => {
                clearConfigurationWarning(optionalLocalStorage, agentId);
                setConfigurationWarning(null);
              }}
            />
            {agent.config.configured ? <WorkspaceAgentSkills key={`${data.session.data.identityId}:${agentId}`} workspaceId={workspaceId} agentId={agentId} actorIdentityId={data.session.data.identityId} /> : null}
          </article>
      </div>
    </WorkspaceSettingsLayout>
  );
}
