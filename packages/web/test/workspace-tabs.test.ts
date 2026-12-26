import type { ConversationMetadata } from "@minu/channels-core/types";
import { describe, expect, it } from "vitest";
import { importConversationTabs, layoutHome, layoutKey, layoutState } from "../src/lib/conversation-layouts";
import { addTabs, combinePanes, dismissTab, matchesOwner, moveTab, paneTabs, recentTabs, restoreWorkspaceTabs, saveWorkspaceTabs, showTab, workspaceTabsKey,
  type ConversationTab, type ToolTab, type WorkspaceTabs } from "../src/lib/workspace-tabs";
import type { ThreadWorkTab } from "../src/lib/work-surfaces";

const chat = (id: string): ConversationTab => ({ kind: "conversation", conversationId: id, id: `conversation:${id}`, title: "Private name" });
const parent = chat("parent");
const other = chat("other");
const thread: ThreadWorkTab = { kind: "thread", id: "thread:reply", threadId: "reply", parentConversationId: "parent", title: "Private root" };
const terminal: ToolTab = { kind: "terminal", id: "terminal:pty", sessionId: "pty", conversationId: "parent", title: "Terminal 1" };
const start = showTab({ tabs: [] }, parent);

describe("conversation layouts", () => {
  it("scopes saved tabs and the history entry to their person and workspace", () => {
    const state = layoutState("w", "me", "parent");
    expect(layoutHome(state, "w", "me")).toBe("parent");
    expect(layoutHome(state, "w", "you")).toBeUndefined();
    expect(layoutHome(state, "elsewhere", "me")).toBeUndefined();
    expect(layoutHome(layoutState("w", "me", "../bad"), "w", "me")).toBeUndefined();
    const keys = [layoutKey("w", "me", "parent"), layoutKey("w", "me", "other"),
      layoutKey("w", "you", "parent"), layoutKey("elsewhere", "me", "parent")];
    expect(new Set(keys).size).toBe(4);
  });

  it("migrates a workspace strip with its own threads, their tools and only intact splits", () => {
    const tool = { ...terminal, conversationId: thread.threadId };
    const shared = addTabs(showTab(start, thread, parent.id), [other, tool]);
    const own = importConversationTabs(shared, "parent");
    expect(own.tabs).toEqual([parent, thread, tool]);
    expect(own.split).toEqual([parent.id, thread.id]);
    expect(own.activeId).toBe(thread.id);
    expect(importConversationTabs(shared, "other")).toMatchObject({ tabs: [other], split: undefined, activeId: undefined });
    const mixed = showTab(shared, other, parent.id);
    expect(importConversationTabs(mixed, "parent").split).toBeUndefined();
    expect(importConversationTabs(mixed, "parent").recentIds).toEqual([thread.id, parent.id]);
  });
});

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

  it("selects the most recent sibling on close, collapsing only the empty group", () => {
    const split = showTab(showTab(start, other), thread, other.id);
    expect(dismissTab(split, parent.id).split).toEqual(split.split);
    expect(dismissTab(split, other.id)).toMatchObject({ activeId: thread.id, split: [parent.id, thread.id] });
    expect(dismissTab(split, thread.id)).toMatchObject({ activeId: other.id, split: undefined });
    expect(dismissTab({ ...split, split: undefined }, thread.id).activeId).toBe(parent.id);
    expect(dismissTab(start, parent.id).activeId).toBeUndefined();
  });

  it("switches inside the tab's own group, even when the other group has focus", () => {
    const split = showTab(showTab(start, thread, parent.id), terminal);
    const left = showTab(split, parent);
    expect(showTab(left, thread).split).toEqual([parent.id, thread.id]);
    expect(showTab(left, other, undefined, 1).split).toEqual([parent.id, other.id]);
    const zoom = { ...split, zoomed: true };
    expect(showTab(zoom, thread).zoomed).toBe(true);
    expect(showTab(zoom, parent).zoomed).toBeUndefined();
    expect(combinePanes(zoom)).toMatchObject({ split: undefined, zoomed: undefined, activeId: terminal.id });
  });

  it("reorders locally without focusing and moves across groups without losing either selection", () => {
    const split = showTab(showTab(start, thread, parent.id), terminal);
    const ordered = moveTab(split, terminal.id, 1, thread.id);
    expect(paneTabs(ordered, 1)).toEqual([terminal, thread]);
    expect(ordered.recentIds).toEqual(split.recentIds);
    const moved = moveTab(ordered, terminal.id, 0, parent.id);
    expect(moved.split).toEqual([terminal.id, thread.id]);
    expect(paneTabs(moved, 0)).toEqual([terminal, parent]);
    expect(moveTab(moved, thread.id, 0)).toMatchObject({ split: undefined, activeId: thread.id, tabs: [terminal, parent, thread] });
  });
});

describe("workspace tab storage", () => {
  it("restores grouped order and zoom, repairing missing, conflicting and stale group IDs", () => {
    const state = moveTab(showTab(showTab(start, thread, parent.id), terminal), terminal.id, 1, thread.id);
    const raw = saveWorkspaceTabs({ ...state, zoomed: true });
    const restored = restoreWorkspaceTabs(raw, "crew.localhost", true);
    expect(paneTabs(restored, 1).map(tab => tab.id)).toEqual([terminal.id, thread.id]);
    expect(restored.zoomed).toBe(true);
    for (const rightIds of [undefined, [parent.id, "foreign", null]]) {
      const legacy = restoreWorkspaceTabs(JSON.stringify({ ...JSON.parse(raw), rightIds }), "crew.localhost", true);
      expect(legacy.rightIds).toEqual([terminal.id]);
    }
  });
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
