import {hostedPage} from "./hosted-scope";
import {conversations} from "./api";
import type { ConversationEvent } from "@minu/channels-core/types";
import { optionalLocalStorage } from "./browser-storage";
import { desktopPermission, desktopPreferenceChanged, desktopPreferenceKey, readDesktopMode } from "./desktop-notifications";
import type { EventHubMessage, EventSubscriptionOptions } from "./conversation-event-hub";

export interface SharedEventOptions extends EventSubscriptionOptions {
  signal: AbortSignal;
  onReady(): void;
  onInboxChange?(): void;
  onConnecting?(): void;
  onDisconnected?(): void;
  onPolling?(): void;
  onLive?(): void;
  onPaused?(): void;
}

/** All tabs for the same origin/principal share one SSE connection, without sharing caches. */
export async function* sharedConversationEvents(
  identityId: string,
  ids: readonly string[],
  options: SharedEventOptions,
): AsyncIterable<ConversationEvent> {
  if(hostedPage()){
    if(options.signal.aborted)return;
    // Only the selected Conversation owns a scoped stream. Observers reconcile by polling.
    if(ids.length===1 && options.mode!=="observe" && options.mode!=="suspended"){
      options.onConnecting?.();
      try{yield* conversations.events(ids[0]!,{signal:options.signal,onReady(){options.onLive?.();options.onReady();}});}
      finally{if(!options.signal.aborted)options.onDisconnected?.();}
      return;
    }
    if(options.mode==="suspended"){options.onPaused?.();return;}
    options.onPolling?.();
    while(!options.signal.aborted){options.onReady();await new Promise<void>(resolve=>{
      const done=()=>{clearTimeout(timer);options.signal.removeEventListener("abort",done);resolve();};
      const timer=setTimeout(done,30_000);options.signal.addEventListener("abort",done,{once:true});
    });}
    return;
  }
  if (options.signal.aborted) return;
  options.onConnecting?.();
  let worker: SharedWorker | undefined;
  let unavailable = typeof SharedWorker === "undefined";
  let wake: (() => void) | undefined;
  let detached = false;
  let expired = false;
  const detach = () => { detached = true; wake?.(); };
  window.addEventListener("pagehide", detach, { once: true });
  const queue: ConversationEvent[] = [];
  const abort = () => wake?.();
  options.signal.addEventListener("abort", abort, { once: true });
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let polling: ReturnType<typeof setInterval> | undefined;
  let startup: ReturnType<typeof setTimeout> | undefined;
  let subscribedMode: EventSubscriptionOptions["mode"];
  const paneMode = () => {
    if (typeof document === "undefined" || document.visibilityState !== "hidden") return "active";
    return desktopPermission() === "granted" && readDesktopMode(optionalLocalStorage, identityId) !== "off"
      ? "background" : "recent";
  };
  const updateSubscription = () => {
    const mode = options.mode ?? paneMode();
    // Rechecking permission must never extend the five-minute grace period.
    if (mode === subscribedMode) return;
    subscribedMode = mode;
    worker?.port.postMessage({
      type: "subscribe", ids: [...ids], inbox: options.inbox, mode,
      parentId: options.parentId, suspendedIds: options.suspendedIds,
    });
  };
  const storageChanged = (event: StorageEvent) => {
    if (event.key === null || event.key === desktopPreferenceKey(identityId)) updateSubscription();
  };
  const fallback = () => { unavailable = true; wake?.(); };
  try {
    if (!unavailable) {
      try {
        worker = new SharedWorker(new URL("./conversation-events.worker.ts", import.meta.url), {
          type: "module", name: `channels-events-v1:${identityId}`,
        });
        worker.onerror = (event) => { event.preventDefault(); fallback(); };
        worker.port.onmessageerror = fallback;
        worker.port.onmessage = ({ data }: MessageEvent<EventHubMessage | { type: "unavailable" | "expired" }>) => {
          clearTimeout(startup);
          if (data.type === "event") {
            // The worker also bounds outstanding deliveries to suspended tabs.
            if (queue.length >= 128) { fallback(); return; }
            queue.push(data.event);
            worker!.port.postMessage({ type: "ack" });
            wake?.();
          } else if (data.type === "inbox") {
            options.onInboxChange?.();
            worker!.port.postMessage({ type: "ack" });
          } else if (data.type === "polling") {
            clearInterval(polling);
            options.onPolling?.();
            const reconcile = () => {
              if (options.signal.aborted) return;
              options.onConnecting?.();
              options.onReady();
            };
            polling = setInterval(reconcile, 5_000);
            reconcile();
          } else if (data.type === "ready") {
            clearInterval(polling);
            options.onLive?.();
            options.onReady();
          } else if (data.type === "paused") {
            clearInterval(polling);
            options.onPaused?.();
          } else if (data.type === "connecting") {
            clearInterval(polling);
            options.onConnecting?.();
          } else if (data.type === "disconnected") options.onDisconnected?.();
          else if (data.type === "expired") { expired = true; wake?.(); }
          else fallback();
        };
        worker.port.start();
        updateSubscription();
        if (!options.mode && typeof document !== "undefined") {
          document.addEventListener("visibilitychange", updateSubscription);
          window.addEventListener(desktopPreferenceChanged, updateSubscription);
          window.addEventListener("storage", storageChanged);
        }
        heartbeat = setInterval(() => {
          updateSubscription();
          worker!.port.postMessage({ type: "ping" });
        }, 30_000);
        startup = setTimeout(fallback, 10_000);
      } catch { fallback(); }
    }
    while (!unavailable && !detached && !expired && !options.signal.aborted) {
      while (queue.length && !detached && !expired && !options.signal.aborted) yield queue.shift()!;
      if (!unavailable && !detached && !expired && !options.signal.aborted) await new Promise<void>((resolve) => { wake = resolve; });
    }
  } finally {
    clearInterval(heartbeat);
    clearInterval(polling);
    clearTimeout(startup);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", updateSubscription);
    window.removeEventListener(desktopPreferenceChanged, updateSubscription);
    window.removeEventListener("storage", storageChanged);
    options.signal.removeEventListener("abort", abort);
    window.removeEventListener("pagehide", detach);
    if (worker) {
      worker.port.onmessage = null;
      worker.port.postMessage({ type: "close" });
      worker.port.close();
    }
  }
  // Unsupported/blocked workers must not reopen one long-lived stream per tab.
  // Consumers reconcile snapshots on each readiness notification; fallback catch-up is silent.
  if (options.signal.aborted || detached) return;
  if (expired) throw new Error("Live update subscription expired; reconnect required");
  if (options.mode === "suspended") { options.onPaused?.(); return; }
  options.onPolling?.();
  while (!options.signal.aborted) {
    options.onConnecting?.();
    options.onReady();
    if (options.signal.aborted) return;
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); options.signal.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, 5_000);
      options.signal.addEventListener("abort", done, { once: true });
    });
  }
}
