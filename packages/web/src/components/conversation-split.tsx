import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { optionalLocalStorage } from "../lib/browser-storage";
import { clampSideWidth, decodeSplitRatio, MIN_CONVERSATION_WIDTH, MIN_SIDE_WIDTH, sidePaneWidth, SPLIT_MIN_WIDTH } from "../lib/conversation-split";

type Preference = { key?: string; ratio?: number };
type Drag = { pointerId: number; x: number; side: number; before: Preference; latest: Preference };

export function ConversationSplit({ storageKey, enabled, onAvailable, children }: { storageKey?: string; enabled: boolean; onAvailable(available: boolean): void; children: ReactNode }) {
  const read = (key?: string): Preference => ({ key, ratio: key ? decodeSplitRatio(optionalLocalStorage.getItem(key)) : undefined });
  const [preference, setPreference] = useState(() => read(storageKey));
  const [width, setWidth] = useState(0);
  const [resizing, setResizing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const help = useId();
  const current = preference.key === storageKey ? preference : read(storageKey);
  const side = sidePaneWidth(width, current.ratio);
  function finish(save: boolean) {
    const active = drag.current;
    if (!active) return;
    drag.current = undefined; setResizing(false);
    if (!save) setPreference(active.before);
    else if (active.latest.key && active.latest.ratio !== undefined) optionalLocalStorage.setItem(active.latest.key, String(active.latest.ratio));
  }
  useEffect(() => {
    const element = root.current!;
    const measure = () => {
      const next = element.getBoundingClientRect().width;
      if (next < SPLIT_MIN_WIDTH) finish(false);
      onAvailable(next >= SPLIT_MIN_WIDTH);
      setWidth(next);
    };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => { observer.disconnect(); drag.current = undefined; };
  }, [onAvailable]);
  useEffect(() => { finish(false); setPreference(read(storageKey)); }, [storageKey]);
  useEffect(() => { if (!enabled) finish(false); }, [enabled]);
  function resize(next: number, save: boolean) {
    const total = root.current?.getBoundingClientRect().width ?? 0;
    if (total < SPLIT_MIN_WIDTH) return;
    const choice = { key: storageKey, ratio: clampSideWidth(total, next) / total };
    if (drag.current) drag.current.latest = choice;
    setPreference(choice);
    if (save && storageKey) optionalLocalStorage.setItem(storageKey, String(choice.ratio));
  }
  function reset() {
    finish(false); setPreference({ key: storageKey });
    if (storageKey) optionalLocalStorage.removeItem(storageKey);
  }
  return <div ref={root} className="conversation-layout relative flex min-h-0 min-w-0 flex-1 flex-col"
    data-resizing={resizing || undefined} style={{ "--conversation-side-width": side === undefined ? undefined : `${side}px` } as CSSProperties}>
    {children}
    {enabled && side !== undefined ? <>
      <span id={help} className="sr-only">Drag or use Left and Right arrow keys to resize. Enter or double-click resets the split. Escape cancels a drag.</span>
      <div role="separator" aria-label="Resize conversation panes" aria-orientation="vertical" aria-describedby={help}
        aria-valuemin={Math.round(MIN_CONVERSATION_WIDTH / width * 100)} aria-valuemax={Math.round((width - MIN_SIDE_WIDTH) / width * 100)}
        aria-valuenow={Math.round((width - side) / width * 100)} aria-valuetext={`Left pane ${Math.round((width - side) / width * 100)}%, right pane ${Math.round(side / width * 100)}%`}
        tabIndex={0} data-thread-navigation className="conversation-split-handle" style={{ left: `calc(100% - ${side}px - 4px)` }}
        title="Drag to resize · double-click to reset"
        onDoubleClick={reset}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, x: event.clientX, side, before: current, latest: current };
          setResizing(true);
        }}
        onPointerMove={event => { if (drag.current?.pointerId === event.pointerId) resize(drag.current.side - (event.clientX - drag.current.x), false); }}
        onPointerUp={event => {
          if (drag.current?.pointerId !== event.pointerId) return;
          finish(true); event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => finish(false)} onLostPointerCapture={() => finish(false)}
        onKeyDown={event => {
          if (event.key === "Escape" && drag.current) { event.preventDefault(); finish(false); return; }
          if (event.key === "Enter") { event.preventDefault(); reset(); return; }
          const step = event.shiftKey ? 64 : 24;
          const next = event.key === "ArrowLeft" ? side + step : event.key === "ArrowRight" ? side - step
            : event.key === "Home" ? width - MIN_CONVERSATION_WIDTH : event.key === "End" ? MIN_SIDE_WIDTH : undefined;
          if (next !== undefined) { event.preventDefault(); resize(next, true); }
        }} />
    </> : null}
  </div>;
}
