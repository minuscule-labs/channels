import { describe, expect, it } from "vitest";
import { clampSideWidth, conversationSplitKey, decodeSplitRatio, sidePaneWidth } from "../src/lib/conversation-split";

describe("conversation split preferences", () => {
  it("uses an overlay below the content threshold and a bounded default split above it", () => {
    expect(sidePaneWidth(899)).toBeUndefined();
    expect(sidePaneWidth(Number.NaN)).toBeUndefined();
    expect(sidePaneWidth(900)).toBe(500);
    expect(sidePaneWidth(1200)).toBe(720);
    expect(sidePaneWidth(2400)).toBe(768);
  });
  it("keeps both panes usable when a saved ratio meets a narrower or wider container", () => {
    expect(sidePaneWidth(1000, 0.9)).toBe(600);
    expect(sidePaneWidth(1000, 0.1)).toBe(360);
    expect(sidePaneWidth(1600, 0.7)).toBe(1120);
    expect(clampSideWidth(1200, -100)).toBe(360);
    expect(clampSideWidth(1200, 5000)).toBe(800);
  });
  it("rejects corrupt preferences instead of allowing non-finite or collapsed panes", () => {
    for (const raw of [null, "", " ", "NaN", "Infinity", "0", "1", "-1", "broken"]) expect(decodeSplitRatio(raw)).toBeUndefined();
    expect(decodeSplitRatio("0.6")).toBe(0.6);
  });
  it("scopes the preference to the human and workspace", () => {
    expect(conversationSplitKey("one", "owner")).not.toBe(conversationSplitKey("two", "owner"));
    expect(conversationSplitKey("one", "owner")).not.toBe(conversationSplitKey("one", "other"));
  });
});
