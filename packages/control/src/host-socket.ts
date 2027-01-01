import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { HostDelivery, DeviceConnection } from "./host-delivery.ts";
import { connectorCommand, connectorPath, frameLimit } from "./host-protocol.ts";
import { RotationCommitted } from "./host-enrollment.ts";
import { deviceExchange } from "./host-enrollment-contracts.ts";

/** Separate, key-authenticated device transport. Browser cookies and origins have
 * no place on this route. Only the connector initiates an outbound connection. */
export function attachHostSockets(server: Server, origin: string, delivery: HostDelivery) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: frameLimit, perMessageDeflate: false });
  const pending = new Set<Promise<void>>();
  const authority = new URL(origin);
  let closed = false;
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (closed || request.method !== "GET" || request.url !== connectorPath || request.headers.host !== authority.host
      || request.headers.origin !== undefined || request.headers.cookie !== undefined || request.headers.authorization !== undefined
      || request.headers["sec-websocket-protocol"] !== undefined || sockets.clients.size >= 32) {
      socket.destroy(); return;
    }
    sockets.handleUpgrade(request, socket, head, ws => {
      let connection: DeviceConnection | undefined, busy = false;
      const timer = setTimeout(() => ws.terminate(), 5_000);
      let idle: NodeJS.Timeout | undefined;
      const release = () => {
        clearTimeout(timer); clearTimeout(idle);
        if (connection) delivery.close(connection);
      };
      ws.on("error", () => ws.terminate());
      ws.on("close", release);
      ws.on("message", (data, binary) => {
        if (busy || binary || closed) { ws.terminate(); return; }
        busy = true;
        const work = (async () => {
          const input: unknown = JSON.parse(data.toString());
          let reply;
          if (!connection) {
            const proof = deviceExchange.parse(input);
            if (!proof.nextCredential || !delivery.connectedOnly(proof.configId)) throw new Error();
            connection = await delivery.open(proof);
            clearTimeout(timer);
            reply = { type: "ready", generation: connection.generation };
          } else {
            reply = await delivery.handle(connection, connectorCommand.parse(input));
          }
          if (closed || ws.readyState !== WebSocket.OPEN) { release(); return; }
          clearTimeout(idle);
          idle = setTimeout(() => ws.terminate(), 45_000);
          ws.send(JSON.stringify(reply));
        })().catch(error => {
          release();
          ws.close(!connection && error instanceof RotationCommitted ? 4009 : 1008, "Request unavailable");
        })
          .finally(() => { busy = false; pending.delete(work); });
        pending.add(work);
      });
    });
  });
  return async () => {
    closed = true;
    for (const ws of sockets.clients) ws.terminate();
    await Promise.allSettled([...pending]);
    sockets.close();
  };
}
