import { describe, expect, it } from "vitest";
import { destinationHash, landingConversation, landingWorkspace, readDestination, sharedDestination } from "../src/lib/hosted-navigation";

const workspaces = [{ id: "first" }, { id: "second" }];
const conversations = [{ id: "general" }, { id: "saved" }, { id: "linked" }];
const target = { workspaceId: "second", conversationId: "linked", sequence: 12 };

describe("hosted sign-in destinations", () => {
  it("resumes an authorized conversation and gives an invitation precedence over workspace history", () => {
    expect(landingWorkspace(workspaces, "second")).toBe("second");
    expect(landingWorkspace(workspaces, "first", { workspaceId: "second" })).toBe("second");
    expect(landingConversation("second", conversations, "saved")?.params.conversationId).toBe("saved");
    expect(landingConversation("second", conversations, "saved", target)).toEqual({
      params: { workspaceId: "second", conversationId: "linked" }, hash: "message-12", search: {},
    });
  });
  it("ignores stale, removed and wrong-workspace destinations including any message or thread selection", () => {
    expect(landingWorkspace(workspaces, "gone", { workspaceId: "other" })).toBe("first");
    expect(landingWorkspace([], "second", target)).toBeUndefined();
    expect(landingConversation("first", conversations, "saved", target)).toEqual({
      params: { workspaceId: "first", conversationId: "saved" }, hash: "", search: {},
    });
    expect(landingConversation("second", conversations.slice(0, 1), "gone", { ...target, threadId: "private" })).toEqual({
      params: { workspaceId: "second", conversationId: "general" }, hash: "", search: {},
    });
    expect(landingConversation("second", [], "saved", target)).toBeUndefined();
  });
  it("keeps compact, legacy, message, and thread links through the sign-in round trip", () => {
    const id = "a".repeat(32);
    const compact = new URL("https://crew.test/workspaces/" + id + "/conversations/" + id + "#message-4");
    expect(readDestination(destinationHash(sharedDestination(compact)))).toMatchObject({
      workspaceId: "workspace_" + id, conversationId: "conversation_" + id, sequence: 4,
    });
    const legacy = new URL("https://crew.test/app/workspaces/second/channels/linked?threadId=thread_a&threadMessage=12");
    const passed = readDestination(destinationHash(sharedDestination(legacy)));
    expect(landingConversation("second", conversations, "saved", passed)?.search).toEqual({ threadId: "thread_a", threadMessage: 12 });
  });
  it("does not forward raw redirect URLs, proofs, native routes, or arbitrary query data", () => {
    for (const path of ["/team/invite#invite=secret", "/workspaces/x/conversations/new", "/workspaces/x/agents", "/workspaces/x/conversations/a%2Fb"]) {
      expect(sharedDestination(new URL("https://crew.test" + path))).toBeUndefined();
    }
    expect(readDestination("#workspace=//elsewhere.test")).toBeUndefined();
    const url = new URL("https://crew.test/workspaces/x/conversations/y?next=https://elsewhere.test&threadId=bad%2Fvalue#setup=secret");
    expect(destinationHash(sharedDestination(url))).toBe("#workspace=x&conversation=y");
  });
});
