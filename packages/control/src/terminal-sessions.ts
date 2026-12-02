import { randomUUID } from "node:crypto";
import process from "node:process";
import { execFileSync } from "node:child_process";
import type * as pty from "node-pty";
import { prepareTerminalHelper, terminalAdapter } from "./terminal-native.ts";
import type { LocalTerminalSupport } from "./contracts.ts";

export const TERMINAL_REPLAY_BYTES = 256 * 1024;
export const TERMINAL_MAX_SESSIONS_PER_CONVERSATION = 4;
export const TERMINAL_MAX_INPUT_BYTES = 64 * 1024;
export const TERMINAL_SESSION_INPUT_BYTES = 8 * 1024 * 1024;
export const TERMINAL_MAX_SESSIONS = 32;
export const TERMINAL_MAX_ATTACHMENTS = 4;

export interface TerminalSessionScope {
  identityId: string;
  workspaceId: string;
  conversationId: string;
}

export interface TerminalOutputEvent {
  sequence: number;
  data: string;
}

export interface TerminalSessionView {
  id: string;
  workspaceId: string;
  conversationId: string;
  host: "local";
  state: "running" | "exited" | "stopped";
  createdAt: string;
  endedAt?: string;
  exitCode?: number;
  signal?: number;
  firstSequence: number;
  nextSequence: number;
}

interface ReplayChunk extends TerminalOutputEvent { bytes: number }
interface ManagedSession extends TerminalSessionView {
  identityId: string;
  process: pty.IPty;
  replay: ReplayChunk[];
  replayBytes: number;
  inputBytes: number;
  listeners: Set<(event: TerminalOutputEvent | { ended: TerminalSessionView }) => void>;
  cleanup?: Promise<void>;
  owned: Map<number, OwnedProcess>;
}

export class TerminalSessionError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 | 413) {
    super(message);
    this.name = "TerminalSessionError";
  }
}

function view(session: ManagedSession): TerminalSessionView {
  const { id, workspaceId, conversationId, host, state, createdAt, endedAt, exitCode, signal, firstSequence, nextSequence } = session;
  return { id, workspaceId, conversationId, host, state, createdAt, ...(endedAt ? { endedAt } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}), ...(signal !== undefined ? { signal } : {}), firstSequence, nextSequence };
}

function shell(): { file: string; args: string[] } {
  if (process.platform === "win32") return { file: process.env.COMSPEC ?? "powershell.exe", args: [] };
  return { file: process.env.SHELL ?? "/bin/bash", args: ["-l"] };
}

export class TerminalSessions {
  private readonly sessions = new Map<string, ManagedSession>();
  private closed = false;
  private readonly deletionFences = new Set<string>();
  private creationGeneration = 0;
  private ownershipTimer?: NodeJS.Timeout;

  support(): LocalTerminalSupport { return terminalAdapter().support; }

  list(scope: TerminalSessionScope): TerminalSessionView[] {
    return [...this.sessions.values()].filter(session => this.matches(session, scope)).map(view);
  }

  creationVersion(): number { return this.creationGeneration; }

  create(scope: TerminalSessionScope, cwd: string, dimensions: { cols: number; rows: number }, admissionVersion = this.creationGeneration): TerminalSessionView {
    if (this.closed) throw new TerminalSessionError("Terminal host is shutting down", 409);
    if (admissionVersion !== this.creationGeneration) throw new TerminalSessionError("Terminal scope changed; retry", 409);
    if (this.deletionFences.has(scope.conversationId)) throw new TerminalSessionError("Conversation deletion is in progress", 409);
    validateDimensions(dimensions.cols, dimensions.rows);
    if (this.sessions.size >= TERMINAL_MAX_SESSIONS) {
      const oldestEnded = [...this.sessions.values()].find(session => session.state !== "running" && !session.cleanup && !session.owned.size);
      if (oldestEnded) this.sessions.delete(oldestEnded.id);
      else throw new TerminalSessionError("Terminal host session limit reached", 409);
    }
    const native = terminalAdapter();
    if (!native.adapter) throw new TerminalSessionError(native.support.message!, 409);
    const active = [...this.sessions.values()].filter(session => this.matches(session, scope) && (session.state === "running" || session.cleanup || session.owned.size));
    if (active.length >= TERMINAL_MAX_SESSIONS_PER_CONVERSATION) {
      throw new TerminalSessionError("Too many running terminals for this Conversation", 409);
    }
    const selected = shell();
    let child: pty.IPty;
    try {
      prepareTerminalHelper();
      child = native.adapter.spawn(selected.file, selected.args, {
      name: "xterm-256color", cols: dimensions.cols, rows: dimensions.rows, cwd,
      env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" } as Record<string, string>,
    }); } catch { throw new TerminalSessionError("Native terminal could not start. Check the local shell and compatible native adapter installation.", 409); }
    const processes = processTable();
    const root = processes?.get(child.pid);
    if (!root) {
      child.kill("SIGKILL");
      throw new TerminalSessionError("Terminal process ownership could not be established", 409);
    }
    const session: ManagedSession = {
      id: `terminal_${randomUUID().replaceAll("-", "")}`, ...scope, host: "local", state: "running",
      createdAt: new Date().toISOString(), process: child, replay: [], replayBytes: 0, inputBytes: 0, listeners: new Set(),
      firstSequence: 1, nextSequence: 1, owned: new Map([[root.pid, root]]),
    };
    this.sessions.set(session.id, session);
    this.refreshOwnership(processes);
    if (!this.ownershipTimer) {
      this.ownershipTimer = setInterval(() => this.refreshOwnership(), 250);
      this.ownershipTimer.unref();
    }
    child.onData(data => this.record(session, data));
    child.onExit(({ exitCode, signal }) => {
      if (session.state === "running") session.state = "exited";
      session.endedAt = new Date().toISOString();
      session.exitCode = exitCode;
      session.signal = signal;
      // Cleanup ownership survives the shell UI state and any reparenting on exit.
      this.beginCleanup(session);
      const ended = view(session);
      for (const listener of session.listeners) listener({ ended });
      session.listeners.clear();
    });
    return view(session);
  }

  attach(scope: TerminalSessionScope, sessionId: string, after: number,
    listener: (event: TerminalOutputEvent | { ended: TerminalSessionView }) => void): { session: TerminalSessionView; replay: TerminalOutputEvent[]; gap: boolean; detach(): void } {
    const session = this.require(scope, sessionId);
    if (!Number.isSafeInteger(after) || after < 0 || after >= session.nextSequence) {
      throw new TerminalSessionError("Invalid terminal replay cursor", 400);
    }
    if (session.listeners.size >= TERMINAL_MAX_ATTACHMENTS) throw new TerminalSessionError("Too many terminal attachments", 409);
    const gap = after < session.firstSequence - 1;
    const replay = session.replay.filter(event => event.sequence > after).map(({ sequence, data }) => ({ sequence, data }));
    if (session.state === "running") session.listeners.add(listener);
    return { session: view(session), replay, gap, detach: () => session.listeners.delete(listener) };
  }

  input(scope: TerminalSessionScope, sessionId: string, data: string): void {
    const session = this.requireRunning(scope, sessionId);
    if (!data || Buffer.byteLength(data, "utf8") > TERMINAL_MAX_INPUT_BYTES) {
      throw new TerminalSessionError("Terminal input is empty or too large", data ? 413 : 400);
    }
    const bytes = Buffer.byteLength(data, "utf8");
    if (session.inputBytes + bytes > TERMINAL_SESSION_INPUT_BYTES) throw new TerminalSessionError("Terminal input budget exhausted; create a new terminal", 413);
    session.inputBytes += bytes;
    // Capture ordinary jobs before a submitted exit/EOF can remove their parent.
    if (/[\r\n\u0004]/.test(data)) this.refreshOwnership();
    session.process.write(data);
  }

  resize(scope: TerminalSessionScope, sessionId: string, cols: number, rows: number): void {
    const session = this.requireRunning(scope, sessionId);
    validateDimensions(cols, rows);
    session.process.resize(cols, rows);
  }

  stop(scope: TerminalSessionScope, sessionId: string): TerminalSessionView {
    const session = this.require(scope, sessionId);
    if (session.state === "running") session.state = "stopped";
    this.beginCleanup(session);
    return view(session);
  }

  fenceConversationDeletion(conversationIds: string[]): () => void {
    this.assertConversationsIdle(conversationIds);
    this.creationGeneration++;
    for (const id of conversationIds) this.deletionFences.add(id);
    return () => { for (const id of conversationIds) this.deletionFences.delete(id); };
  }

  purgeConversations(conversationIds: string[]): void {
    // Invalidate creates whose asynchronous authorization began before this cleanup,
    // including a newly claimed child absent from an earlier scope listing.
    this.creationGeneration++;
    this.assertConversationsIdle(conversationIds);
    for (const [id, session] of this.sessions) {
      if (!conversationIds.includes(session.conversationId)) continue;
      session.listeners.clear();
      session.replay = [];
      this.sessions.delete(id);
    }
  }

  private assertConversationsIdle(conversationIds: string[]): void {
    this.refreshOwnership();
    if ([...this.sessions.values()].some(session => conversationIds.includes(session.conversationId)
      && (session.state === "running" || session.cleanup || session.owned.size))) {
      throw new TerminalSessionError("Stop this Conversation's terminals before deleting it", 409);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.ownershipTimer) clearInterval(this.ownershipTimer);
    this.ownershipTimer = undefined;
    this.refreshOwnership();
    for (const session of this.sessions.values()) this.stop(session, session.id);
    await Promise.all([...this.sessions.values()].map(session => session.cleanup));
  }

  private refreshOwnership(processes = processTable()): void {
    if (!processes) return; // Never signal stale/reused PIDs if enumeration fails.
    for (const session of this.sessions.values()) {
      refreshOwned(session.owned, processes);
      if (session.state !== "running" && session.owned.size && !session.cleanup) this.beginCleanup(session, processes);
    }
    if ([...this.sessions.values()].every(session => session.state !== "running" && !session.cleanup && !session.owned.size)) {
      if (this.ownershipTimer) clearInterval(this.ownershipTimer);
      this.ownershipTimer = undefined;
    }
  }

  private beginCleanup(session: ManagedSession, processes = processTable()): void {
    if (session.cleanup) return;
    if (processes) refreshOwned(session.owned, processes);
    if (!session.owned.size) return;
    const signal = (name: NodeJS.Signals, current = processTable()) => {
      if (!current) return;
      refreshOwned(session.owned, current);
      // Each group needs a still-live, birth-verified owned member. Never signal
      // just a historical PGID after its members exited and the number was reused.
      for (const group of new Set([...session.owned.values()].map(row => row.group))) {
        try { process.kill(-group, name); } catch {}
      }
    };
    signal("SIGTERM", processes);
    session.cleanup = new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        signal("SIGKILL");
        session.cleanup = undefined;
        resolve();
      }, 2_000);
      timer.unref();
    });
  }

  private record(session: ManagedSession, data: string): void {
    // Bound individual frames too, including an unusually large adapter callback.
    for (let offset = 0; offset < data.length;) {
      let end = Math.min(offset + 8_192, data.length);
      if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1]!)) end--;
      const chunk = data.slice(offset, end);
      offset = end;
      const bytes = Buffer.byteLength(chunk, "utf8");
      const event = { sequence: session.nextSequence++, data: chunk, bytes };
      session.replay.push(event);
      session.replayBytes += bytes;
      while (session.replayBytes > TERMINAL_REPLAY_BYTES) {
        const removed = session.replay.shift()!;
        session.replayBytes -= removed.bytes;
        session.firstSequence = removed.sequence + 1;
      }
      for (const listener of session.listeners) listener({ sequence: event.sequence, data: chunk });
    }
  }

  private matches(session: ManagedSession, scope: TerminalSessionScope): boolean {
    return session.identityId === scope.identityId && session.workspaceId === scope.workspaceId && session.conversationId === scope.conversationId;
  }

  private require(scope: TerminalSessionScope, sessionId: string): ManagedSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new TerminalSessionError("Terminal session not found", 404);
    if (!this.matches(session, scope)) throw new TerminalSessionError("Terminal session is outside this resource scope", 403);
    return session;
  }

  private requireRunning(scope: TerminalSessionScope, sessionId: string): ManagedSession {
    const session = this.require(scope, sessionId);
    if (session.state !== "running") throw new TerminalSessionError("Terminal session has ended", 409);
    return session;
  }
}

function validateDimensions(cols: number, rows: number): void {
  if (!Number.isSafeInteger(cols) || !Number.isSafeInteger(rows) || cols < 2 || cols > 500 || rows < 1 || rows > 300) {
    throw new TerminalSessionError("Terminal dimensions are invalid", 400);
  }
}

interface OwnedProcess { pid: number; parent: number; group: number; birth: string }

function processTable(): Map<number, OwnedProcess> | undefined {
  try {
    const output = execFileSync("/bin/ps", ["-axo", "pid=,ppid=,pgid=,stat=,lstart="],
      { encoding: "utf8", timeout: 1_000, maxBuffer: 2 * 1024 * 1024 });
    const rows = new Map<number, OwnedProcess>();
    for (const line of output.trim().split("\n")) {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
      if (!match || match[4]!.includes("Z")) continue;
      const row = { pid: Number(match[1]), parent: Number(match[2]), group: Number(match[3]), birth: match[5]! };
      rows.set(row.pid, row);
    }
    return rows;
  } catch { return undefined; }
}

function refreshOwned(owned: Map<number, OwnedProcess>, current: Map<number, OwnedProcess>): void {
  for (const [pid, saved] of owned) {
    const live = current.get(pid);
    if (!live || live.birth !== saved.birth || live.group !== saved.group) owned.delete(pid);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of current.values()) {
      if (owned.size >= 4_096) return;
      if (owned.has(row.parent) && !owned.has(row.pid)) { owned.set(row.pid, row); changed = true; }
    }
  }
}
