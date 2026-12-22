import {privateStorageKey} from "./hosted-scope";
import type { ConversationMetadata, Participant } from "@minu/channels-core/types";

/**
 * Optional browser persistence. Reads fall back to `null` and writes report
 * `false` when storage is missing, blocked (even the `localStorage` getter can
 * throw) or over quota. Preferences and caches must never prevent navigation
 * or hide authoritative server state; server/API failures are not routed here.
 */
export interface OptionalStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): boolean;
  removeItem(key: string): boolean;
}

export function optionalStorage(resolve: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined, keyFor:(key:string)=>string=key=>key): OptionalStorage {
  return {
    getItem(key) {
      try { return resolve()?.getItem(keyFor(key)) ?? null; } catch { return null; }
    },
    setItem(key, value) {
      try {
        const storage = resolve();
        if (!storage) return false;
        storage.setItem(keyFor(key), value);
        return true;
      } catch { return false; }
    },
    removeItem(key) {
      try {
        const storage = resolve();
        if (!storage) return false;
        storage.removeItem(keyFor(key));
        return true;
      } catch { return false; }
    },
  };
}

export const optionalLocalStorage = optionalStorage(() => typeof window === "undefined" ? undefined : window.localStorage, privateStorageKey);
export const optionalSessionStorage = optionalStorage(() => globalThis.sessionStorage, privateStorageKey);

/** Parses stored JSON and accepts it only when `accept` returns a value; otherwise `fallback`. */
export function readStoredJson<T>(storage: Pick<OptionalStorage, "getItem">, key: string, accept: (value: unknown) => T | undefined, fallback: T): T {
  const raw = storage.getItem(key);
  if (raw === null) return fallback;
  try { return accept(JSON.parse(raw)) ?? fallback; } catch { return fallback; }
}

export const knownConversationsKey = (identityId: string) => `minu-channels:known-conversations:${identityId}`;

/**
 * Retention rule for remembered conversation metadata: at most
 * REMEMBERED_CONVERSATION_LIMIT entries are kept. The selected Workspace's
 * latest server list takes priority (in server order) and the least recently
 * remembered other-Workspace conversations are dropped first. The live
 * selected-Workspace list is merged separately from the server, so capping the
 * remembered copy never hides a conversation in the current view.
 */
export const REMEMBERED_CONVERSATION_LIMIT = 200;

const optionalString = (value: unknown) => value === undefined || typeof value === "string";

function isParticipant(value: unknown): value is Participant {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Record<keyof Participant, unknown>>;
  return typeof item.id === "string" && item.id !== ""
    && typeof item.type === "string"
    && optionalString(item.handle) && optionalString(item.displayName);
}

function isConversationMetadata(value: unknown): value is ConversationMetadata {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Record<keyof ConversationMetadata, unknown>>;
  return typeof item.id === "string" && item.id !== ""
    && typeof item.workspaceId === "string" && item.workspaceId !== ""
    && typeof item.name === "string"
    && typeof item.createdAt === "string"
    && typeof item.rosterRevision === "number"
    && Array.isArray(item.participants) && item.participants.every(isParticipant);
}

/** Keeps valid, unique entries; a non-array cache (for example `{}` or `null`) is empty. */
export function parseKnownConversations(value: unknown): ConversationMetadata[] {
  if (!Array.isArray(value)) return [];
  const byId = new Map<string, ConversationMetadata>();
  for (const item of value) if (isConversationMetadata(item)) byId.set(item.id, item);
  return [...byId.values()].slice(-REMEMBERED_CONVERSATION_LIMIT);
}

/** Merges the selected Workspace's server list into remembered metadata under the retention rule. */
export function rememberWorkspaceConversations(
  current: readonly ConversationMetadata[],
  workspaceId: string | undefined,
  latest: readonly ConversationMetadata[],
  limit = REMEMBERED_CONVERSATION_LIMIT,
): ConversationMetadata[] {
  const selected = latest.slice(0, Math.max(0, limit));
  const latestIds = new Set(latest.map(({ id }) => id));
  const others = current.filter(conversation => conversation.workspaceId !== workspaceId && !latestIds.has(conversation.id));
  const room = Math.max(0, limit - selected.length);
  return [...(room ? others.slice(-room) : []), ...selected];
}

export function readKnownConversations(storage: Pick<OptionalStorage, "getItem">, identityId: string): ConversationMetadata[] {
  return readStoredJson(storage, knownConversationsKey(identityId), parseKnownConversations, []);
}

export function writeKnownConversations(storage: Pick<OptionalStorage, "setItem">, identityId: string, conversations: readonly ConversationMetadata[]): boolean {
  return storage.setItem(knownConversationsKey(identityId), JSON.stringify(conversations));
}

const configurationWarningKey = (agentId: string) => `minu-channels:agent-configuration-warning:${agentId}`;
const pendingConfigurationWarnings = new Map<string, string>();

/**
 * Agent-creation configuration warnings report a genuine failure, so they must
 * not disappear when optional storage rejects them: an in-memory copy keeps the
 * warning visible for this page session, and storage carries it across reloads
 * when available. Returns whether the warning was persisted.
 */
export function rememberConfigurationWarning(
  storage: Pick<OptionalStorage, "setItem">,
  agentId: string,
  warning: string,
  memory: Map<string, string> = pendingConfigurationWarnings,
): boolean {
  memory.set(agentId, warning);
  return storage.setItem(configurationWarningKey(agentId), warning);
}

export function readConfigurationWarning(
  storage: Pick<OptionalStorage, "getItem">,
  agentId: string,
  memory: Map<string, string> = pendingConfigurationWarnings,
): string | null {
  return storage.getItem(configurationWarningKey(agentId)) ?? memory.get(agentId) ?? null;
}

export function clearConfigurationWarning(
  storage: Pick<OptionalStorage, "removeItem">,
  agentId: string,
  memory: Map<string, string> = pendingConfigurationWarnings,
): void {
  memory.delete(agentId);
  storage.removeItem(configurationWarningKey(agentId));
}
