import { appendSurfaceInput } from "./browser-input";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalSurfaceLease } from "@minu/channels-control/contracts";

/** Bounded attachment only. Closing a tab closes the socket, never the host resource. */
export function useSurfaceSocket(url: () => string, enabled: boolean, onMessage: (value: any) => void, beforeReconnect?: () => Promise<void>) {
  const connectionEpoch = useRef(0);
  const drain = useRef(beforeReconnect); drain.current = beforeReconnect;
  const socket = useRef<WebSocket | undefined>(undefined);
  const message = useRef(onMessage); message.current = onMessage;
  const build = useRef(url); build.current = url;
  const controllerKey = useRef<string | undefined>(undefined);
  const ownLease = useRef<LocalSurfaceLease | undefined>(undefined);
  const claiming = useRef(false);
  const pending = useRef<Record<string, unknown>[]>([]);
  const [connection, setConnection] = useState("Connecting…");
  const [controller, setController] = useState<LocalSurfaceLease>();
  const send = useCallback((value: unknown, expectedConnection?: number) => {
    if (expectedConnection !== undefined && expectedConnection !== connectionEpoch.current) return false;
    const ws = socket.current;
    const payload = JSON.stringify(value);
    if (ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > 128 * 1024 || payload.length > 96 * 1024) return false;
    ws.send(payload); return true;
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false, timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (disposed) return;
      connectionEpoch.current++;
      ownLease.current = undefined; claiming.current = false; pending.current = [];
      const ws = new WebSocket(build.current()); socket.current = ws;
      ws.onopen = () => setConnection("Connected");
      ws.onmessage = event => {
        if (disposed || socket.current !== ws) return;
        let value: any; try { value = JSON.parse(event.data); } catch { ws.close(); return; }
        if (value.type === "lease") {
          claiming.current = false; ownLease.current = value.lease; controllerKey.current = JSON.stringify(value.lease); setController(value.lease);
          for (const input of pending.current.splice(0)) send({ type: "action", lease: value.lease, input });
        }
        if (value.type === "control" || value.type === "frame") {
          const key = JSON.stringify(value.lease); if (key !== controllerKey.current) { controllerKey.current = key; setController(value.lease); }
          if (ownLease.current) ownLease.current = ownLease.current.token === value.lease?.token ? value.lease : undefined;
        }
        if (value.type === "error") { ownLease.current = undefined; claiming.current = false; pending.current = []; }
        message.current(value);
      };
      ws.onclose = () => {
        if (disposed || socket.current !== ws) return;
        setConnection("Reconnecting…"); ownLease.current = undefined;
        const schedule = () => { if (!disposed) timer = setTimeout(connect, 750); };
        // A terminal supplies a render drain, so replay starts after committed bytes.
        void Promise.resolve(drain.current?.()).then(schedule, schedule);
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { disposed = true; clearTimeout(timer); socket.current?.close(); socket.current = undefined; ownLease.current = undefined; claiming.current = false; pending.current = []; };
  }, [enabled, send]);
  const act = useCallback((input: Record<string, unknown>) => {
    if (ownLease.current && ownLease.current.expiresAt <= Date.now()) ownLease.current = undefined;
    if (ownLease.current) return send({ type: "action", lease: ownLease.current, input });
    if (controller?.actor.kind === "agent" && controller.expiresAt > Date.now()) return false;
    if (!appendSurfaceInput(pending.current, input)) return false;
    if (!claiming.current) { claiming.current = true; if (!send({ type: "claim" })) { claiming.current = false; pending.current = []; return false; } }
    return true;
  }, [controller, send]);
  const takeover = useCallback(() => { pending.current = []; return send({ type: "claim", takeover: true }); }, [send]);
  const release = useCallback(() => { const result = send({ type: "release" }); ownLease.current = undefined; claiming.current = false; pending.current = []; return result; }, [send]);
  return { send, act, takeover, release, connectionEpoch: () => connectionEpoch.current, controller, connection, owns: () => !!ownLease.current };
}
