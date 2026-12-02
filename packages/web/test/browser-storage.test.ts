import type { ConversationMetadata } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import {
  REMEMBERED_CONVERSATION_LIMIT,
  clearConfigurationWarning,
  knownConversationsKey,
  optionalStorage,
  parseKnownConversations,
  readConfigurationWarning,
  readKnownConversations,
  readStoredJson,
  rememberConfigurationWarning,
  rememberWorkspaceConversations,
  writeKnownConversations,
} from "../src/lib/browser-storage";
import { readSequence, readSound, writeReadSequence } from "../src/lib/conversation-notifications";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

const conversation = (id: string, workspaceId = "workspace-a"): ConversationMetadata => ({
  id, workspaceId, name: id, participants: [], rosterRevision: 1, createdAt: "2026-01-01T00:00:00.000Z",
});

describe("optional browser storage", () => {
  it("falls back to defaults when the storage getter or its operations throw", () => {
    const denied = optionalStorage(() => { throw new DOMException("denied", "SecurityError"); });
    expect(denied.getItem("key")).toBeNull();
    expect(denied.setItem("key", "value")).toBe(false);
    expect(denied.removeItem("key")).toBe(false);
    const quota = optionalStorage(() => ({
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
      removeItem: () => { throw new Error("blocked"); },
    }));
    expect(quota.getItem("key")).toBeNull();
    expect(quota.setItem("key", "value")).toBe(false);
    expect(quota.removeItem("key")).toBe(false);
    const missing = optionalStorage(() => undefined);
    expect(missing.getItem("key")).toBeNull();
    expect(missing.setItem("key", "value")).toBe(false);
    // Existing preference helpers keep their explicit defaults over denied storage.
    expect(readSound(denied, "identity")).toBe("off");
    expect(readSequence(denied, "identity", "conversation")).toBe(0);
    expect(() => writeReadSequence(quota, "identity", "conversation", 4)).not.toThrow();
  });

  it("reads and writes through to available storage unchanged", () => {
    const backing = memoryStorage();
    const storage = optionalStorage(() => backing);
    expect(storage.setItem("minu-channels:last-workspace", "workspace-a")).toBe(true);
    expect(backing.values.get("minu-channels:last-workspace")).toBe("workspace-a");
    expect(storage.getItem("minu-channels:last-workspace")).toBe("workspace-a");
    expect(storage.removeItem("minu-channels:last-workspace")).toBe(true);
    expect(storage.getItem("minu-channels:last-workspace")).toBeNull();
  });

  it("rejects malformed JSON and invalid cache shapes", () => {
    const backing = memoryStorage();
    const storage = optionalStorage(() => backing);
    const key = knownConversationsKey("identity");
    expect(key).toBe("minu-channels:known-conversations:identity"); // existing key name stays compatible
    for (const raw of ["{", "{}", "null", "42", "\"text\""]) {
      backing.values.set(key, raw);
      expect(readKnownConversations(storage, "identity")).toEqual([]);
    }
    backing.values.set(key, JSON.stringify([
      conversation("valid"), null, "text", { id: "partial", workspaceId: "workspace-a" },
      { ...conversation("bad-participants"), participants: {} }, { ...conversation(""), id: "" },
      { ...conversation("null-participant"), participants: [null] },
      { ...conversation("partial-participant"), participants: [{ id: "p" }] },
      { ...conversation("bad-handle"), participants: [{ id: "p", type: "agent", handle: 7 }] },
      { ...conversation("good-participant"), participants: [{ id: "p", type: "agent", handle: "builder" }] },
      { ...conversation("valid"), name: "duplicate keeps the later copy" },
    ]));
    expect(readKnownConversations(storage, "identity")).toEqual([
      { ...conversation("valid"), name: "duplicate keeps the later copy" },
      { ...conversation("good-participant"), participants: [{ id: "p", type: "agent", handle: "builder" }] },
    ]);
    expect(readStoredJson(storage, "absent", () => 1, 0)).toBe(0);
    expect(parseKnownConversations(Array.from({ length: REMEMBERED_CONVERSATION_LIMIT + 5 }, (_, index) => conversation(`c${index}`))))
      .toHaveLength(REMEMBERED_CONVERSATION_LIMIT);
  });

  it("keeps the selected Workspace's list first and prunes the oldest other-Workspace entries, never exceeding the cap", () => {
    const older = [conversation("old-b1", "workspace-b"), conversation("old-c1", "workspace-c"), conversation("stale-a", "workspace-a"), conversation("old-b2", "workspace-b")];
    const latest = [conversation("a1"), conversation("a2")];
    expect(rememberWorkspaceConversations(older, "workspace-a", latest).map(({ id }) => id))
      .toEqual(["old-b1", "old-c1", "old-b2", "a1", "a2"]); // stale selected-Workspace entries are replaced
    expect(rememberWorkspaceConversations(older, "workspace-a", latest, 4).map(({ id }) => id))
      .toEqual(["old-c1", "old-b2", "a1", "a2"]);
    expect(rememberWorkspaceConversations(older, "workspace-a", [...latest, conversation("a3")], 2).map(({ id }) => id))
      .toEqual(["a1", "a2"]); // an oversized selected list is capped in server order
    const huge = Array.from({ length: REMEMBERED_CONVERSATION_LIMIT + 1 }, (_, index) => conversation(`a${index}`));
    const remembered = rememberWorkspaceConversations(older, "workspace-a", huge);
    expect(remembered).toHaveLength(REMEMBERED_CONVERSATION_LIMIT);
    expect(remembered[0]!.id).toBe("a0");
    expect(remembered.some(({ workspaceId }) => workspaceId !== "workspace-a")).toBe(false);
    const moved = rememberWorkspaceConversations([conversation("moved", "workspace-b")], "workspace-a", [conversation("moved")]);
    expect(moved).toEqual([conversation("moved")]);
  });

  it("keeps a configuration warning visible when storage rejects it, and clears both copies", () => {
    const memory = new Map<string, string>();
    const denied = optionalStorage(() => { throw new DOMException("denied", "SecurityError"); });
    expect(rememberConfigurationWarning(denied, "agent", "Launch profile invalid", memory)).toBe(false);
    expect(readConfigurationWarning(denied, "agent", memory)).toBe("Launch profile invalid");
    clearConfigurationWarning(denied, "agent", memory);
    expect(readConfigurationWarning(denied, "agent", memory)).toBeNull();

    const backing = memoryStorage();
    const storage = optionalStorage(() => backing);
    expect(rememberConfigurationWarning(storage, "agent", "Persisted warning", new Map())).toBe(true);
    expect(backing.values.get("minu-channels:agent-configuration-warning:agent")).toBe("Persisted warning"); // key unchanged
    expect(readConfigurationWarning(storage, "agent", new Map())).toBe("Persisted warning"); // survives a reload
    clearConfigurationWarning(storage, "agent", new Map());
    expect(backing.values.has("minu-channels:agent-configuration-warning:agent")).toBe(false);
  });

  it("reports a failed cache write without throwing", () => {
    const full = optionalStorage(() => ({ getItem: () => null, setItem: () => { throw new DOMException("full", "QuotaExceededError"); }, removeItem: () => undefined }));
    expect(writeKnownConversations(full, "identity", [conversation("a1")])).toBe(false);
  });
});
