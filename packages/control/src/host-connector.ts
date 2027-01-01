import { getManagedRuntimeSession } from "@minu/channels-relay";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import type { LocalManagedRuntimePort } from "./execution-host.ts";
import { connectorPath, connectorReply, frameLimit, type ConnectorReply } from "./host-protocol.ts";
import type { CrewDevice } from "./host-device.ts";

type Binding = ReturnType<CrewDevice["bind"]>;
class Declined extends Error {}
class AlreadyRotated extends Declined {}
class Disconnected extends Error {}

async function connect(device: CrewDevice, binding: Binding, signal: AbortSignal, successor = false): Promise<Link> {
  signal.throwIfAborted();
  const { proof, candidate, stored } = await binding.prepare(successor);
  const endpoint = new URL(connectorPath, device.origin);
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(endpoint, { followRedirects: false, handshakeTimeout: 8000,
    maxPayload: frameLimit, perMessageDeflate: false });
  const close = () => socket.terminate();
  socket.on("error", () => {});
  signal.addEventListener("abort", close, { once: true });
  socket.on("close", () => signal.removeEventListener("abort", close));
  const send = (input: unknown): Promise<ConnectorReply> => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) return reject(new Disconnected());
    const timer = setTimeout(close, 12_000);
    const clear = () => { clearTimeout(timer); socket.off("message", message); socket.off("close", lost); };
    function lost(code: number) { clear(); reject(code === 4009 ? new AlreadyRotated() : code === 1008 ? new Declined() : new Disconnected()); }
    function message(data: Buffer, binary: boolean) {
      clear();
      try {
        if (binary) throw new Error();
        resolve(connectorReply.parse(JSON.parse(data.toString())));
      } catch { reject(new Declined()); }
    }
    socket.once("message", message); socket.once("close", lost);
    socket.send(JSON.stringify(input), error => { if (error) close(); });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("close", () => reject(new Disconnected()));
    });
    await binding.save({ ...candidate, attempted: true });
    const reply = await send(proof);
    if (reply.type !== "ready" || reply.generation !== candidate.generation + 1) throw new Declined();
    await binding.save({ generation: reply.generation, credential: candidate.next, next: randomBytes(32).toString("base64url") });
    return { send, close };
  } catch (error) {
    close();
    if (!successor && stored && error instanceof AlreadyRotated) return connect(device, binding, signal, true);
    throw error;
  }
}
interface Link { send(command: unknown): Promise<ConnectorReply>; close(): void }

async function runStep(link: Link, device: CrewDevice, binding: Binding, runtime: LocalManagedRuntimePort, signal: AbortSignal) {
  const work = await link.send({ type: "poll" });
  if (work.type === "idle") return "idle";
  if (work.type !== "offer" && work.type !== "reconcile") throw new Declined();
  const { deliveryId, conversationId, lease } = work;
  const send = (type: string, body?: string) => link.send({ type, deliveryId, conversationId, lease, body });
  let body: string | undefined;
  if (work.type === "offer") {
    if ((await send("receipt")).type !== "received") throw new Declined();
    const admitted = await send("admit");
    if (admitted.type !== "admitted") throw new Declined();
    body = admitted.body;
  }
  const turnId = "crew:" + deliveryId;
  let output: string | undefined;
  let renewal: Promise<void> | undefined, lost = false;
  const renew = () => renewal ??= send("renew").then(reply => {
    if (reply.type !== "renewed") lost = true;
  }, () => { lost = true; }).finally(() => { renewal = undefined; });
  const timer = setInterval(() => { if (!lost) void renew(); }, 8_000);
  try {
    await device.assertRoot();
    const local = await binding.session(conversationId);
    let session = local.known;
    if (session) {
      // Some adapters (Pi) route through an owner-checked registry. Codex also
      // needs to attach the client to its living worker. Never restart on uncertainty.
      const current = await getManagedRuntimeSession(runtime, session.sessionId, local.ownerId);
      if (current?.state !== "active") throw new Error();
      if (runtime.connectManaged) {
        const connected = await runtime.connectManaged(session.sessionId, local.ownerId);
        if (connected.id !== session.sessionId || connected.ownerId !== local.ownerId) throw new Error();
      }
    } else {
      if (work.type === "reconcile") throw new Error();
      const started = await runtime.startManaged!({ cwd: device.cwd }, local.ownerId);
      if (!started.id || started.ownerId !== local.ownerId) throw new Error();
      session = { sessionId: started.id, ownerId: local.ownerId };
      await local.save(started.id);
    }
    // Admission loss cannot authorize a new native turn. Reconciliation is read-only.
    await renew();
    if (lost || signal.aborted) throw new Disconnected();
    let turn = body === undefined ? await runtime.turn!(session.sessionId, turnId)
      : await runtime.startTurn!(session.sessionId, turnId, body);
    while (!lost && turn?.id === turnId && turn.status === "running") {
      await delay(500, undefined, { signal });
      turn = await runtime.turn!(session.sessionId, turnId);
    }
    if (turn?.id === turnId && turn.status === "completed" && turn.response?.role === "assistant"
      && turn.response.content.trim() && Buffer.byteLength(turn.response.content) <= 64 * 1024) output = turn.response.content;
  } catch {
    // No native error, transcript or credentials cross the device boundary.
  } finally { clearInterval(timer); await renewal; }
  if (lost || signal.aborted) throw new Disconnected();
  const desired = output ? "committed" : "uncertain";
  if ((await send(output ? "result" : "uncertain", output)).type !== desired) throw new Declined();
  return desired;
}

/** A single device-initiated connection per local assignment. No inbound listener or native proxy. */
export async function runHostConnector(device: CrewDevice, assignment: unknown, runtime: LocalManagedRuntimePort,
  options: { signal: AbortSignal; once?: boolean; onState?: (state: "connected" | "reconnecting" | "committed" | "uncertain") => void }) {
  if (!runtime.startManaged || (!runtime.getManagedSession && !runtime.listManagedSessions) || !runtime.startTurn || !runtime.turn) throw new Error("Managed turn support required");
  const binding = device.bind(assignment), lock = await device.lock();
  let backoff = 500;
  try {
    while (!options.signal.aborted) {
      let link: Link | undefined;
      try {
        link = await connect(device, binding, options.signal);
        options.onState?.("connected");
        while (!options.signal.aborted) {
          const result = await runStep(link, device, binding, runtime, options.signal);
          if (result !== "idle") options.onState?.(result);
          if (options.once) return result;
          backoff = 500;
          if (result === "idle") await delay(3000, undefined, { signal: options.signal });
        }
      } catch (error) {
        if (options.signal.aborted) return;
        if (options.once || !(error instanceof Disconnected)) throw new Error("Device connection or delivery unavailable");
        options.onState?.("reconnecting");
      } finally { link?.close(); }
      await delay(backoff, undefined, { signal: options.signal }).catch(() => {});
      backoff = Math.min(backoff * 2, 30_000);
    }
  } finally { await lock.release(); }
}
