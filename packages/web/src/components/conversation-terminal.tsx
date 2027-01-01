import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import type { LocalTerminalSession, TerminalShare } from "@minu/channels-control/contracts";
import { localControl } from "../lib/api";
import { useSurfaceSocket } from "../lib/work-surface-socket";
import { attachedTerminalCursor } from "../lib/work-surfaces";

export function ConversationTerminal({ conversationId, session, active, onSession, onGap, onError, share }: {
  share?: TerminalShare;
  conversationId: string; session: LocalTerminalSession; active: boolean;
  onSession(session: LocalTerminalSession): void; onGap(): void; onError(message: string): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<import("@xterm/xterm").Terminal | undefined>(undefined);
  const visible = useRef(active); visible.current = active;
  const cursor = useRef({ epoch: "", after: 0 });
  const [ready, setReady] = useState(false);
  const [awaitingHandback, setAwaitingHandback] = useState(false);
  const resizeCurrent = useRef<(() => void) | undefined>(undefined);
  const transport = useSurfaceSocket(() => {
    const url = new URL(localControl.surfaceSocketUrl(conversationId, "terminals", session.id, window.location.href));
    url.searchParams.set("epoch", cursor.current.epoch); url.searchParams.set("after", String(cursor.current.after)); return url.href;
  }, ready, value => {
    if (value.type === "control") setAwaitingHandback(value.awaitingHandback === true);
    if (value.type === "attached") {
      if (cursor.current.epoch && (value.gap || cursor.current.epoch !== value.session.epoch)) { terminal.current?.reset(); onGap(); }
      cursor.current = attachedTerminalCursor(cursor.current, value.session.epoch); onSession(value.session);
    } else if (value.type === "output") {
      const epoch = value.epoch, connection = transport.connectionEpoch();
      terminal.current?.write(value.data, () => {
        if (cursor.current.epoch !== epoch) return;
        cursor.current.after = value.sequence;
        transport.send({ type: "ack", epoch, sequence: value.sequence }, connection);
      });
    } else if (value.type === "ended") onSession(value.session);
    else if (value.type === "error") onError(value.message);
  }, () => new Promise<void>(resolve => { if (terminal.current) terminal.current.write("", resolve); else resolve(); }));
  useEffect(() => { if (active && transport.owns()) resizeCurrent.current?.(); }, [active, transport.controller?.token]);
  const current = useRef(transport); current.current = transport;
  useEffect(() => { if (active) { const frame = requestAnimationFrame(() => resizeCurrent.current?.()); return () => cancelAnimationFrame(frame); } }, [active]);
  useEffect(() => {
    let inputTimer: ReturnType<typeof setTimeout> | undefined, inputBuffer = "";
    let disposed = false, observer: ResizeObserver | undefined;
    void Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]).then(([xterm, fitModule]) => {
      if (disposed || !host.current) return;
      const term = new xterm.Terminal({ cursorBlink: true, fontSize: 13, scrollback: 5000, theme: { background: "#0d1117", foreground: "#e6edf3" } });
      terminal.current = term;
      const fit = new fitModule.FitAddon(); term.loadAddon(fit); term.open(host.current);
      const resize = () => { if (!visible.current || !host.current?.clientWidth || !host.current.clientHeight) return; fit.fit(); if (current.current.owns()) current.current.act({ action: "resize", cols: term.cols, rows: term.rows }); };
      resizeCurrent.current = resize; resize(); observer = new ResizeObserver(resize); observer.observe(host.current);
      term.onData(data => {
        if (inputBuffer.length + data.length > 64 * 1024) { onError("Terminal input is still pending; try a smaller paste."); return; }
        inputBuffer += data;
        if (!inputTimer) inputTimer = setTimeout(() => {
          inputTimer = undefined; const bytes = inputBuffer; inputBuffer = "";
          if (!disposed && !current.current.act({ action: "input", data: bytes })) onError("Take control before typing, or wait for pending input.");
        }, 8);
      });
      setReady(true);
    }).catch(() => onError("Terminal could not be loaded"));
    return () => { disposed = true; clearTimeout(inputTimer); inputBuffer = ""; resizeCurrent.current = undefined; observer?.disconnect(); terminal.current?.dispose(); terminal.current = undefined; };
  }, [session.id, onError]);
  const actor = transport.controller?.actor;
  const controlStatus = actor?.kind === "agent"
    ? `Agent controls terminal (${share?.id === actor.id ? share.agentName : actor.id.slice(-6)})`
    : actor ? "Human terminal control"
    : share && awaitingHandback ? "Agent input paused until you release control" : "Input available";
  return <div className="flex h-full min-h-0 flex-col">
    <div className="work-footnote flex flex-wrap items-center gap-2"><span role="status">{transport.connection} · {controlStatus}{session.attachmentState ? " · attachment unavailable; Stop remains available" : ""}{session.persistent ? " · survives Crew host restart (tmux)" : ""}</span>
      <button type="button" className="work-stop whitespace-nowrap" aria-label="Take terminal control" onClick={() => { transport.takeover(); terminal.current?.focus(); }}>Take control</button><button type="button" className="work-stop whitespace-nowrap" aria-label="Release terminal control" onClick={transport.release}>Release control</button></div>
    <div ref={host} className="min-h-0 flex-1 bg-[#0d1117] p-1" aria-label="Interactive terminal" />
  </div>;
}
