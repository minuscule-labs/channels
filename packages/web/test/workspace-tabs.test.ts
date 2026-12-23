import type { ConversationMetadata } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import { addTabs, dismissTab, matchesOwner, recentTabs, restoreWorkspaceTabs, saveWorkspaceTabs, showTab, workspaceTabsKey,
  type ConversationTab, type ToolTab, type WorkspaceTabs } from "../src/lib/workspace-tabs";
import type { ThreadWorkTab } from "../src/lib/work-surfaces";

const chat = (id: string): ConversationTab => ({ kind: "conversation", conversationId: id, id: `conversation:${id}`, title: "Private name" });
const parent = chat("parent");
const other = chat("other");
const thread: ThreadWorkTab = { kind: "thread", id: "thread:reply", threadId: "reply", parentConversationId: "parent", title: "Private root" };
const terminal: ToolTab = { kind: "terminal", id: "terminal:pty", sessionId: "pty", conversationId: "parent", title: "Terminal 1" };
const start = showTab({ tabs: [] }, parent);

describe("workspace navigation", () => {
  it("opens each target once, with no split until requested", () => {
    const work = showTab(showTab(start, thread), parent);
    expect(work).toEqual({ tabs: [parent, thread], activeId: parent.id, recentIds: [parent.id, thread.id] });
    expect(addTabs(work, [thread, thread])).toEqual(work);
    expect(showTab(work, parent, parent.id).split).toBeUndefined();
  });

  it("orders the menu by focus across panes and tools without moving the strip or promoting background pins", () => {
    const split = showTab(showTab(start, thread), terminal, thread.id);
    const left = addTabs(showTab(split, thread), [other]);
    expect(left.tabs).toEqual([parent, thread, terminal, other]);
    expect(recentTabs(left)).toEqual([thread, terminal, parent, other]);
    const right = showTab(left, terminal);
    expect(right.tabs).toEqual(left.tabs);
    expect(recentTabs(right)).toEqual([terminal, thread, parent, other]);
    expect(recentTabs(dismissTab(right, terminal.id))).toEqual([thread, parent, other]);
    expect(dismissTab(right, parent.id).recentIds).toEqual([terminal.id, thread.id]);
  });

  it("repairs a stale saved parent when a live link resolves without moving either pane", () => {
    const stale = { ...thread, parentConversationId: "wrong" };
    const restored = showTab(start, stale, parent.id);
    const linked = showTab(restored, thread);
    expect(linked.tabs).toEqual([parent, thread]);
    expect(linked.split).toEqual([parent.id, thread.id]);
    expect(addTabs(linked, [stale])).toEqual(linked);
    expect(restored.tabs[1]).toEqual(stale);
  });

  it("keeps pane positions stable on focus, replaces the chosen slot and never adds a third", () => {
    const split = showTab(start, thread, parent.id);
    const left = showTab(split, parent);
    expect(left.split).toEqual([parent.id, thread.id]);
    const next = showTab(left, other);
    expect(next.split).toEqual([other.id, thread.id]);
    expect(showTab(next, terminal, thread.id).split).toEqual([terminal.id, thread.id]);
    expect(showTab(next, terminal, other.id).split).toEqual([other.id, terminal.id]);
  });

  it("prefers the visible peer on close, then the thread parent or a neighboring tab", () => {
    const split = showTab(showTab(start, other), thread, other.id);
    expect(dismissTab(split, parent.id).split).toEqual(split.split);
    expect(dismissTab(split, other.id)).toMatchObject({ activeId: thread.id, split: undefined });
    expect(dismissTab(split, thread.id)).toMatchObject({ activeId: other.id, split: undefined });
    expect(dismissTab({ ...split, split: undefined }, thread.id).activeId).toBe(parent.id);
    expect(dismissTab(start, parent.id).activeId).toBeUndefined();
  });
});

describe("workspace tab storage", () => {
  it("restores focus history using only valid open IDs and falls back to strip order for older sessions", () => {
    const state = showTab(showTab(showTab(start, thread), other), parent);
    const saved = JSON.parse(saveWorkspaceTabs(state));
    const ids = (value: unknown) => recentTabs(restoreWorkspaceTabs(JSON.stringify(value), "crew.localhost", true)).map(tab => tab.id);
    expect(ids(saved)).toEqual([parent.id, other.id, thread.id]);
    expect(ids({ ...saved, recentIds: [null, "foreign", other.id, other.id] })).toEqual([parent.id, other.id, thread.id]);
    expect(ids({ ...saved, recentIds: undefined, activeId: other.id })).toEqual([other.id, parent.id, thread.id]);
  });

  it("isolates people and workspaces and saves no conversation names or root text", () => {
    expect(new Set([workspaceTabsKey("w", "me"), workspaceTabsKey("w", "you"), workspaceTabsKey("x", "me")]).size).toBe(3);
    const raw = saveWorkspaceTabs(showTab(start, thread, parent.id));
    expect(raw).not.toContain("Private");
    const restored = restoreWorkspaceTabs(raw, "crew.localhost", true);
    expect(restored.split).toEqual([parent.id, thread.id]);
    expect(restored.activeId).toBe(thread.id);
    const value = { id: "reply", workspaceId: "w", thread: { parentConversationId: "parent" } } as ConversationMetadata;
    expect(matchesOwner(thread, "w", value)).toBe(true);
    expect(matchesOwner(thread, "x", value)).toBe(false);
    expect(matchesOwner({ ...thread, parentConversationId: "other" }, "w", value)).toBe(false);
    expect(matchesOwner(terminal, "w", value)).toBe(false);
  });

  it("rejects malformed references, forged tool IDs, unsafe URLs and missing split peers", () => {
    const tabs = [parent, parent, chat("a/b"), { ...thread, parentConversationId: "reply" },
      { ...terminal, id: "terminal:other" }, { ...terminal, conversationId: "../other" },
      { kind: "preview", id: "preview:one", title: "Preview", input: "draft", url: "javascript:alert(0)", conversationId: "parent" }];
    const raw = JSON.stringify({ tabs, activeId: parent.id, split: [parent.id, terminal.id] });
    const restored = restoreWorkspaceTabs(raw, "crew.localhost", true);
    expect(restored.tabs.map(tab => tab.id)).toEqual([parent.id, "preview:one"]);
    expect(restored.tabs[1]).toMatchObject({ url: undefined, input: "draft" });
    expect(restored.split).toBeUndefined();
    expect(restoreWorkspaceTabs("bad", "crew.localhost", true).tabs).toEqual([]);
  });

  it("drops local tools and invalid pairs in hosted mode", () => {
    const raw = saveWorkspaceTabs(showTab(start, terminal, parent.id));
    expect(restoreWorkspaceTabs(raw, "crew.localhost", true).tabs[1]).toEqual(terminal);
    expect(restoreWorkspaceTabs(raw, "crew.example", false)).toMatchObject({ tabs: [{ id: parent.id }], activeId: undefined, split: undefined });
  });

  it("retains tools and the visible pair when bounding restoration", () => {
    let state: WorkspaceTabs = showTab(showTab(start, terminal), thread, parent.id);
    state = addTabs(state, Array.from({ length: 40 }, (_, index) => chat(String(index))));
    const restored = restoreWorkspaceTabs(saveWorkspaceTabs(state), "crew.localhost", true);
    expect(restored.tabs.length).toBeLessThan(state.tabs.length);
    expect(restored.split).toEqual([parent.id, thread.id]);
    expect(restored.tabs).toContainEqual(terminal);
  });
});
