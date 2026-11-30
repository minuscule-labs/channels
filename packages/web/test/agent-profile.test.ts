import { describe, expect, it } from "vitest";
import { agentProfileLabel, effortLabel } from "../src/lib/agent-profile";

describe("compact agent profiles", () => {
  it("distinguishes observed choices from launch settings and never fills live gaps from saved values", () => {
    const profile = { identityId: "agent", capturedAt: new Date().toISOString(), saved: { model: { provider: "test", id: "future" }, reasoningLevel: "high" as const } };
    expect(agentProfileLabel(profile)).toBe("Launch: future · High effort");
    expect(agentProfileLabel({ ...profile, running: { model: { status: "verified", provider: "test", id: "actual" }, reasoning: { status: "not_verified" } } })).toBe("Observed: actual · Effort unverified");
    expect(agentProfileLabel({ ...profile, running: { model: { status: "not_verified" }, reasoning: { status: "verified", level: "off" } } })).toBe("Observed: Model unverified · Off effort");
  });
  it("uses model and effort only in mention suggestions", () => {
    const profile = { identityId: "agent", capturedAt: "now", saved: { model: { provider: "test", id: "future" }, reasoningLevel: "high" as const } };
    expect(agentProfileLabel(profile, "mention")).toBe("future • High");
    expect(agentProfileLabel({ ...profile, running: { model: { status: "verified", provider: "test", id: "actual" }, reasoning: { status: "verified", level: "low" } } }, "mention")).toBe("actual • Low");
    expect(agentProfileLabel({ ...profile, running: { model: { status: "verified", provider: "test", id: "actual" }, reasoning: { status: "not_verified" } } }, "mention")).toBe("actual • Effort unverified");
    expect(agentProfileLabel({ identityId: "agent", capturedAt: "now", saved: {} }, "mention")).toBe("Default model • Default effort");
    expect(agentProfileLabel(undefined, "mention")).toBe("Model & effort unavailable");
  });
  it("distinguishes defaults from unavailable data", () => {
    expect(agentProfileLabel(undefined)).toBe("Model & effort unavailable");
    expect(agentProfileLabel({ identityId: "agent", capturedAt: "now" })).toBe("Model & effort unavailable");
    expect(agentProfileLabel({ identityId: "agent", capturedAt: "now", saved: {} })).toBe("Launch: Default model · Default effort");
    expect(effortLabel("xhigh")).toBe("Extra high");
    expect(effortLabel()).toBe("Adapter default");
  });
});
