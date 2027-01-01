import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import { humanSurfaceAdmission, type WorkSurfaceHost } from "./browser-http.ts";
import { TerminalSessionError } from "./terminal-sessions.ts";
import type { SurfaceLease } from "./work-surface-control.ts";

export function createSurfaceSockets(host: WorkSurfaceHost) {
  const server = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024, perMessageDeflate: false });
  let connections = 0, upgrades = 0, closed = false;
  const pendingSockets = new Set<Duplex>();
  const pausedBy = new Map<string, string>();
  return {
    close() { closed = true; for (const socket of pendingSockets) socket.destroy(); for (const client of server.clients) client.terminate(); server.close(); },
    async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer, human: { id: string; authenticated(): boolean }) {
      let reserved = false;
      let initial: ReturnType<typeof host.terminals.attach> | undefined;
      try {
        if (closed || connections + upgrades >= 32) throw new Error(); upgrades++; reserved = true; pendingSockets.add(socket);
        const url = new URL(request.url!, "http://local");
        const match = url.pathname.match(/^\/local\/conversations\/([\w-]+)\/(terminals|browsers)\/([\w-]+)\/socket$/);
        if (!match || connections >= 32) throw new Error();
        const admission = await humanSurfaceAdmission(host, match[1]!, human.id, human.authenticated);
        const { scope, recheck } = admission, id = match[3]!, terminal = match[2] === "terminals";
        const attachmentId = randomUUID();
        const actor = { kind: "human" as const, id: human.id, attachment: attachmentId };
        const control = terminal ? host.terminals.control(scope, id) : host.browsers.control(scope, id);
        type Event = Parameters<Parameters<typeof host.terminals.attach>[3]>[0];
        const events: Event[] = []; let preBytes = 0, overflow = false;
        let deliver = (event: Event) => { if (overflow) return; preBytes += Buffer.byteLength(JSON.stringify(event)); if (preBytes > 512 * 1024) { overflow = true; return; } events.push(event); };
        const epochHint = url.searchParams.get("epoch");
        if ((!terminal && url.search) || !Number.isSafeInteger(Number(url.searchParams.get("after") ?? 0))) throw new Error();
        if ([...url.searchParams.keys()].some(key => !["after", "epoch"].includes(key) || url.searchParams.getAll(key).length !== 1)
          || (url.searchParams.has("after") && !/^\d+$/.test(url.searchParams.get("after")!))
          || (epochHint !== null && !/^[a-f0-9-]{0,36}$/.test(epochHint))) throw new Error();
        if (terminal) {
          const current = host.terminals.snapshot(scope, id);
          const after = epochHint === current.session.epoch ? Number(url.searchParams.get("after") ?? 0) : 0;
          // Validate scope/cursor/attachment capacity before emitting 101. Buffer until upgraded.
          initial = host.terminals.attach(scope, id, after, event => deliver(event));
        }
        try { await recheck(); } catch (error) { initial?.detach(); throw error; }
        if (closed) { initial?.detach(); throw new Error(); }
        if (overflow) { initial?.detach(); throw new Error(); }
        if (socket.destroyed) { initial?.detach(); return; }
        server.handleUpgrade(request, socket, head, ws => {
          connections++;
          let ended = false, busy = false, queued = 0, detached: (() => void) | undefined;
          let lease: SurfaceLease | undefined;
          let timer: ReturnType<typeof setInterval> | undefined;
          let pending: Array<{ sequence: number; data: string }> = [], pendingBytes = 0;
          let sent: Array<{ sequence: number; bytes: number }> = [], outstanding = 0, lastAck = 0;
          let epoch = "", pausedAt = 0;
          let endedSession: unknown;
          const resume = () => { if (pausedAt) { if (pausedBy.get(id) === attachmentId) { host.terminals.pause(scope, id, false); pausedBy.delete(id); } pausedAt = 0; } };
          const pause = () => { if (!pausedAt) { host.terminals.pause(scope, id, true); pausedBy.set(id, attachmentId); pausedAt = Date.now(); } };
          const send = (value: unknown) => { if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 1536 * 1024) { close(1013); return; } ws.send(JSON.stringify(value)); };
          const stop = () => { if (ended) return; ended = true; connections--; clearInterval(timer); detached?.(); if (terminal) resume();
            if (lease && control.state()?.token === lease.token) { try { control.release(actor, lease.token, lease.epoch, true); } catch {} } };
          const close = (code: number) => { ws.close(code); stop(); const timeout = setTimeout(() => ws.terminate(), 500); timeout.unref(); };
          ws.on("close", stop); ws.on("error", stop);
          const fail = () => { send({ type: "error", message: "Work surface connection or control unavailable; reconnect or take control." }); };
          if (terminal) {
            const attachment = initial!;
            epoch = attachment.session.epoch;
            detached = attachment.detach;
            const receive = (event: Event) => {
              if ("ended" in event) { if (event.ended.epoch !== epoch) close(1012); else endedSession = event.ended; return; }
              pending.push(event); pendingBytes += Buffer.byteLength(event.data);
              const owner = control.state();
              if ((pendingBytes + outstanding >= 128 * 1024 || pending.length + sent.length >= 2048) && owner?.token === lease?.token && lease) pause();
              if (pendingBytes > 512 * 1024 || pending.length + sent.length > 4096) close(1013);
            };
            deliver = receive;
            pending = [...attachment.replay]; pendingBytes = pending.reduce((n, e) => n + Buffer.byteLength(e.data), 0);
            for (const item of [...events]) receive(item);
            send({ type: "attached", session: attachment.session, gap: attachment.gap || !!(epochHint && epochHint !== epoch) });
          }
          let lastAuthorization = 0, lastControl = "";
          const pump = async () => {
            if (busy || ended) return;
            const controlKey = JSON.stringify(control.state()) ?? "";
            if (terminal && !pending.length && !endedSession && !pausedAt && controlKey === lastControl && Date.now() - lastAuthorization < 1000) return;
            busy = true;
            try {
              await recheck(); if (ended) return; lastAuthorization = Date.now(); lastControl = controlKey;
              if (terminal) {
                while (pending[0] && sent.length < 2048 && outstanding + Buffer.byteLength(pending[0].data) <= 128 * 1024) {
                  const item = pending.shift()!, bytes = Buffer.byteLength(item.data);
                  pendingBytes -= bytes; sent.push({ sequence: item.sequence, bytes }); outstanding += bytes;
                  send({ type: "output", ...item, epoch });
                }
                if (endedSession) { send({ type: "ended", session: endedSession }); endedSession = undefined; }
                send({ type: "control", lease: control.state(), awaitingHandback: control.awaitingHandback });
                // Only the acknowledged human controller can backpressure the producer.
                const current = control.state();
                if (pausedAt && current?.token !== lease?.token) resume();
                if ((outstanding >= 128 * 1024 || sent.length >= 2048) && current?.actor.kind === "human" && current.actor.id === actor.id && current.token === lease?.token && !pausedAt) { pause(); }
                if (outstanding + pendingBytes < 32 * 1024 && pending.length + sent.length < 512) resume();
                if (pendingBytes + outstanding > 512 * 1024 || (pausedAt && Date.now() - pausedAt > 2000)) { resume(); close(1013); }
              } else {
                if (ws.bufferedAmount > 128 * 1024) return; // Drop frames for a slow viewer, never queue screenshots.
                const session = await host.browsers.state(scope, id);
                const jpeg = session.state === "running" ? (await host.browsers.frame(scope, id)).toString("base64") : undefined;
                const current = await host.browsers.state(scope, id);
                if (session.inputEpoch !== current.inputEpoch) return;
                await recheck(); if (!ended) send({ type: "frame", session: current, jpeg, lease: control.state() });
              }
            } catch (error) { if (!(error instanceof TerminalSessionError && error.status === 409)) close(1008); } finally { busy = false; }
          };
          timer = setInterval(() => { void pump(); }, terminal ? 25 : 250); timer.unref();
          ws.on("message", (raw, binary) => {
            if (binary || queued >= 32) { close(1008); return; }
            let command: Record<string, unknown>;
            try { command = JSON.parse(raw.toString()); if (!command || Array.isArray(command) || typeof command !== "object") throw new Error(); } catch { close(1008); return; }
            if (terminal && command.type === "ack") {
              const seq = command.sequence;
              if (command.epoch !== epoch || !Number.isSafeInteger(seq) || (seq as number) < lastAck || (seq as number) > (sent.at(-1)?.sequence ?? lastAck)) { close(1008); return; }
              lastAck = seq as number;
              while (sent[0] && sent[0].sequence <= lastAck) outstanding -= sent.shift()!.bytes;
              if (outstanding + pendingBytes < 32 * 1024 && pending.length + sent.length < 512) resume(); return;
            }
            queued++;
            void (async () => {
              if (command.type === "action") {
                const requested = command.lease as SurfaceLease | undefined;
                if (!requested) throw new Error();
                await control.run(actor, requested.token, requested.epoch, async () => { await recheck(); if (ended) throw new Error(); }, () => {
                  const input = command.input as Record<string, unknown>;
                  if (!input || typeof input !== "object") throw new Error();
                  if (!terminal) return host.browsers.act(scope, id, input as never);
                  if (input.action === "input" && typeof input.data === "string") host.terminals.input(scope, id, input.data);
                  else if (input.action === "resize") host.terminals.resize(scope, id, input.cols as number, input.rows as number);
                  else throw new Error();
                });
                return;
              }
              await recheck(); if (ended) return;
              if (command.type === "claim") {
                lease = control.claim(actor, command.takeover === true);
                if (terminal && pausedBy.has(id)) { host.terminals.pause(scope, id, false); pausedBy.delete(id); pausedAt = 0; }
                send({ type: "lease", lease }); return; }
              if (command.type === "release") { control.handBack(actor, lease); lease = undefined; send({ type: "control", lease: undefined }); return; }
            })().catch(fail).finally(() => queued--);
          });
          void pump();
        });
      } catch { initial?.detach(); socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); }
      finally { if (reserved) upgrades--; pendingSockets.delete(socket); }
    },
  };
}
