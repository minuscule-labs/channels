import type { LocalAgentProfileSummary, LocalReasoningLevel } from "@minu/channels-control/contracts";

export function effortLabel(level?: LocalReasoningLevel): string {
  return level ? ({ off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" }[level]) : "Adapter default";
}

/** Never fill gaps in an observed profile with future launch settings. */
export function agentProfileLabel(profile: Partial<LocalAgentProfileSummary> | undefined, presentation: "summary" | "mention" = "summary"): string {
  if (!profile) return "Model & effort unavailable";
  if (profile.running) {
    const model = profile.running.model.status === "verified" ? profile.running.model.id : "Model unverified";
    const effort = profile.running.reasoning.status === "verified" ? `${effortLabel(profile.running.reasoning.level)} effort` : "Effort unverified";
    if (presentation === "mention") return `${model} • ${profile.running.reasoning.status === "verified" ? effortLabel(profile.running.reasoning.level) : "Effort unverified"}`;
    return `Observed: ${model} · ${effort}`;
  }
  if (!profile.saved) return "Model & effort unavailable";
  if (presentation === "mention") return `${profile.saved.model?.id ?? "Default model"} • ${profile.saved.reasoningLevel ? effortLabel(profile.saved.reasoningLevel) : "Default effort"}`;
  return `Launch: ${profile.saved.model?.id ?? "Default model"} · ${profile.saved.reasoningLevel ? `${effortLabel(profile.saved.reasoningLevel)} effort` : "Default effort"}`;
}
