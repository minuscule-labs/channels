import { describe, expect, it } from "vitest";
import type { Participant } from "@minu/channels-core/types";
import { workspaceMentionHandles } from "../src/lib/hosted-mentions";
import { messageRecipients } from "../src/lib/recipient-selection";

const member = (identityId: string, mentionHandle: string) => ({ identityId, mentionHandle });
const account = (identityId: string, accountName?: string) => ({ identityId, accountName });
const members = [
  member("first", "u_" + "a".repeat(24)),
  member("second", "u_" + "b".repeat(24)),
  member("agent", "agent_builder"),
];

describe("hosted human mentions", () => {
  it("delivers to the selected username when display names match", () => {
    const handles = workspaceMentionHandles(members, [account("second", "david-k"), account("first", "david")]);
    const roster: Participant[] = ["first", "second"].map(id => ({ id, handle: handles.get(id), type: "human", displayName: "David" }));
    expect(messageRecipients("@DAVID-K hi", roster, "")).toEqual({ targets: ["second"], invalid: [] });
    expect(messageRecipients("@david hi", roster, "")).toEqual({ targets: ["first"], invalid: [] });
  });

  it("keeps broadcasts and agent handles distinct from matching account names", () => {
    const handles = workspaceMentionHandles(members, [account("first", "channel"), account("second", "agent_builder")]);
    const roster: Participant[] = [
      { id: "first", type: "human", handle: handles.get("first") },
      { id: "second", type: "human", handle: handles.get("second") },
      { id: "agent", type: "agent", handle: "agent_builder" },
    ];
    expect(handles.get("first")).toBe("_channel");
    expect(handles.get("second")).toBe("_agent_builder");
    expect(messageRecipients("@channel @agent_builder", roster, "").targets).toEqual(["@conversation", "agent"]);
    expect(messageRecipients("@" + handles.get("first") + " @" + handles.get("second"), roster, "").targets).toEqual(["first", "second"]);
  });

  it("does not infer missing usernames or replace custom handles", () => {
    expect(workspaceMentionHandles([...members, member("other", "custom")],
      [account("first"), account("other", "different"), account("outside", "unknown")]).size).toBe(0);
  });
});
