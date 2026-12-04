import { createRequire } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, readFile, rm, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { TerminalSessions } from "../src/terminal-sessions.ts";
import { TerminalPersistence } from "../src/terminal-persistence.ts";
const scope = { identityId: "human", workspaceId: "workspace", conversationId: "conversation" };
async function until(condition: () => Promise<boolean>) { for (let n = 0; n < 100; n++) { if (await condition()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error("Terminal condition timed out"); }
test("dedicated tmux command survives manager recreation with same ID; Stop cleans jobs and unrelated tmux survives", async t => {
  const base = await mkdtemp('/tmp/crew-tmux-'); const root = join(base, 'long-state-'.repeat(12)); await mkdir(root, { mode: 0o700 }); const adapter = new TerminalPersistence(root);
  assert.ok(adapter.socket.length < 100, 'AF_UNIX socket path must stay short regardless of state path');
  assert.equal(adapter.available(), true, "test host must provision tmux explicitly");
  const separate = new TerminalPersistence(join(base, 'separate-fixture-server'));
  let host = new TerminalSessions({ persistenceRoot: root });
  const unrelated = 'fixture_unrelated';
  t.after(async () => { for (const s of host.list(scope)) host.stop(scope, s.id); await host.close(); try { execFileSync(adapter.binary, ['-S', adapter.socket, 'kill-server'], { stdio: 'ignore' }); } catch {} try { execFileSync(separate.binary, ['-S', separate.socket, 'kill-server'], { stdio: 'ignore' }); } catch {} await rm(dirname(separate.socket), { recursive: true, force: true }); await rm(dirname(adapter.socket), { recursive: true, force: true }); await rm(base, { recursive: true, force: true }); });
  const independentId = 'terminal_00000000000000000000000000000001'; separate.create({ id: independentId, scope: { ...scope, conversationId: 'unrelated' }, cwd: base, createdAt: new Date().toISOString() });
  const work = join(base, "work"); await mkdir(work);
  const session = host.create(scope, work, { cols: 80, rows: 24, persistent: true });
  const second = host.create(scope, root, { cols: 80, rows: 24, persistent: true });
  execFileSync(adapter.binary, ['-S', adapter.socket, 'new-session', '-d', '-s', unrelated]);
  // tmux's server_update_socket toggles owner execute to indicate an attached
  // client. Require owner read/write and no group/other access in either state.
  // https://github.com/tmux/tmux/blob/master/server.c
  const socket = await stat(adapter.socket);
  assert.equal(socket.mode & 0o600, 0o600);
  assert.equal(socket.mode & 0o077, 0);
  assert.equal(socket.uid, process.getuid!());
  const heartbeat = join(root, 'heartbeat');
  host.input(scope, session.id, `while true; do echo tick >> '${heartbeat}'; sleep 0.1; done &\n`);
  await until(async () => (await readFile(heartbeat, 'utf8').catch(() => '')).split('\n').length >= 3);
  const before = (await stat(heartbeat)).size;
  await host.close();
  await rename(work, join(base, "work-renamed"));
  await until(async () => (await stat(heartbeat)).size > before + 10);
  const require = createRequire(import.meta.url), cached = require.cache[require.resolve("node-pty")]!, native = cached.exports;
  try {
    cached.exports = {};
    const unavailable = new TerminalSessions({ persistenceRoot: root });
    assert.equal(unavailable.support().state, "unavailable");
    assert.equal(unavailable.list(scope).length, 2); assert.equal(unavailable.list(scope)[0]!.attachmentState, "unavailable");
    assert.throws(() => unavailable.input(scope, session.id, "echo SHOULD_NOT_RUN\n"), /attachment unavailable/);
    await unavailable.close();
  } finally { cached.exports = native; }
  host = new TerminalSessions({ persistenceRoot: root });
  const restored = host.list(scope); assert.equal(restored.length, 2); assert.ok(restored.some(s => s.id === session.id)); assert.notEqual(restored.find(s => s.id === session.id)!.epoch, session.epoch);
  const beforeDetach = restored.find(s => s.id === session.id)!.epoch;
  execFileSync(adapter.binary, ['-S', adapter.socket, 'detach-client', '-s', `=${session.id}`]);
  await until(async () => host.list(scope).find(s => s.id === session.id)!.epoch !== beforeDetach);
  assert.equal((await stat(join(root, `${session.id}.json`))).mode & 0o777, 0o600);
  assert.equal((await stat(root)).mode & 0o777, 0o700);
  host.input(scope, session.id, "printf '__REATTACHED__\\n'\n");
  await until(async () => host.snapshot(scope, session.id).output.includes('__REATTACHED__'));
  host.stop(scope, session.id); assert.ok(adapter.pid(second.id) > 1); assert.ok(separate.pid(independentId) > 1); await host.close();
  const ended = (await stat(heartbeat)).size; await new Promise(r => setTimeout(r, 350)); assert.equal((await stat(heartbeat)).size, ended);
  assert.match(execFileSync(adapter.binary, ['-S', adapter.socket, 'list-sessions', '-F', '#{session_name}'], { encoding: 'utf8' }), new RegExp(unrelated));
});
