import type { ConversationMessage, ConversationMetadata } from "@minu/channels-core/types";
import { participantLabel } from "./participants";
import { optionalLocalStorage } from "./browser-storage";

export type DesktopNotificationMode = "off" | "mentions" | "all";
export type DesktopPermission = NotificationPermission | "unavailable";
export const desktopPreferenceKey = (identityId: string) => `minu-channels:desktop:${identityId}`;
const deliveredKey = (identityId: string) => `minu-channels:desktop-delivered:${identityId}`;
const viewingKey = (identityId: string) => `minu-channels:desktop-viewing:${identityId}`;
export const desktopPreferenceChanged = "minu-desktop-preference";

export function desktopPermission(): DesktopPermission {
  return typeof Notification === "undefined" || !window.isSecureContext || !navigator.locks
    ? "unavailable" : Notification.permission;
}

export function readDesktopMode(storage: Pick<Storage, "getItem">, identityId: string): DesktopNotificationMode {
  try {
    const value = storage.getItem(desktopPreferenceKey(identityId));
    return value === "mentions" || value === "all" ? value : "off";
  } catch { return "off"; }
}

export function writeDesktopMode(identityId: string, mode: DesktopNotificationMode): void {
  if (!optionalLocalStorage.setItem(desktopPreferenceKey(identityId), mode)) throw new Error("Desktop notification preferences could not be saved");
  window.dispatchEvent(new Event(desktopPreferenceChanged));
}

export function wantsDesktopNotification(mode: DesktopNotificationMode, identityId: string, conversation: ConversationMetadata, message: ConversationMessage): boolean {
  return mode !== "off" && message.participantId !== identityId
    && (mode === "all" || message.to.includes(identityId)
      || conversation.participants.some((participant) => participant.id === message.participantId && participant.type === "agent"));
}

export function desktopNotificationContent(conversation: ConversationMetadata, message: ConversationMessage) {
  const author = participantLabel(conversation.participants.find(({ id }) => id === message.participantId), message.participantId);
  return {
    title: `${author} · ${conversation.thread ? "Thread" : `#${conversation.name}`}`,
    // Avoid exposing message text in OS notification history or on a lock screen.
    options: { body: conversation.thread ? "New thread reply in MinuCrew" : "New message in MinuCrew", tag: `minu-channels:${message.id}` },
  };
}

export function desktopNotificationTarget(conversation: ConversationMetadata, message: ConversationMessage) {
  const root = conversation.thread?.context.find(item => item.id === conversation.thread?.rootMessageId);
  return {
    params: { workspaceId: conversation.workspaceId, conversationId: conversation.thread?.parentConversationId ?? conversation.id },
    search: { threadId: conversation.thread ? conversation.id : null, threadMessage: conversation.thread ? message.sequence : undefined },
    hash: conversation.thread ? (root ? `message-${root.sequence}` : "") : `message-${message.sequence}`,
  };
}

/** Only live events enter here; snapshots and reconnect catch-up never do. */
export function listenForDesktopNotifications(identityId: string, open: (conversation: ConversationMetadata, message: ConversationMessage) => void): () => void {
  if (desktopPermission() === "unavailable") return () => undefined;
  const tabId = crypto.randomUUID();
  const views = new Set<string>();
  const banners = new Set<Notification>();
  let disposed = false;
  const parse = (key: string) => {
    const value = optionalLocalStorage.getItem(key);
    try { return JSON.parse(value ?? "null"); }
    catch { return null; }
  };
  const updateViewing = () => {
    try {
      if (document.visibilityState === "visible" && document.hasFocus() && views.size) {
        optionalLocalStorage.setItem(viewingKey(identityId), JSON.stringify({ tabId, ids: [...views], expires: Date.now() + 30_000 }));
      } else if (parse(viewingKey(identityId))?.tabId === tabId) {
        optionalLocalStorage.removeItem(viewingKey(identityId));
      }
    } catch { /* Optional notifications must not interrupt the timeline. */ }
  };
  const viewChanged = (event: Event) => {
    const { conversationId, nearEnd } = (event as CustomEvent<{ conversationId: string; nearEnd: boolean }>).detail;
    if (nearEnd) views.add(conversationId);
    else views.delete(conversationId);
    updateViewing();
  };
  const refreshViewing = () => {
    window.dispatchEvent(new Event("minu-conversation-view-request"));
    updateViewing();
  };
  const notify = (event: Event) => {
    const { conversation, message } = (event as CustomEvent<{ conversation: ConversationMetadata; message: ConversationMessage }>).detail;
    if (desktopPermission() !== "granted"
      || !wantsDesktopNotification(readDesktopMode(optionalLocalStorage, identityId), identityId, conversation, message)) return;
    // Serialize the persisted claim so multiple tabs/foreground+background listeners
    // cannot race and create duplicate banners. Recheck preferences after waiting.
    void navigator.locks.request(`minu-channels:desktop:${identityId}`, () => {
      if (disposed || desktopPermission() !== "granted"
        || !wantsDesktopNotification(readDesktopMode(optionalLocalStorage, identityId), identityId, conversation, message)) return;
      const saved: unknown = parse(deliveredKey(identityId));
      const delivered = Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
      if (delivered.includes(message.id)) return;
      // Recheck the DOM at delivery time, including a dialog opened while this
      // request waited for another tab's lock.
      refreshViewing();
      const viewing = parse(viewingKey(identityId));
      const isViewing = (document.visibilityState === "visible" && document.hasFocus() && views.has(conversation.id))
        || (viewing?.expires > Date.now() && Array.isArray(viewing.ids) && viewing.ids.includes(conversation.id));
      // Persist before displaying: failed storage must not let every tab alert.
      if (!optionalLocalStorage.setItem(deliveredKey(identityId), JSON.stringify([...delivered.slice(-999), message.id]))) return;
      if (!isViewing) {
        const content = desktopNotificationContent(conversation, message);
        const banner = new Notification(content.title, content.options);
        banners.add(banner);
        banner.onclose = () => banners.delete(banner);
        banner.onclick = () => {
          if (!disposed) { window.focus(); open(conversation, message); }
          banner.close();
          banners.delete(banner);
        };
      }
    }).catch(() => undefined);
  };
  window.addEventListener("minu-live-message", notify);
  window.addEventListener("minu-conversation-view", viewChanged);
  window.addEventListener("focus", refreshViewing);
  window.addEventListener("blur", refreshViewing);
  window.addEventListener("pagehide", clearViewing);
  document.addEventListener("visibilitychange", refreshViewing);
  const heartbeat = window.setInterval(refreshViewing, 10_000);
  // Portal dialogs are body children and can cover a pane without moving focus
  // between windows. Refresh on their mount/unmount so peers do not rely on a
  // stale lease. Normal timeline/terminal updates and animations stay unobserved.
  const occlusionObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(refreshViewing);
  if (document.body) occlusionObserver?.observe(document.body, { childList: true });
  // A listener can mount after a pane's initial layout event. Ask every mounted
  // pane for its actual state instead of guessing from the route or read cursor.
  refreshViewing();
  function clearViewing() {
    try {
      if (parse(viewingKey(identityId))?.tabId === tabId) optionalLocalStorage.removeItem(viewingKey(identityId));
    } catch { /* Storage may be unavailable. */ }
  }
  return () => {
    disposed = true;
    window.clearInterval(heartbeat);
    occlusionObserver?.disconnect();
    window.removeEventListener("minu-live-message", notify);
    window.removeEventListener("minu-conversation-view", viewChanged);
    window.removeEventListener("focus", refreshViewing);
    window.removeEventListener("blur", refreshViewing);
    window.removeEventListener("pagehide", clearViewing);
    document.removeEventListener("visibilitychange", refreshViewing);
    clearViewing();
    for (const banner of banners) banner.close();
  };
}
