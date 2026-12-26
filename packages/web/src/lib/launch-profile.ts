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

/** Never infer defaults from a possibly partial catalog, including an empty one. */
export function skillSelectionChanged(saved: string[] | null, draft: string[] | null | undefined): boolean {
  if (draft === undefined) return false;
  if (saved === null || draft === null) return saved !== draft;
  return saved.length !== draft.length || saved.some(id => !draft.includes(id));
}

/** Selected skills this harness no longer reports for the Workspace source folder. */
export function missingSkillIds(options: Pick<LocalRuntimeOptions, "skills">, selected: readonly string[]): string[] {
  return selected.filter((id) => !options.skills.some((skill) => skill.id === id));
}

export function missingSkillsMessage(ids: readonly string[]): string {
  const names = ids.filter((id) => !/^codex-skill-[a-f0-9]{64}$/.test(id)).map((id) => id.replace(/^skill:/, ""));
  return `Unavailable here (${ids.length})${names.length ? `: ${names.join(", ")}` : ""}`;
}
