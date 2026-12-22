import { describe, expect, it, vi } from "vitest";
import { changeThreadPin, decodeThreadPins, MAX_PINNED_THREADS, readThreadPins, subscribeThreadPins, threadPinsKey, writeThreadPin } from "../src/lib/thread-tab-pins";
import * as hostedScope from "../src/lib/hosted-scope";
import { closeWorkTab, mergePinnedThreadTabs, openWorkTab, restoreWorkTabs, type ThreadWorkTab, type WorkTabsState } from "../src/lib/work-surfaces";
import { conversationThreadSearch } from "../src/lib/thread-selection";

const thread = (id: string): ThreadWorkTab => ({ kind: "thread", id: `thread:${id}`, threadId: id, parentConversationId: "parent", title: `Title ${id}` });

describe("thread work tabs", () => {
  it("deduplicates threads, switches beside tools, and closes without altering other references", () => {
    const first = thread("one"), second = thread("two");
    let state = openWorkTab(openWorkTab({ tabs: [] }, first), { kind: "terminal", id: "terminal:pty", sessionId: "pty", title: "Terminal" });
    state = openWorkTab(openWorkTab(state, second), { ...first, id: "alternate-id" });
    expect(state.tabs).toHaveLength(3); expect(state.activeId).toBe(first.id);
    const closed = closeWorkTab(state, first.id);
    expect(closed.tabs).toEqual(state.tabs.slice(1)); expect(closed.activeId).toBe("terminal:pty");
  });
  it("restores canonical references with fresh titles and rejects corrupt stored targets", () => {
    const state = restoreWorkTabs(JSON.stringify({ tabs: [thread("valid"), { ...thread("bad"), threadId: "../outside" },
      { ...thread("parent"), title: "STALE PRIVATE TITLE" }, { ...thread("third"), parentConversationId: null }], activeId: "thread:valid" }), "crew.localhost");
    expect(state).toEqual({ tabs: [{ ...thread("valid"), title: "Thread" }], activeId: "thread:valid" });
  });
  it("restores bounded pins across contexts while preserving tools and excluding the main thread itself", () => {
    const tool = { kind: "browser" as const, id: "browser:one", sessionId: "browser-one", title: "Browser" };
    const state: WorkTabsState = { tabs: [tool, thread("existing")], activeId: tool.id };
    const merged = mergePinnedThreadTabs(state, [thread("pinned"), thread("main")], "main");
    expect(merged.tabs.map(tab => tab.id)).toEqual(["thread:pinned", tool.id, "thread:existing"]);
    expect(merged.activeId).toBe(tool.id);
    const full: WorkTabsState = { tabs: Array.from({ length: 12 }, (_, index) => ({ ...tool, id: `browser:${index}`, sessionId: String(index) })) };
    expect(mergePinnedThreadTabs(full, [thread("pin")], "main").tabs).toHaveLength(12);
  });
});

describe("workspace/user pin preferences", () => {
  it("persists references rather than titles/content, validates input and limits duplicates", () => {
    const pins = decodeThreadPins(JSON.stringify([{ ...thread("one"), title: "private cached title", body: "not stored" }, thread("one"), { ...thread("bad"), parentConversationId: "bad/path" }]));
    expect(pins).toEqual([{ ...thread("one"), title: "Thread" }]);
    expect(decodeThreadPins("broken")).toEqual([]);
    expect(decodeThreadPins('"wrong shape"')).toEqual([]);
    expect(decodeThreadPins(JSON.stringify(Array.from({ length: 100 }, (_, index) => thread(`t${index}`))))).toHaveLength(MAX_PINNED_THREADS);
  });
  it("unpins independently and keeps a bounded list", () => {
    const pins = Array.from({ length: MAX_PINNED_THREADS }, (_, index) => thread(`t${index}`));
    expect(changeThreadPin(pins, thread("new"), true)).toEqual(pins);
    expect(changeThreadPin(pins, pins[0], true)).toEqual(pins);
    expect(changeThreadPin(pins, pins[0], false)).toEqual(pins.slice(1));
    expect(changeThreadPin([], thread("one"), true)).toEqual([{ ...thread("one"), title: "Thread" }]);
  });
  it("isolates humans and workspaces and remains usable without browser storage", () => {
    const key = threadPinsKey("workspace", "owner");
    expect(writeThreadPin(key, thread("memory"), true)).toBe(false);
    expect(readThreadPins(key).map(pin => pin.threadId)).toEqual(["memory"]);
    expect(readThreadPins(threadPinsKey("other", "owner"))).toEqual([]);
    expect(readThreadPins(threadPinsKey("workspace", "other"))).toEqual([]);
    writeThreadPin(key, thread("memory"), false);
  });
  it("accepts sibling-tab storage events only for the current authority namespace", () => {
    const target = new EventTarget(), key = threadPinsKey("hosted-workspace", "hosted-human");
    vi.stubGlobal("window", target);
    const scope = vi.spyOn(hostedScope, "privateStorageKey").mockImplementation(key => `current-authority:${key}`);
    const updates: ThreadWorkTab[][] = [], unsubscribe = subscribeThreadPins(key, pins => updates.push(pins));
    const publish = (key: string | null, newValue: string | null) => target.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
    try {
      const value = JSON.stringify([thread("shared")]);
      publish(`other-authority:${key}`, value); publish(key, value);
      expect(updates).toEqual([]);
      publish(`current-authority:${key}`, value);
      expect(updates.at(-1)?.map(pin => pin.threadId)).toEqual(["shared"]);
      publish(null, null); expect(updates.at(-1)).toEqual([]);
    } finally { unsubscribe(); scope.mockRestore(); vi.unstubAllGlobals(); }
  });
});

it("thread-tab route hints remain explicit and reject invalid identifiers", () => {
  expect(conversationThreadSearch({ threadTabId: "thread_123", threadId: null })).toEqual({ threadId: null, threadTabId: "thread_123" });
  for (const threadTabId of [null, 123, "", "bad/path"]) expect(() => conversationThreadSearch({ threadTabId })).toThrow("Invalid thread tab link");
  expect(conversationThreadSearch({})).toEqual({});
});
