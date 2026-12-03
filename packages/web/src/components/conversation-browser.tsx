import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RefreshCw, Square } from "lucide-react";
import type { LocalManagedBrowser } from "@minu/channels-control/contracts";
import { localControl } from "../lib/api";
import { browserKeyInput, browserPoint, browserTextInput } from "../lib/browser-input";
import { useSurfaceSocket } from "../lib/work-surface-socket";

export function ConversationBrowser({ conversationId, sessionId, active, onSession }: { conversationId: string; sessionId: string; active: boolean; onSession(session: LocalManagedBrowser): void }) {
  const [session, setSession] = useState<LocalManagedBrowser>();
  const [url, setUrl] = useState("");
  const addressInput = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  const [frame, setFrame] = useState<string>();
  const [error, setError] = useState<string>();
  const composing = useRef(false);
  const image = useRef<HTMLImageElement>(null);
  const lastMove = useRef(0);
  const inputBridge = useRef<HTMLTextAreaElement>(null);
  const transport = useSurfaceSocket(() => localControl.surfaceSocketUrl(conversationId, "browsers", sessionId, window.location.href), active, value => {
    if (value.type === "frame") {
      setSession(value.session); onSession(value.session); if (value.jpeg) setFrame(`data:image/jpeg;base64,${value.jpeg}`);
      if (!editing.current) setUrl(value.session.url === "about:blank" ? "" : value.session.url);
    } else if (value.type === "error") setError(value.message);
  });
  const act = (input: Record<string, unknown>) => { setError(undefined); if (!transport.act({ ...input, frameEpoch: session?.inputEpoch })) setError("Take control before interacting, or wait for the connection."); };
  const coordinate = (point: { clientX: number; clientY: number }) => image.current && session ? browserPoint(image.current.getBoundingClientRect(), session, { x: point.clientX, y: point.clientY }) : undefined;
  const current = useRef({ act, coordinate }); current.current = { act, coordinate };
  useEffect(() => {
    const node = image.current; if (!node || !active) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); const point = current.current.coordinate(event); if (!point) return;
      current.current.act({ action: "wheel", x: Math.max(-2000, Math.min(2000, event.deltaX)), y: Math.max(-2000, Math.min(2000, event.deltaY)), atX: point.x, atY: point.y });
    };
    node.addEventListener("wheel", wheel, { passive: false }); return () => node.removeEventListener("wheel", wheel);
  }, [active, !!frame]);
  return <>
    <form className="work-toolbar" onSubmit={event => { event.preventDefault(); editing.current = false; act({ action: "navigate", url }); }}>
      <button className="work-chrome-button" type="button" aria-label="Browser back" disabled={!session?.canGoBack} onClick={() => act({ action: "back" })}><ArrowLeft /></button>
      <button className="work-chrome-button" type="button" aria-label="Browser forward" disabled={!session?.canGoForward} onClick={() => act({ action: "forward" })}><ArrowRight /></button>
      <div className="work-address"><input ref={addressInput} aria-label="Managed browser URL" maxLength={4096} value={url} onFocus={() => { editing.current = true; }} onChange={e => setUrl(e.target.value)} onBlur={() => { editing.current = false; }} autoComplete="off" spellCheck={false} /><button className="work-chrome-button" aria-label="Navigate browser"><ArrowRight /></button></div>
      <button className="work-chrome-button" type="button" aria-label="Reload browser" onClick={() => act({ action: "reload" })}><RefreshCw /></button>
      <button className="work-chrome-button" type="button" aria-label="Close browser page" onClick={() => act({ action: "close" })}><Square /></button>
    </form>
    <div className="work-footnote flex flex-wrap items-center gap-2"><span role="status">Local managed profile · {transport.connection} · {transport.controller?.actor.kind === "agent" ? `Agent controlling (${transport.controller.actor.id.slice(-6)})` : "Human control"} · {session?.state ?? "Connecting"}</span>
      <button type="button" className="work-stop whitespace-nowrap" aria-label="Take browser control" onClick={() => transport.takeover()}>Take control</button><button type="button" className="work-stop whitespace-nowrap" aria-label="Release browser control" onClick={transport.release}>Release control</button>
      <select aria-label="Browser viewport" value={`${session?.width ?? 1024}x${session?.height ?? 720}`} onChange={event => { const [width, height] = event.target.value.split("x").map(Number); act({ action: "viewport", width, height }); }}><option value="1024x720">1024 × 720</option><option value="1280x900">1280 × 900</option><option value="640x720">640 × 720</option></select>
    </div>
    {error ? <p role="alert" className="work-footnote">{error}</p> : null}
    <div className="relative min-h-0 flex-1 overflow-hidden bg-[var(--panel-muted)]" tabIndex={0} role="application" aria-label="Managed browser page" onFocus={event => { if (event.target === event.currentTarget) inputBridge.current?.focus({ preventScroll: true }); }}>
      {frame && session?.state !== "closed" ? <img ref={image} src={frame} data-frame-epoch={session?.inputEpoch} draggable={false} alt="Managed browser live page" className="h-full w-full object-contain"
        onClick={event => { inputBridge.current?.focus({ preventScroll: true }); const point = coordinate(event); if (point) act({ action: "click", ...point }); }}
        onContextMenu={event => { event.preventDefault(); const point = coordinate(event); if (point) act({ action: "click", ...point, button: "right" }); }}
        onPointerMove={event => { if (!transport.owns() || performance.now() - lastMove.current < 40) return; lastMove.current = performance.now(); const point = coordinate(event); if (point) act({ action: "move", ...point }); }} />
        : <p className="p-4 text-sm">{session?.state === "closed" ? "Browser page closed. Create a new browser from +." : "Connecting to the managed Chromium page…"}</p>}
    </div>
    <textarea ref={inputBridge} aria-label="Managed browser keyboard input" aria-keyshortcuts="Shift+Escape" tabIndex={-1} rows={1} maxLength={16384} className="sr-only" onKeyDown={event => {
      if (event.key === "Escape" && event.shiftKey) { event.preventDefault(); addressInput.current?.focus(); return; }
      const command = browserKeyInput({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing || composing.current });
      if (command.nativePaste) return;
      if (command.unsupportedClipboard) { event.preventDefault(); setError("Copy and cut are not supported. Paste sends text from your local clipboard."); }
      else if (command.key) { event.preventDefault(); act({ action: "key", key: command.key }); }
    }} onPaste={event => { event.preventDefault(); act({ action: "paste", text: event.clipboardData.getData("text/plain") }); }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; const text = browserTextInput(event.data || event.currentTarget.value, false); if (text) act({ action: "paste", text }); event.currentTarget.value = ""; }}
      onChange={event => { const text = browserTextInput(event.currentTarget.value, composing.current, (event.nativeEvent as InputEvent).inputType); if (text) act({ action: "paste", text }); if (!composing.current) event.currentTarget.value = ""; }} />
    <p className="work-footnote">Shared host page and private Conversation profile. Closing this tab detaches; Close browser page ends it. Shift+Escape returns to controls. Popups, downloads and file uploads are unsupported.</p>
  </>;
}
