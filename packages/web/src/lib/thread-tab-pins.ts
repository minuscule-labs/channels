import { optionalLocalStorage } from "./browser-storage";
import { privateStorageKey } from "./hosted-scope";
import { decodeThreadWorkTab, type ThreadWorkTab } from "./work-surfaces";

export const MAX_PINNED_THREADS = 8;
const changedEvent = "minu:thread-tab-pins";
const memory = new Map<string, ThreadWorkTab[]>();
export const threadPinsKey = (workspaceId: string, identityId: string) => `minu.work-thread-pins.v1.${workspaceId}.${identityId}`;
export const workPaneVisibilityKey = (workspaceId: string, identityId: string) => `minu.work-pane-visible.${workspaceId}.${identityId}`;

export function decodeThreadPins(raw: string | null): ThreadWorkTab[] {
  if (!raw || raw.length > 32 * 1024) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const pins: ThreadWorkTab[] = [];
    for (const value of parsed.slice(0, MAX_PINNED_THREADS)) {
      const pin = decodeThreadWorkTab(value);
      if (pin && !pins.some(item => item.threadId === pin.threadId)) pins.push(pin);
    }
    return pins;
  } catch { return []; }
}

export function changeThreadPin(pins: readonly ThreadWorkTab[], tab: ThreadWorkTab, pinned: boolean): ThreadWorkTab[] {
  if (!pinned) return pins.filter(item => item.threadId !== tab.threadId);
  if (pins.some(item => item.threadId === tab.threadId) || pins.length >= MAX_PINNED_THREADS) return [...pins];
  const reference = decodeThreadWorkTab(tab);
  return reference ? [...pins, reference] : [...pins];
}

export function readThreadPins(key: string): ThreadWorkTab[] {
  return memory.get(key) ?? decodeThreadPins(optionalLocalStorage.getItem(key));
}

export function writeThreadPin(key: string, tab: ThreadWorkTab, pinned: boolean): boolean {
  const next = changeThreadPin(readThreadPins(key), tab, pinned);
  memory.set(key, next);
  const persisted = optionalLocalStorage.setItem(key, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(changedEvent, { detail: { key } }));
  return persisted;
}

export function subscribeThreadPins(key: string, changed: (pins: ThreadWorkTab[]) => void): () => void {
  const local = (event: Event) => { if ((event as CustomEvent<{ key: string }>).detail?.key === key) changed(readThreadPins(key)); };
  const remote = (event: StorageEvent) => {
    if (event.key !== privateStorageKey(key) && event.key !== null) return;
    memory.set(key, decodeThreadPins(event.key === null ? null : event.newValue));
    changed(readThreadPins(key));
  };
  window.addEventListener(changedEvent, local); window.addEventListener("storage", remote);
  return () => { window.removeEventListener(changedEvent, local); window.removeEventListener("storage", remote); };
}
