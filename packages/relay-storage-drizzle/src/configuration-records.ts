import type { LocalWorkspaceConfig, WorkspaceAgentConfig, RuntimeModelRef } from "@minu/channels-relay";
import type * as schema from "./schema.ts";
export function workspaceConfig(row: typeof schema.localWorkspaceConfigs.$inferSelect): LocalWorkspaceConfig {
  let runtimeModelPolicies: Record<string, RuntimeModelRef[]> | undefined;
  if (row.runtimeModelPolicies) {
    const parsed: unknown = JSON.parse(row.runtimeModelPolicies);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Stored Runtime model policies are invalid");
    }
    runtimeModelPolicies = parsed as Record<string, RuntimeModelRef[]>;
  }
  return {
    ...row,
    notesFolderId: row.notesFolderId ?? undefined,
    idleSleepTimeoutMs: row.idleSleepTimeoutMs ?? undefined,
    turnTimeoutMs: row.turnTimeoutMs ?? undefined,
    runtimeModelPolicies,
  };
}

export function agentConfig(row: typeof schema.workspaceAgentConfigs.$inferSelect): WorkspaceAgentConfig {
  const parsedSkillIds: unknown = row.skillIds ? JSON.parse(row.skillIds) : undefined;
  if (parsedSkillIds !== undefined && (!Array.isArray(parsedSkillIds)
    || parsedSkillIds.some((id) => typeof id !== "string"))) {
    throw new Error("Stored agent skill ids are invalid");
  }
  return {
    ...row,
    personaRef: row.personaRef ?? undefined,
    personaPrompt: row.personaPrompt ?? undefined,
    runtimeAdapter: row.runtimeAdapter ?? undefined,
    modelProvider: row.modelProvider ?? undefined,
    modelId: row.modelId ?? undefined,
    reasoningLevel: row.reasoningLevel ?? undefined,
    skillIds: parsedSkillIds as string[] | undefined,
    accountSkills: row.accountSkills ?? undefined,
    workspaceSkillIds: row.workspaceSkillIds ?? undefined,
    handoffSummaryTokens: row.handoffSummaryTokens ?? undefined,
    recentContextTokens: row.recentContextTokens ?? undefined,
    recentContextMessages: row.recentContextMessages ?? undefined,
  };
}

