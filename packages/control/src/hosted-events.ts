import type { ServerResponse } from "node:http";
import type { ConversationEvent } from "@minu/channels-core";

export interface HostedEventsOptions {
  response: ServerResponse;
  conversationId: string;
  check(): Promise<unknown>;
  subscribe(listener: (event: ConversationEvent) => void): Promise<() => void>;
  heartbeatIntervalMs?: number;
  maxQueuedEvents?: number;
  maxQueuedBytes?: number;
  onClose?(): void;
  onReady?(): void;
}
/** A bounded per-conversation live stream. Reconnect requires an authoritative reload, not replay. */
export class HostedEventStream {
  private closed = false;
  private ready = false;
  private pumping = false;
  private blocked = false;
  private heartbeatPending = false;
  private queue: string[] = [];
  private queuedBytes = 0;
  private unsubscribe?: () => void;
  private heartbeat?: ReturnType<typeof setInterval>;
  private checks: Promise<void> = Promise.resolve();
  private readonly interval: number;
  private readonly count: number;
  private readonly bytes: number;
  constructor(private readonly options: HostedEventsOptions) {
    this.interval = options.heartbeatIntervalMs ?? 15_000;
    this.count = options.maxQueuedEvents ?? 128;
    this.bytes = options.maxQueuedBytes ?? 1024 * 1024;
    if (![this.interval, this.count, this.bytes].every(value => Number.isSafeInteger(value) && value > 0) || this.interval > 60_000 || this.count > 4096 || this.bytes > 16 * 1024 * 1024) throw new RangeError("Invalid stream bounds");
    options.response.once("close", this.close);
    options.response.once("error", this.close);
    options.response.on("drain", this.drain);
  }
  private drain = () => { this.blocked = false; void this.pump(); };
  close = (): void => {
    if (this.closed) return;
    this.closed = true; this.ready = false;
    clearInterval(this.heartbeat); this.heartbeat = undefined;
    this.queue.length = 0; this.queuedBytes = 0;
    const release = this.unsubscribe; this.unsubscribe = undefined;
    try { release?.(); } finally {
      this.options.response.off("drain", this.drain);
      this.options.response.destroy(); this.options.onClose?.();
    }
  };
  private validate(): Promise<void> {
    const check = this.checks.then(async () => {
      if (this.closed || this.options.response.destroyed) throw new Error("Stream closed");
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([this.options.check(), new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error("Authorization deadline exceeded")), 15_000); deadline.unref(); })]);
      } finally { clearTimeout(deadline); }
      if (this.closed || this.options.response.destroyed) throw new Error("Stream closed");
    });
    this.checks = check.catch(() => undefined);
    return check;
  }
  private enqueue(frame: string, first = false): void {
    if (this.closed) return;
    const size = Buffer.byteLength(frame);
    if (this.queue.length >= this.count || this.queuedBytes + size > this.bytes) { this.close(); return; }
    if (first) this.queue.unshift(frame); else this.queue.push(frame);
    this.queuedBytes += size;
    if (this.ready) void this.pump();
  }
  private async pump(): Promise<void> {
    if (this.pumping || this.blocked || !this.ready || this.closed) return;
    this.pumping = true;
    try {
      while (this.queue.length && !this.blocked && !this.closed) {
        // Keep the pending frame inside the bounded queue while asynchronous authorization runs.
        await this.validate();
        const frame = this.queue.shift();
        if (!frame || this.closed) return;
        this.queuedBytes -= Buffer.byteLength(frame);
        this.blocked = !this.options.response.write(frame);
      }
    } catch { this.close(); }
    finally { this.pumping = false; }
  }
  async open(): Promise<void> {
    try {
      await this.validate();
      const release = await this.options.subscribe(event => {
        if (this.closed) return;
        try {
        if (event.conversationId !== this.options.conversationId || typeof event.id !== "string" || /[\r\n]/.test(event.id)
          || !["message.created", "roster.updated", "conversation.updated"].includes(event.type)) { this.close(); return; }
        this.enqueue(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        } catch { this.close(); }
      });
      if (this.closed || this.options.response.destroyed) { release(); return; }
      this.unsubscribe = release;
      await this.validate();
      this.enqueue(`event: ready\ndata: ${JSON.stringify({ conversationId: this.options.conversationId, resync: "reload" })}\n\n`, true);
      if (this.closed) return;
      this.options.response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      this.ready = true; this.options.onReady?.();
      this.heartbeat = setInterval(() => {
        if (this.heartbeatPending || this.closed) return;
        this.heartbeatPending = true;
        // Heartbeat checks still run under transport backpressure; queueing them behind drain would hide revocation.
        void this.validate().then(() => { if (!this.blocked) this.enqueue(": heartbeat\n\n"); })
          .catch(() => this.close()).finally(() => { this.heartbeatPending = false; });
      }, this.interval);
      this.heartbeat.unref();
      await this.pump();
    } catch (error) { this.close(); throw error; }
  }
}
