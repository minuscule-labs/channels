import { randomUUID } from "node:crypto";
import { SurfaceControl } from "./work-surface-control.ts";
import { TerminalPersistence } from "./terminal-persistence.ts";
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
  epoch: string;
  persistent: boolean;
  attachmentState?: "unavailable";
  endedAt?: string;
  exitCode?: number;
  signal?: number;
  firstSequence: number;
  nextSequence: number;
}

interface ReplayChunk extends TerminalOutputEvent { bytes: number }
interface ManagedSession extends TerminalSessionView {
  identityId: string;
  cwd: string;
  process?: pty.IPty;
  replay: ReplayChunk[];
  replayBytes: number;
  inputBytes: number;
  listeners: Set<(event: TerminalOutputEvent | { ended: TerminalSessionView }) => void>;
  control: SurfaceControl;
  cleanup?: Promise<void>;
  owned: Map<number, OwnedProcess>;
  rootProcess?: OwnedProcess;
  persistentStopConfirmed?: boolean;
}

export class TerminalSessionError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 | 413) {
    super(message);
    this.name = "TerminalSessionError";
  }
}

function view(session: ManagedSession): TerminalSessionView {
  const { id, workspaceId, conversationId, host, state, createdAt, endedAt, exitCode, signal, firstSequence, nextSequence, epoch, persistent, attachmentState } = session;
  return { id, workspaceId, conversationId, host, state, createdAt, ...(endedAt ? { endedAt } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}), ...(signal !== undefined ? { signal } : {}), firstSequence, nextSequence, epoch, persistent, ...(attachmentState ? { attachmentState } : {}) };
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

  private readonly persistence?: TerminalPersistence;
  constructor(options: { persistenceRoot?: string; tmuxPath?: string } = {}) {
    if (options.persistenceRoot) {
      try { this.persistence = new TerminalPersistence(options.persistenceRoot, options.tmuxPath); } catch {}
      if (this.persistence?.available()) for (const saved of this.persistence.restore()) {
        try { this.start(saved.scope, saved.cwd, { cols: 80, rows: 24 }, saved); } catch { this.restoreDetached(saved); }
      }
    }
  }

  private restoreDetached(saved: import("./terminal-persistence.ts").PersistentTerminal): void {
    try {
      const processes = processTable(), root = processes?.get(this.persistence!.pid(saved.id));
      this.sessions.set(saved.id, { id: saved.id, ...saved.scope, cwd: this.persistence!.root, host: "local", state: "running", persistent: true, attachmentState: "unavailable", epoch: randomUUID(), createdAt: saved.createdAt,
        control: new SurfaceControl(), replay: [], replayBytes: 0, inputBytes: 0, firstSequence: 1, nextSequence: 1, listeners: new Set(), rootProcess: root, owned: new Map(root ? [[root.pid, root]] : []) });
      if (!this.ownershipTimer) { this.ownershipTimer = setInterval(() => this.refreshOwnership(), 250); this.ownershipTimer.unref(); }
    } catch { /* A stale descriptor is not a live terminal. */ }
  }

  support(): LocalTerminalSupport { return { ...terminalAdapter().support, persistence: this.persistence?.available() ?? false }; }
  control(scope: TerminalSessionScope, id: string): SurfaceControl { return this.require(scope, id).control; }
  snapshot(scope: TerminalSessionScope, id: string) { const session = this.require(scope, id); return { session: view(session), output: session.replay.map(e => e.data).join(""), control: session.control.state() }; }
  /** Page on event boundaries. Each event is at most 8,192 UTF-16 units, even before JSON escaping. */
  readOutput(scope: TerminalSessionScope, id: string, after?: number) {
    const s = this.require(scope, id);
    if (after !== undefined && (!Number.isSafeInteger(after) || after < 0 || after >= s.nextSequence)) {
      throw new TerminalSessionError("Invalid output cursor", 400);
    }
    const forward = after !== undefined;
    const events = forward ? s.replay.filter(e => e.sequence > after) : s.replay;
    const selected: ReplayChunk[] = [];
    let bytes = 0;
    for (let i = 0; i < events.length; i++) {
      const event = events[forward ? i : events.length - 1 - i];
      bytes += Buffer.byteLength(JSON.stringify(event.data));
      if (bytes > 52 * 1024) break;
      selected.push(event);
    }
    if (!forward) selected.reverse();
    const cursor = selected.at(-1)?.sequence ?? after ?? 0;
    return { state: s.state, output: selected.map(e => e.data).join(""), cursor,
      gap: forward ? after < s.firstSequence - 1 : (selected[0]?.sequence ?? s.firstSequence) > 1,
      more: cursor < s.nextSequence - 1 };
  }

  pause(scope: TerminalSessionScope, id: string, paused: boolean): void { const session = this.require(scope, id); if (session.state === "running") paused ? session.process?.pause() : session.process?.resume(); }


  list(scope: TerminalSessionScope): TerminalSessionView[] {
    return [...this.sessions.values()].filter(session => this.matches(session, scope)).map(view);
  }

  creationVersion(): number { return this.creationGeneration; }

  create(scope: TerminalSessionScope, cwd: string, dimensions: { cols: number; rows: number; persistent?: boolean }, admissionVersion = this.creationGeneration): TerminalSessionView {
    if (admissionVersion !== this.creationGeneration) throw new TerminalSessionError("Terminal scope changed; retry", 409);
    if (this.deletionFences.has(scope.conversationId)) throw new TerminalSessionError("Conversation deletion is in progress", 409);
    return this.start(scope, cwd, dimensions);
  }

  private start(scope: TerminalSessionScope, cwd: string, dimensions: { cols: number; rows: number; persistent?: boolean }, saved?: import("./terminal-persistence.ts").PersistentTerminal): TerminalSessionView {
    if (this.closed) throw new TerminalSessionError("Terminal host is shutting down", 409);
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
    const id = saved?.id ?? `terminal_${randomUUID().replaceAll("-", "")}`;
    const persistent = !!(saved || dimensions.persistent);
    if (persistent && !this.persistence?.available()) throw new TerminalSessionError("Dedicated tmux persistence is unavailable on this host", 409);
    let rootPid: number | undefined;
    if (persistent) {
      try { rootPid = saved ? this.persistence!.pid(id) : this.persistence!.create({ id, scope, cwd, createdAt: new Date().toISOString() }); }
      catch { throw new TerminalSessionError("Persistent terminal could not start", 409); }
    }
    const selected = persistent ? this.persistence!.attach(id) : shell();
    let child: pty.IPty;
    try {
      prepareTerminalHelper();
      child = native.adapter.spawn(selected.file, selected.args, {
      name: "xterm-256color", cols: dimensions.cols, rows: dimensions.rows, cwd: persistent ? this.persistence!.root : cwd,
      env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" } as Record<string, string>,
    }); } catch { if (persistent && !saved) this.persistence?.stop(id); throw new TerminalSessionError("Native terminal could not start. Check the local shell and compatible native adapter installation.", 409); }
    const processes = processTable();
    const root = processes?.get(rootPid ?? child.pid);
    if (!root) {
      child.kill("SIGKILL");
      if (persistent && !saved) this.persistence?.stop(id);
      throw new TerminalSessionError("Terminal process ownership could not be established", 409);
    }
    const session: ManagedSession = {
      id, epoch: randomUUID(), persistent, control: new SurfaceControl(), ...scope, host: "local", state: "running",
      cwd: persistent ? this.persistence!.root : cwd, createdAt: saved?.createdAt ?? new Date().toISOString(), process: child, replay: [], replayBytes: 0, inputBytes: 0, listeners: new Set(),
      firstSequence: 1, nextSequence: 1, rootProcess: root, owned: new Map([[root.pid, root]]),
    };
    this.sessions.set(session.id, session);
    this.refreshOwnership(processes);
    if (!this.ownershipTimer) {
      this.ownershipTimer = setInterval(() => this.refreshOwnership(), 250);
      this.ownershipTimer.unref();
    }
    this.bindProcess(session, child);
    return view(session);
  }


  private bindProcess(session: ManagedSession, child: pty.IPty): void {
    child.onData(data => { if (session.process === child) this.record(session, data); });
    child.onExit(({ exitCode, signal }) => {
      if (session.persistent && this.closed) return;
      if (session.persistent && session.state === "running") {
        try {
          this.persistence!.pid(session.id); // A client detach is not a shell exit.
          const selected = this.persistence!.attach(session.id), native = terminalAdapter().adapter;
          if (!native) throw new Error();
          const attached = native.spawn(selected.file, selected.args, { name: "xterm-256color", cols: child.cols || 80, rows: child.rows || 24, cwd: session.cwd, env: { ...process.env, TERM: "xterm-256color" } as Record<string, string> });
          session.process = attached; session.attachmentState = undefined; session.epoch = randomUUID(); session.replay = []; session.replayBytes = 0; session.firstSequence = 1; session.nextSequence = 1;
          this.bindProcess(session, attached);
          // Existing attachments must reconnect and render a new screen epoch.
          for (const listener of session.listeners) listener({ ended: view(session) });
          session.listeners.clear(); return;
        } catch {
          // A failed attachment does not transfer pane ownership to an unrelated process.
          const current = processTable(), root = session.rootProcess;
          const live = root ? current?.get(root.pid) : undefined;
          if (!current || !root || (live?.birth === root.birth && live.group === root.group)) {
            // Unknown/unresponsive tmux client state is not proof the pane died.
            session.process = undefined; session.attachmentState = "unavailable"; session.epoch = randomUUID();
            for (const listener of session.listeners) listener({ ended: view(session) }); session.listeners.clear(); return;
          }
        }
      }
      if (session.state === "running") session.state = "exited";
      session.endedAt = new Date().toISOString(); session.exitCode = exitCode; session.signal = signal;
      this.beginCleanup(session);
      if (session.persistent) this.persistence?.stop(session.id);
      for (const listener of session.listeners) listener({ ended: view(session) }); session.listeners.clear();
    });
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
    session.process!.write(data);
  }

  resize(scope: TerminalSessionScope, sessionId: string, cols: number, rows: number): void {
    const session = this.requireRunning(scope, sessionId);
    validateDimensions(cols, rows);
    session.process!.resize(cols, rows);
  }

  stop(scope: TerminalSessionScope, sessionId: string, requireConfirmation = true): TerminalSessionView {
    const session = this.require(scope, sessionId);
    if (session.state === "running" || session.persistent) session.state = "stopped";
    this.beginCleanup(session);
    if (session.persistent) {
      const confirmed = session.persistentStopConfirmed || this.persistence?.stop(session.id);
      session.persistentStopConfirmed = Boolean(confirmed); try { session.process?.kill(); } catch {}
      if (!confirmed && requireConfirmation) throw new TerminalSessionError("Persistent terminal Stop could not be confirmed; recovery data retained", 409);
    }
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
    this.persistence?.forgetConversations(conversationIds);
    for (const [id, session] of this.sessions) {
      if (!conversationIds.includes(session.conversationId)) continue;
      session.listeners.clear();
      session.replay = [];
      this.sessions.delete(id);
    }
  }

  private assertConversationsIdle(conversationIds: string[]): void {
    try { this.persistence?.assertConversationsStopped(conversationIds); }
    catch (error) {
      if (error instanceof Error && error.message === "Persistent terminal catalog exceeds safe scan limit") throw new TerminalSessionError("Persistent terminal recovery catalog exceeds the deletion scan limit; cleanup is required", 409);
      throw new TerminalSessionError("Saved persistent terminal state cannot be verified; restore tmux and Stop before deleting this Conversation", 409);
    }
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
    for (const session of this.sessions.values()) {
      if (session.persistent && session.state === "running") {
        // Kill only this manager's PTY attachment; dedicated tmux owns the jobs.
        for (const listener of session.listeners) listener({ ended: view(session) });
        session.listeners.clear(); try { session.process?.kill(); } catch {}
      } else this.stop(session, session.id, false);
    }
    await Promise.all([...this.sessions.values()].map(session => session.cleanup));
    this.persistence?.removeEmptySocketDirectory();
  }

  private refreshOwnership(processes = processTable()): void {
    if (!processes) return; // Never signal stale/reused PIDs if enumeration fails.
    for (const session of this.sessions.values()) {
      refreshOwned(session.owned, processes);
      if (session.state !== "running" && (!session.persistent || session.state === "stopped") && session.owned.size && !session.cleanup) this.beginCleanup(session, processes);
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
      // Shutdown awaits this cleanup; keep the process alive until escalation completes.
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
      while (session.replayBytes > TERMINAL_REPLAY_BYTES || session.replay.length > 4096) {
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
    if (this.closed || session.state !== "running") throw new TerminalSessionError("Terminal session has ended", 409);
    if (!session.process) throw new TerminalSessionError("Persistent terminal attachment unavailable; restore native support or Stop", 409);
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
