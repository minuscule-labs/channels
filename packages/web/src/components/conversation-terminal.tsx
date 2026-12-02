import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import type { LocalTerminalSession } from "@minu/channels-control/contracts";
import { localControl } from "../lib/api";

export function ConversationTerminal({ conversationId, session, active, onSession, onGap, onError }: {
  conversationId: string;
  session: LocalTerminalSession;
  active: boolean;
  onSession(session: LocalTerminalSession): void;
  onGap(): void;
  onError(message: string): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const visible = useRef(active);
  visible.current = active;
  const resizeCurrent = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => resizeCurrent.current?.());
    return () => cancelAnimationFrame(frame);
  }, [active]);

  useEffect(() => {
    let disposed = false;
    let terminal: import("@xterm/xterm").Terminal | undefined;
    let events: EventSource | undefined;
    let observer: ResizeObserver | undefined;
    let inputQueue = Promise.resolve();
    let queuedBytes = 0;
    void Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]).then(([xterm, fitModule]) => {
      if (disposed || !host.current) return;
      terminal = new xterm.Terminal({ cursorBlink: true, convertEol: false, fontSize: 13, scrollback: 5_000,
        theme: { background: "#0d1117", foreground: "#e6edf3", cursor: "#58a6ff" } });
      const fit = new fitModule.FitAddon();
      terminal.loadAddon(fit);
      terminal.open(host.current);
      const resize = () => {
        if (!visible.current || !host.current?.clientWidth || !host.current.clientHeight) return;
        fit.fit();
        if (session.state === "running") void localControl.resizeTerminalSession(conversationId, session.id,
          { cols: terminal!.cols, rows: terminal!.rows }).catch(() => undefined);
      };
      resizeCurrent.current = resize;
      resize();
      observer = new ResizeObserver(resize);
      observer.observe(host.current);
      terminal.onData(data => {
        const bytes = new TextEncoder().encode(data).byteLength;
        if (bytes > 64 * 1024 || queuedBytes + bytes > 256 * 1024) {
          onError("Terminal input is too large or still pending; try a smaller paste.");
          return;
        }
        queuedBytes += bytes;
        inputQueue = inputQueue.then(() => disposed ? undefined : localControl.writeTerminalSession(conversationId, session.id, data))
          .catch(error => { if (!disposed) onError(error instanceof Error ? error.message : "Terminal input failed"); })
          .finally(() => { queuedBytes -= bytes; });
      });
      events = new EventSource(localControl.terminalEventsUrl(conversationId, session.id), { withCredentials: true });
      events.addEventListener("attached", raw => {
        const detail = JSON.parse((raw as MessageEvent).data) as { session: LocalTerminalSession; gap: boolean };
        onSession(detail.session);
        if (detail.gap) onGap();
      });
      events.addEventListener("output", raw => {
        const detail = JSON.parse((raw as MessageEvent).data) as { data: string };
        terminal?.write(detail.data);
      });
      events.addEventListener("ended", raw => {
        onSession(JSON.parse((raw as MessageEvent).data) as LocalTerminalSession);
        events?.close();
      });
      events.onerror = () => {
        if (!disposed && session.state === "running") onError("Terminal connection interrupted; reconnecting…");
      };
      // Tab selection keeps focus on the tab strip; xterm remains keyboard reachable.
    }).catch(error => { if (!disposed) onError(error instanceof Error ? error.message : "Terminal could not be loaded"); });
    return () => {
      disposed = true;
      resizeCurrent.current = undefined;
      events?.close();
      observer?.disconnect();
      terminal?.dispose();
    };
  }, [conversationId, onError, onGap, onSession, session.id, session.state]);

  return <div ref={host} className="h-full min-h-0 w-full bg-[#0d1117] p-1" aria-label="Interactive terminal" />;
}
