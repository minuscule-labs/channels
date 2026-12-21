import type {
  LocalReasoningLevel,
  LocalRuntimeModelOption,
  LocalRuntimeOptions,
} from "@minu/channels-control/contracts";

export const CHANNELS_PREFERRED_MODEL = {
  provider: "openai-codex",
  id: "gpt-5.6-sol",
} as const;

export const CHANNELS_PREFERRED_REASONING: LocalReasoningLevel = "medium";

export function initialLaunchModel(
  options: LocalRuntimeOptions,
  configured?: { provider: string; id: string },
): LocalRuntimeModelOption | undefined {
  const available = (selection: { provider: string; id: string } | undefined) => selection
    ? options.models.find((model) => model.enabled
      && model.provider === selection.provider
      && model.id === selection.id)
    : undefined;
  return available(configured)
    ?? available(CHANNELS_PREFERRED_MODEL)
    ?? available(options.defaultModel)
    ?? options.models.find((model) => model.enabled);
}

export function initialLaunchModelForProvider(
  options: LocalRuntimeOptions,
  provider: string,
): LocalRuntimeModelOption | undefined {
  const models = options.models.filter((model) => model.enabled && model.provider === provider);
  return models.find((model) => model.provider === CHANNELS_PREFERRED_MODEL.provider
      && model.id === CHANNELS_PREFERRED_MODEL.id)
    ?? models.find((model) => model.provider === options.defaultModel?.provider
      && model.id === options.defaultModel?.id)
    ?? models[0];
}

export function initialLaunchReasoning(
  options: LocalRuntimeOptions,
  model: Pick<LocalRuntimeModelOption, "reasoning"> | undefined,
): LocalReasoningLevel | undefined {
  if (model && !model.reasoning) return "off";
  if (options.reasoningLevels.includes(CHANNELS_PREFERRED_REASONING)) {
    return CHANNELS_PREFERRED_REASONING;
  }
  return options.defaultReasoningLevel ?? options.reasoningLevels[0];
}

/** A saved Codex list goes stale as its skills change, so an agent keeping every skill saves no list. Codex then uses its own current skills. */
export function launchSkillIds(
  runtimeAdapter: string,
  options: Pick<LocalRuntimeOptions, "skills">,
  selected: string[] | null,
): string[] | undefined {
  // Only an explicit defaults choice follows future Claude skills. Discovery can be partial.
  if (runtimeAdapter === "claude-code") return selected ?? undefined;
  const available = options.skills.map(({ id }) => id);
  if (selected === null || available.every((id) => selected.includes(id))) {
    return runtimeAdapter === "codex" ? undefined : selected ?? available;
  }
  return selected;
}

/** Match new-agent defaults, without guessing a policy for unknown adapters. */
export function skillReset(runtimeAdapter: string, options: Pick<LocalRuntimeOptions, "skills">) {
  const label = runtimeAdapter === "claude-code" ? "Restore Claude Code defaults"
    : runtimeAdapter === "codex" ? "Restore Codex defaults"
    : runtimeAdapter === "pi" && options.skills.length ? "Use all available Pi skills" : undefined;
  return label ? { label, skillIds: launchSkillIds(runtimeAdapter, options, null) ?? null } : undefined;
}

/** Selected skills this harness no longer reports for the Workspace source folder. */
export function missingSkillIds(options: Pick<LocalRuntimeOptions, "skills">, selected: readonly string[]): string[] {
  return selected.filter((id) => !options.skills.some((skill) => skill.id === id));
}

/** Pi leaves a missing skill out. Codex and Claude Code refuse, because one that loads late looks the same. */
export function missingSkillsMessage(runtimeAdapter: string, ids: readonly string[]): string {
  const names = ids.filter((id) => !/^codex-skill-[a-f0-9]{64}$/.test(id)).map((id) => id.replace(/^skill:/, ""));
  const one = ids.length === 1;
  if (runtimeAdapter === "claude-code") {
    return `Claude Code did not report ${ids.length} saved ${one ? "skill" : "skills"}${names.length ? `: ${names.join(", ")}` : ""}. Sessions may not start with this selection.`;
  }
  const found = `${ids.length} saved ${one ? "skill was" : "skills were"} not found in the Workspace source folder${names.length ? `: ${names.join(", ")}` : ""}.`;
  return runtimeAdapter === "pi"
    ? `${found} Sessions there start without ${one ? "it" : "them"}.`
    : `${found} Sessions may not start until ${one ? "it is" : "they are"} removed.`;
}
