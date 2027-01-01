import { randomUUID } from "node:crypto";
import { TerminalSessionError } from "./terminal-sessions.ts";

export type SurfaceActor = { kind: "human"; id: string; attachment?: string } | { kind: "agent"; id: string; generation: number };
export interface SurfaceLease { epoch: number; token: string; actor: SurfaceActor; expiresAt: number }
const actorKey = (actor: SurfaceActor) => JSON.stringify(actor);
/** One host-owned queue/lease per resource. Takeover is synchronous, ahead of queued I/O. */
export class SurfaceControl {
  // A human taking input blocks native commands until explicit handback, even after disconnect/expiry.
  private humanHold = false;
  get awaitingHandback() { return this.humanHold; }
  private epoch = 0;
  private lease?: SurfaceLease;
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;
  constructor(private readonly now = Date.now) {}
  state(): SurfaceLease | undefined {
    if (this.lease && this.lease.expiresAt <= this.now()) { this.lease = undefined; this.epoch++; }
    return this.lease ? structuredClone(this.lease) : undefined;
  }
  claim(actor: SurfaceActor, takeover = false): SurfaceLease {
    const current = this.state();
    if (current && actorKey(current.actor) !== actorKey(actor) && !(actor.kind === "human" && takeover)) throw new TerminalSessionError("Resource is controlled by another actor", 409);
    if (!current || actorKey(current.actor) !== actorKey(actor) || takeover) {
      this.lease = { epoch: ++this.epoch, token: randomUUID(), actor, expiresAt: this.now() + 30_000 };
    } else this.lease!.expiresAt = this.now() + 30_000;
    if (actor.kind === "human") this.humanHold = true;
    return this.state()!;
  }
  check(actor: SurfaceActor, token: string, epoch: number): void {
    const lease = this.state();
    if (!lease || lease.token !== token || lease.epoch !== epoch || actorKey(lease.actor) !== actorKey(actor)) throw new TerminalSessionError("Control lease is stale; claim control again", 409);
  }
  release(actor: SurfaceActor, token: string, epoch: number, disconnected = false): void {
    this.check(actor, token, epoch);
    if (actor.kind === "human" && !disconnected) this.humanHold = false;
    this.lease = undefined;
    this.epoch++;
  }
  handBack(actor: Extract<SurfaceActor, { kind: "human" }>, lease?: SurfaceLease): void {
    if (!this.state() && this.humanHold) { this.humanHold = false; return; }
    if (!lease) throw new TerminalSessionError("No current control lease", 409);
    this.release(actor, lease.token, lease.epoch);
  }
  async run<T>(actor: SurfaceActor, token: string, epoch: number, authorize: () => Promise<void>, effect: () => T | Promise<T>): Promise<T> {
    this.check(actor, token, epoch);
    if (this.pending >= 32) throw new TerminalSessionError("Resource input queue is full", 409);
    this.pending++;
    const operation = this.tail.catch(() => undefined).then(async () => {
      this.check(actor, token, epoch); // Discard invalidated backlog before slow policy I/O.
      await authorize(); // Last awaited credential/policy check, inside the mutation queue.
      this.check(actor, token, epoch); // No await between final lease fence and effect admission.
      this.lease!.expiresAt = this.now() + 30_000;
      return effect();
    });
    this.tail = operation;
    try { return await operation; } finally { this.pending--; }
  }
}
