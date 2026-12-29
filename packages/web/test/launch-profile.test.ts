import { describe, expect, it } from "vitest";
import type { LocalRuntimeOptions } from "@minu/channels-control/contracts";
import {
  CHANNELS_PREFERRED_MODEL,
  CHANNELS_PREFERRED_REASONING,
  initialLaunchModel,
  initialLaunchModelForProvider,
  initialLaunchReasoning,
  missingSkillIds,
  missingSkillsMessage,
  skillSelectionChanged,
} from "../src/lib/launch-profile";

const options: LocalRuntimeOptions = {
  protocolVersion: 25,
  workspaceId: "workspace-test",
  models: [
    { provider: "opencode-go", id: "glm", name: "GLM", reasoning: true, enabled: true },
    { provider: "openai-codex", id: "gpt-5.6-sol", name: "GPT-5.6 Sol", reasoning: true, enabled: true },
  ],
  reasoningLevels: ["off", "low", "medium", "high"],
  modelPolicyConfigured: false,
  skills: [],
  defaultModel: { provider: "opencode-go", id: "glm" },
  defaultReasoningLevel: "high",
};

describe("Conversations launch preferences", () => {
  it("preselects codex Sol with medium reasoning ahead of Runtime defaults", () => {
    expect(CHANNELS_PREFERRED_MODEL).toEqual({ provider: "openai-codex", id: "gpt-5.6-sol" });
    expect(CHANNELS_PREFERRED_REASONING).toBe("medium");
    const model = initialLaunchModel(options);
    expect(model?.id).toBe("gpt-5.6-sol");
    expect(initialLaunchReasoning(options, model)).toBe("medium");
    expect(initialLaunchModelForProvider(options, "openai-codex")?.id).toBe("gpt-5.6-sol");
  });

  it("preserves explicit selections and uses off for non-reasoning models", () => {
    const configured = initialLaunchModel(options, { provider: "opencode-go", id: "glm" });
    expect(configured?.id).toBe("glm");
    expect(initialLaunchReasoning(options, { reasoning: false })).toBe("off");
  });
});

describe("skill selection intent", () => {
  it("distinguishes defaults from every fixed list regardless of discovery", () => {
    for (const explicit of [[], ["a"], ["a", "b"], ["a", "gone"]]) {
      expect(skillSelectionChanged(null, explicit)).toBe(true);
      expect(skillSelectionChanged(explicit, null)).toBe(true);
      expect(skillSelectionChanged(explicit, undefined)).toBe(false);
      expect(skillSelectionChanged(explicit, [...explicit].reverse())).toBe(false);
    }
    expect(skillSelectionChanged(null, null)).toBe(false);
    expect(skillSelectionChanged(null, undefined)).toBe(false);
    expect(skillSelectionChanged(["a", "gone"], ["a"])).toBe(true);
    expect(skillSelectionChanged(["a"], ["b"])).toBe(true);
  });
});

describe("missing skills", () => {
  it("names the selected skills that are gone, without Codex identifiers", () => {
    const skills = [{ id: "skill:review", name: "review", description: "" }];
    expect(missingSkillIds({ skills }, ["skill:review"])).toEqual([]);
    expect(missingSkillIds({ skills }, ["skill:review", "skill:gone"])).toEqual(["skill:gone"]);
    expect(missingSkillsMessage(["skill:gone"])).toBe("Unavailable here (1): gone");
    expect(missingSkillsMessage(["gone", "deploy"])).toBe("Unavailable here (2): gone, deploy");
    expect(missingSkillsMessage([`codex-skill-${"a".repeat(64)}`])).toBe("Unavailable here (1)");
  });
});
