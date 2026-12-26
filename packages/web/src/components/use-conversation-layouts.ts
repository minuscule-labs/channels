import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { optionalSessionStorage } from "../lib/browser-storage";
import { layoutKey, readConversationLayout } from "../lib/conversation-layouts";
import { addTabs, saveWorkspaceTabs, type WorkspaceTab, type WorkspaceTabs } from "../lib/workspace-tabs";
import type { ThreadWorkTab } from "../lib/work-surfaces";

// The sidebar reads the latest selection at click time, even when optional
// browser storage is blocked. This cache belongs to one signed-in workspace.
export const ConversationLayoutsContext = createContext<Map<string, WorkspaceTabs> | null>(null);

export function useConversationLayouts(workspaceId: string, identityId: string, home: string, native: boolean, pins: ThreadWorkTab[]) {
  const cache = useContext(ConversationLayoutsContext);
  const key = layoutKey(workspaceId, identityId, home);
  const [layouts, setLayouts] = useState(() => new Map<string, WorkspaceTabs>());
  const saved = layouts.get(key);
  const layout = useMemo(() => saved ?? cache?.get(key) ?? readConversationLayout(workspaceId, identityId, home, native),
    [saved, cache, key, workspaceId, identityId, home, native]);
  // Project workspace pins onto each strip. Simply visiting another chat
  // shouldn't permanently copy every background pin into that chat.
  const work = useMemo(() => addTabs(layout, pins), [layout, pins]);
  const active = useRef(key);
  useLayoutEffect(() => { active.current = key; }, [key]);

  function setWork(change: SetStateAction<WorkspaceTabs>) {
    setLayouts(previous => {
      const current = previous.get(key) ?? layout;
      const next = typeof change === "function" ? change(current) : change;
      return new Map(previous).set(key, next);
    });
  }

  useLayoutEffect(() => {
    for (const [id, layout] of layouts) {
      if (cache?.get(id) === layout) continue;
      cache?.set(id, layout);
      optionalSessionStorage.setItem(id, saveWorkspaceTabs(layout));
    }
  }, [cache, layouts]);

  // A chat or pinned thread may occur in several strips. Render it only once,
  // retaining its actual composer, scroll container and running tool views.
  const retained = new Map<string, WorkspaceTab>();
  // Keep insertion order stable across switches. Re-inserting a hidden
  // scroll container in the DOM can reset its scrollTop to zero.
  for (const saved of layouts.values()) {
    for (const tab of saved.tabs) retained.set(tab.id, tab);
  }
  for (const tab of work.tabs) retained.set(tab.id, tab);
  return { work, setWork, retained: [...retained.values()], isCurrent: () => active.current === key };
}
