import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TerminalSessionScope } from "./terminal-sessions.ts";

export interface PersistentTerminal { id: string; scope: TerminalSessionScope; cwd: string; createdAt: string }
/** App-owned descriptors and a dedicated tmux server. Never use tmux's ambient default socket. */
export class TerminalPersistence {
  readonly socket: string;
  constructor(readonly root: string, readonly binary = process.env.MINU_TMUX_PATH ?? (process.platform === "darwin" ? "/opt/homebrew/bin/tmux" : "/usr/bin/tmux")) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (lstatSync(root).isSymbolicLink()) throw new Error("Private terminal directory required");
    chmodSync(root, 0o700);
    // macOS AF_UNIX path limits are shorter than ordinary state/worktree paths.
    const socketRoot = join("/tmp", `minu-pty-${process.getuid?.() ?? 0}-${createHash("sha256").update(realpathSync(root)).digest("hex").slice(0, 24)}`);
    try { mkdirSync(socketRoot, { mode: 0o700 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    const stat = lstatSync(socketRoot);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) throw new Error("Private terminal socket directory required");
    this.socket = join(socketRoot, "tmux.sock");
  }
  removeEmptySocketDirectory(): void { try { rmdirSync(dirname(this.socket)); } catch { /* Never remove a live socket or nonempty directory. */ } }
  available(): boolean { try { execFileSync(this.binary, ["-V"], { timeout: 1000, stdio: "pipe" }); return true; } catch { return false; } }
  private target(id: string): string { if (!/^terminal_[a-f0-9]{32}$/.test(id)) throw new Error("Invalid persistent terminal ID"); return `=${id}`; }
  private command(args: string[]): string { return execFileSync(this.binary, ["-f", "/dev/null", "-S", this.socket, ...args], { encoding: "utf8", timeout: 2000, maxBuffer: 256 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim(); }
  private path(id: string): string { this.target(id); return join(this.root, `${id}.json`); }
  create(value: PersistentTerminal): number {
    this.target(value.id);
    this.command(["new-session", "-d", "-s", value.id, "-c", value.cwd, "/bin/bash", "-l"]);
    try {
      chmodSync(this.socket, 0o600);
      const temporary = `${this.path(value.id)}.tmp`;
      writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 }); renameSync(temporary, this.path(value.id));
      return this.pid(value.id);
    } catch (error) { this.stop(value.id); throw error; }
  }
  pid(id: string): number { const n = Number(this.command(["display-message", "-p", "-t", `${this.target(id)}:`, "#{pane_pid}"])); if (!Number.isSafeInteger(n) || n < 2) throw new Error("Persistent terminal unavailable"); return n; }
  attach(id: string): { file: string; args: string[] } { return { file: this.binary, args: ["-f", "/dev/null", "-S", this.socket, "attach-session", "-t", this.target(id)] }; }
  private liveSessionIds(): Set<string> { return new Set(this.command(["list-sessions", "-F", "#{session_name}"]).split("\n")); }
  private forget(id: string): boolean { try { unlinkSync(this.path(id)); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT"; } }
  stop(id: string): boolean {
    // A failed connection/timeout is unknown, never evidence that the pane died.
    try { this.command(["kill-session", "-t", this.target(id)]); }
    catch { try { if (this.liveSessionIds().has(id)) return false; } catch { return false; } }
    return this.forget(id);
  }
  descriptors(complete = true): PersistentTerminal[] {
    const results: PersistentTerminal[] = [];
    const names = readdirSync(this.root).filter(n => /^terminal_[a-f0-9]{32}\.json$/.test(n));
    if (complete && names.length > 32) throw new Error("Persistent terminal catalog exceeds safe scan limit");
    for (const name of names.slice(0, 32)) {
      try {
        const path = join(this.root, name), stat = lstatSync(path);
        if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.size > 8192 || (stat.mode & 0o077)) continue;
        const value = JSON.parse(readFileSync(path, "utf8")) as PersistentTerminal;
        if (`${value.id}.json` !== name || !value.scope || ![value.scope.identityId, value.scope.workspaceId, value.scope.conversationId, value.cwd, value.createdAt].every(v => typeof v === "string" && v.length > 0 && v.length < 4096)) continue;
        results.push(value);
      } catch { /* A stale descriptor is not authority to attach elsewhere. */ }
    }
    return results;
  }
  restore(): PersistentTerminal[] { return this.descriptors(false).filter(value => { try { this.pid(value.id); return true; } catch { return false; } }); }
  assertConversationsStopped(ids: string[]): void {
    const saved = this.descriptors().filter(saved => ids.includes(saved.scope.conversationId));
    if (!saved.length) return;
    if (!this.available()) throw new Error("Persistent terminal adapter unavailable");
    const live = this.liveSessionIds();
    if (saved.some(saved => live.has(saved.id))) throw new Error("Persistent terminal still running");
  }
  forgetConversations(ids: string[]): void {
    this.assertConversationsStopped(ids);
    for (const saved of this.descriptors()) if (ids.includes(saved.scope.conversationId) && !this.forget(saved.id)) throw new Error("Persistent terminal recovery record could not be removed");
  }
}
