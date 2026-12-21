import { describe, expect, it } from "vitest";
import type { LocalRuntimeOptions } from "@minu/channels-control/contracts";
import {
  CHANNELS_PREFERRED_MODEL,
  CHANNELS_PREFERRED_REASONING,
  initialLaunchModel,
  initialLaunchModelForProvider,
  initialLaunchReasoning,
  launchSkillIds,
  missingSkillIds,
  missingSkillsMessage,
  skillReset,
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

describe("launchSkillIds", () => {
  const skills = ["a", "b"].map((id) => ({ id, name: id, description: "" }));

  it("restores the configured harness policy without guessing for unknown harnesses", () => {
    expect(skillReset("claude-code", { skills: [] })).toEqual({ label: "Restore Claude Code defaults", skillIds: null });
    expect(skillReset("codex", { skills })).toEqual({ label: "Restore Codex defaults", skillIds: null });
    expect(skillReset("pi", { skills })?.skillIds).toEqual(["a", "b"]);
    expect(skillReset("pi", { skills: [] })).toBeUndefined();
    expect(skillReset("custom", { skills })).toBeUndefined();
  });

  it("saves no list for a Codex agent that keeps every skill", () => {
    expect(launchSkillIds("codex", { skills }, null)).toBeUndefined();
    expect(launchSkillIds("codex", { skills }, ["b", "a"])).toBeUndefined();
    expect(launchSkillIds("codex", { skills: [] }, null)).toBeUndefined();
  });

  it("saves exactly the chosen Codex skills, including none", () => {
    expect(launchSkillIds("codex", { skills }, ["a"])).toEqual(["a"]);
    expect(launchSkillIds("codex", { skills }, [])).toEqual([]);
  });

  it("uses Claude defaults only by intent, never by comparing against discovery", () => {
    const stale = ["a", "b", ...Array.from({ length: 15 }, (_, i) => `missing-${i}`)];
    for (const available of [skills, []]) {
      expect(launchSkillIds("claude-code", { skills: available }, null)).toBeUndefined();
      for (const explicit of [[], ["b"], ["a", "b"], stale]) {
        expect(launchSkillIds("claude-code", { skills: available }, explicit)).toEqual(explicit);
      }
    }
  });

  it("keeps saving the full list for Pi", () => {
    expect(launchSkillIds("pi", { skills }, null)).toEqual(["a", "b"]);
    expect(launchSkillIds("pi", { skills }, ["b"])).toEqual(["b"]);
  });
});

describe("missing skills", () => {
  it("names the selected skills that are gone, without Codex identifiers", () => {
    const skills = [{ id: "skill:review", name: "review", description: "" }];
    expect(missingSkillIds({ skills }, ["skill:review"])).toEqual([]);
    expect(missingSkillIds({ skills }, ["skill:review", "skill:gone"])).toEqual(["skill:gone"]);
    expect(missingSkillsMessage("pi", ["skill:gone"]))
      .toBe("1 saved skill was not found in the Workspace source folder: gone. Sessions there start without it.");
    expect(missingSkillsMessage("claude-code", ["gone", "deploy"]))
      .toBe("Claude Code did not report 2 saved skills: gone, deploy. Sessions may not start with this selection.");
    expect(missingSkillsMessage("codex", [`codex-skill-${"a".repeat(64)}`]))
      .toBe("1 saved skill was not found in the Workspace source folder. Sessions may not start until it is removed.");
  });
});
