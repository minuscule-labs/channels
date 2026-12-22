import type { ConversationMessage, ConversationMetadata } from "@minu/channels-core/types";
import { afterEach, describe, expect, test, vi } from "vitest";
import { desktopNotificationContent, desktopNotificationTarget, desktopPermission, listenForDesktopNotifications, readDesktopMode, wantsDesktopNotification, writeDesktopMode, writeDesktopPreviews } from "../src/lib/desktop-notifications";

const conversation: ConversationMetadata = {
  id: "conversation", workspaceId: "workspace", name: "test", rosterRevision: 1, createdAt: "2026-01-01",
  participants: [{ id: "agent", type: "agent", displayName: "Builder" } as ConversationMetadata["participants"][number]],
};
const message: ConversationMessage = { id: "message", conversationId: "conversation", sequence: 1, participantId: "agent", to: [], body: "Private message text", createdAt: "2026-01-01" };

function environment() {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const win = Object.assign(new EventTarget(), { isSecureContext: true, localStorage: storage, setInterval, clearInterval, focus: vi.fn() });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: vi.fn(() => false) });
  const banners: Array<{ title: string; options: NotificationOptions; onclick?: () => void; close: ReturnType<typeof vi.fn> }> = [];
  class Banner {
    static permission = "granted";
    close = vi.fn();
    constructor(public title: string, public options: NotificationOptions) { banners.push(this); }
  }
  let queue = Promise.resolve();
  const locks = { request: vi.fn((_name: string, callback: () => void) => {
    const pending = queue.then(callback);
    queue = pending.catch(() => undefined);
    return pending;
  }) };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", { locks });
  vi.stubGlobal("Notification", Banner);
  const live = (next = message, metadata = conversation) => win.dispatchEvent(new CustomEvent("minu-live-message", { detail: { message: next, conversation: metadata } }));
  return { values, storage, win, doc, banners, Banner, locks, live, flush: () => queue };
}
afterEach(() => vi.unstubAllGlobals());

describe("desktop notification policy", () => {
  test("defaults off, validates saved preferences, and isolates identities", () => {
    const { storage, values } = environment();
    expect(readDesktopMode(storage, "human")).toBe("off");
    writeDesktopMode("human", "mentions");
    expect(readDesktopMode(storage, "human")).toBe("mentions");
    expect(readDesktopMode(storage, "other")).toBe("off");
    values.set("minu-channels:desktop:human", "invalid");
    expect(readDesktopMode(storage, "human")).toBe("off");
    expect(readDesktopMode({ getItem: () => { throw Error("blocked"); } }, "human")).toBe("off");
  });

  test("filters own messages, mentions, agent replies, and ordinary peers", () => {
    expect(wantsDesktopNotification("off", "human", conversation, message)).toBe(false);
    expect(wantsDesktopNotification("all", "agent", conversation, message)).toBe(false);
    expect(wantsDesktopNotification("mentions", "human", conversation, message)).toBe(true);
    const peer = { ...message, participantId: "peer" };
    expect(wantsDesktopNotification("mentions", "human", conversation, peer)).toBe(false);
    expect(wantsDesktopNotification("mentions", "human", conversation, { ...peer, to: ["human"] })).toBe(true);
    expect(wantsDesktopNotification("all", "human", conversation, peer)).toBe(true);
  });

  test("keeps message text out of OS banners and identifies threads", () => {
    expect(desktopNotificationContent(conversation, message)).toEqual({ title: "Builder · #test", options: { body: "Agent reply", tag: "minu-channels:message" } });
    expect(desktopNotificationContent({ ...conversation, thread: { parentConversationId: "parent", rootMessageId: "root", context: [] } }, message).title).toBe("Builder · Thread");
    expect(desktopNotificationContent(conversation, { ...message, to: ["human"] }, { identityId: "human", workspaceName: "Project" }).options.body).toBe("Mentioned you · Project");
  });

  test("limits opt-in previews to a single line and keeps Unicode characters intact", () => {
    const content = (body: string) => desktopNotificationContent(conversation, { ...message, body }, { preview: true }).options.body;
    expect(content("  Tests passed.\n\n Ready?  ")).toBe("Tests passed. Ready?");
    expect(content("🧪".repeat(141))).toBe("🧪".repeat(139) + "…");
    expect(content("  ")).toBe("Agent reply");
  });
});

describe("desktop delivery", () => {
  test("only previews for an opted-in identity and rechecks the preference on delivery", async () => {
    const env = environment();
    writeDesktopMode("human", "all");
    writeDesktopPreviews("other", true);
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      env.live();
      await env.flush();
      writeDesktopPreviews("human", true);
      env.live({ ...message, id: "enabled" });
      await env.flush();
      env.live({ ...message, id: "queued" });
      writeDesktopPreviews("human", false);
      await env.flush();
      expect(env.banners.map(banner => banner.options.body)).toEqual(["Agent reply", message.body, "Agent reply"]);
    } finally { stop(); }
  });

  test("does not initialize delivery in an unsupported or insecure browser", () => {
    const env = environment();
    env.win.isSecureContext = false;
    const request = vi.fn();
    env.win.addEventListener("minu-conversation-view-request", request);
    const stop = listenForDesktopNotifications("human", vi.fn());
    stop();
    expect(request).not.toHaveBeenCalled();
    expect(env.locks.request).not.toHaveBeenCalled();
  });

  test("requests the mounted pane state instead of assuming the route is being read", async () => {
    const env = environment();
    env.doc.hasFocus.mockReturnValue(true);
    writeDesktopMode("human", "all");
    const requested = vi.fn(() => env.win.dispatchEvent(new CustomEvent("minu-conversation-view", {
      detail: { conversationId: conversation.id, nearEnd: true },
    })));
    env.win.addEventListener("minu-conversation-view-request", requested);
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      expect(requested).toHaveBeenCalledOnce();
      env.live(); await env.flush();
      expect(env.banners).toHaveLength(0);
    } finally { stop(); }
  });

  test("targets the exact reply in its parent Conversation and clears remembered thread selection for parent messages", () => {
    expect(desktopNotificationTarget(conversation, message)).toEqual({
      params: { workspaceId: "workspace", conversationId: "conversation" },
      search: { threadId: null, threadMessage: undefined }, hash: "message-1",
    });
    const thread = { ...conversation, id: "thread", thread: { parentConversationId: "parent", rootMessageId: "root", context: [{ ...message, id: "root", sequence: 7 }] } };
    expect(desktopNotificationTarget(thread, { ...message, sequence: 3 })).toEqual({
      params: { workspaceId: "workspace", conversationId: "parent" },
      search: { threadId: "thread", threadMessage: 3 }, hash: "message-7",
    });
  });

  test("refreshes pane visibility when a queued delivery claims its message", async () => {
    const env = environment();
    env.doc.hasFocus.mockReturnValue(true);
    writeDesktopMode("human", "all");
    let covered = false;
    env.win.addEventListener("minu-conversation-view-request", () => {
      env.win.dispatchEvent(new CustomEvent("minu-conversation-view", {
        detail: { conversationId: conversation.id, nearEnd: !covered },
      }));
    });
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      // Initial presence is visible; the pane is covered before the queued
      // callback runs. A cached true value must not discard this unread alert.
      env.live();
      covered = true;
      await env.flush();
      expect(env.banners).toHaveLength(1);
    } finally { stop(); }
  });

  test("deduplicates live listeners and opens the originating Conversation on click", async () => {
    const env = environment();
    writeDesktopMode("human", "mentions");
    const open = vi.fn();
    const stop = listenForDesktopNotifications("human", open);
    const stopPeer = listenForDesktopNotifications("human", open);
    try {
      env.live(); env.live();
      await env.flush();
      expect(env.banners).toHaveLength(1);
      env.banners[0].onclick!();
      expect(env.win.focus).toHaveBeenCalledOnce();
      expect(open).toHaveBeenCalledWith(conversation, message);
    } finally { stop(); stopPeer(); }
  });

  test("suppresses reading across tabs, clears closed threads, and rejects expired view leases", async () => {
    const env = environment();
    writeDesktopMode("human", "all");
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      env.values.set("minu-channels:desktop-viewing:human", JSON.stringify({ tabId: "peer", ids: [conversation.id], expires: Date.now() + 30_000 }));
      env.live(); await env.flush();
      expect(env.banners).toHaveLength(0);
      env.values.set("minu-channels:desktop-viewing:human", JSON.stringify({ ids: [conversation.id], expires: 0 }));
      env.live({ ...message, id: "expired" }); await env.flush();
      expect(env.banners).toHaveLength(1);
      env.doc.hasFocus.mockReturnValue(true);
      env.win.dispatchEvent(new CustomEvent("minu-conversation-view", { detail: { conversationId: "thread", nearEnd: true } }));
      env.live({ ...message, id: "read-thread" }, { ...conversation, id: "thread" }); await env.flush();
      expect(env.banners).toHaveLength(1);
      env.win.dispatchEvent(new CustomEvent("minu-conversation-view", { detail: { conversationId: "thread", nearEnd: false } }));
      env.live({ ...message, id: "closed-thread" }, { ...conversation, id: "thread" }); await env.flush();
      expect(env.banners).toHaveLength(2);
    } finally { stop(); }
  });

  test("rechecks permission/preferences and cancels queued delivery on teardown", async () => {
    const env = environment();
    writeDesktopMode("human", "all");
    const stop = listenForDesktopNotifications("human", vi.fn());
    env.live();
    writeDesktopMode("human", "off");
    await env.flush();
    expect(env.banners).toHaveLength(0);
    writeDesktopMode("human", "all");
    env.Banner.permission = "denied";
    env.live(); await env.flush();
    expect(env.banners).toHaveLength(0);
    env.Banner.permission = "granted";
    env.live(); stop(); await env.flush();
    expect(env.banners).toHaveLength(0);
  });

  test("fails quietly when storage or browser support is unavailable", async () => {
    const env = environment();
    writeDesktopMode("human", "all");
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      env.storage.getItem = () => { throw Error("storage blocked"); };
      env.live(); await env.flush();
      expect(env.banners).toHaveLength(0);
      vi.stubGlobal("Notification", undefined);
      expect(desktopPermission()).toBe("unavailable");
    } finally { stop(); }
  });

  test("survives a localStorage getter blocked by browser policy", async () => {
    const env = environment();
    Object.defineProperty(env.win, "localStorage", { configurable: true, get: () => { throw Error("blocked getter"); } });
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      env.live(); await env.flush();
      expect(env.banners).toHaveLength(0);
      expect(() => writeDesktopMode("human", "all")).toThrow("could not be saved");
    } finally { stop(); }
  });

  test("recovers malformed coordination state and refuses delivery when its claim cannot be saved", async () => {
    const env = environment();
    writeDesktopMode("human", "all");
    env.values.set("minu-channels:desktop-viewing:human", "invalid json");
    env.values.set("minu-channels:desktop-delivered:human", "invalid json");
    const stop = listenForDesktopNotifications("human", vi.fn());
    try {
      env.live(); await env.flush();
      expect(env.banners).toHaveLength(1);
      env.storage.setItem = () => { throw Error("storage full"); };
      env.live({ ...message, id: "cannot-claim" }); await env.flush();
      expect(env.banners).toHaveLength(1);
    } finally { stop(); }
  });
});
