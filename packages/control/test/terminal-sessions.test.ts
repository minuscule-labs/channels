import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TerminalSessions, TERMINAL_REPLAY_BYTES, TERMINAL_MAX_INPUT_BYTES, TERMINAL_MAX_ATTACHMENTS, TERMINAL_MAX_SESSIONS_PER_CONVERSATION } from "../src/terminal-sessions.ts";

const scope = { identityId: "human-1", workspaceId: "workspace-1", conversationId: "conversation-1" };

function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (check()) { clearInterval(timer); resolve(); }
      else if (Date.now() - started > timeoutMs) { clearInterval(timer); reject(new Error("Timed out")); }
    }, 10);
  });
}

test("real PTY accepts input, resize, bounded replay, scope checks, and explicit stop", async t => {
  const sessions = new TerminalSessions();
  t.after(() => sessions.close());
  const created = sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
  const output: string[] = [];
  let ended = false;
  const attachment = sessions.attach(scope, created.id, 0, item => {
    if ("ended" in item) ended = true;
    else output.push(item.data);
  });
  sessions.resize(scope, created.id, 100, 30);
  sessions.input(scope, created.id, "printf '%s%s\\n' __PTY_ READY__\n");
  // Bash can emit prompt-control sequences directly before command output.
  // The split printf arguments keep this marker distinct from echoed input.
  await waitFor(() => output.join("").includes("__PTY_READY__\r\n"));
  assert.throws(() => sessions.input({ ...scope, conversationId: "conversation-2" }, created.id, "x"), /outside this resource scope/);

  sessions.input(scope, created.id, `node -e "process.stdout.write('x'.repeat(${TERMINAL_REPLAY_BYTES + 32_768}))"\n`);
  await waitFor(() => sessions.list(scope)[0]!.firstSequence > 1);
  const replay = sessions.attach(scope, created.id, 0, () => undefined);
  assert.equal(replay.gap, true);
  const page = sessions.readOutput(scope, created.id, 0);
  assert.equal(page.gap, true);
  assert.equal(page.more, true);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 65536);
  assert.ok(sessions.readOutput(scope, created.id, page.cursor).cursor > page.cursor);
  assert.throws(() => sessions.readOutput(scope, created.id, Number.MAX_SAFE_INTEGER), /cursor/);
  assert.ok(replay.replay.reduce((sum, item) => sum + Buffer.byteLength(item.data), 0) <= TERMINAL_REPLAY_BYTES);
  replay.detach();

  const stopped = sessions.stop(scope, created.id);
  assert.equal(stopped.state, "stopped");
  await waitFor(() => ended);
  attachment.detach();
  assert.notEqual(sessions.list(scope)[0]!.state, "running");
});

test("host shutdown stops running PTYs", async () => {
  const sessions = new TerminalSessions();
  sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
  await sessions.close();
  assert.equal(sessions.list(scope)[0]!.state, "stopped");
});


test("terminal validates create/resize/input/cursors and bounds active sessions and attachments", async t => {
  const sessions = new TerminalSessions();
  t.after(() => sessions.close());
  for (const dimensions of [{ cols: 0, rows: 24 }, { cols: 80, rows: 301 }, { cols: 2.5, rows: 24 }]) {
    assert.throws(() => sessions.create(scope, process.cwd(), dimensions), /dimensions/);
  }
  const first = sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
  for (const key of ["identityId", "workspaceId", "conversationId"] as const) {
    const other = { ...scope, [key]: "other" };
    assert.deepEqual(sessions.list(other), []);
    assert.throws(() => sessions.attach(other, first.id, 0, () => {}), /outside this resource scope/);
    assert.throws(() => sessions.resize(other, first.id, 80, 24), /outside this resource scope/);
    assert.throws(() => sessions.stop(other, first.id), /outside this resource scope/);
  }
  assert.throws(() => sessions.resize(scope, first.id, 501, 24), /dimensions/);
  assert.throws(() => sessions.input(scope, first.id, "x".repeat(TERMINAL_MAX_INPUT_BYTES + 1)), { status: 413 });
  assert.throws(() => sessions.input(scope, first.id, ""), { status: 400 });
  for (const cursor of [-1, Infinity, Number.MAX_SAFE_INTEGER + 1, first.nextSequence]) {
    assert.throws(() => sessions.attach(scope, first.id, cursor, () => {}), /cursor/);
  }
  const attachments = Array.from({ length: TERMINAL_MAX_ATTACHMENTS }, () => sessions.attach(scope, first.id, 0, () => {}));
  assert.throws(() => sessions.attach(scope, first.id, 0, () => {}), /attachments/);
  attachments[0]!.detach();
  sessions.attach(scope, first.id, 0, () => {}).detach();
  for (let index = 1; index < TERMINAL_MAX_SESSIONS_PER_CONVERSATION; index++) sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
  assert.throws(() => sessions.create(scope, process.cwd(), { cols: 80, rows: 24 }), /Too many/);
  assert.doesNotMatch(JSON.stringify(sessions.list(scope)), /identityId|cwd|process|replay|inputBytes/);
});

test("detach preserves process, reconnect replays only missing output, and ended sessions reject input", async t => {
  const sessions = new TerminalSessions();
  t.after(() => sessions.close());
  const first = sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
  const detached = sessions.attach(scope, first.id, 0, () => {});
  detached.detach();
  const cursor = sessions.list(scope)[0]!.nextSequence - 1;
  sessions.input(scope, first.id, "printf '%s%s\\n' __DETACH_ READY__\n");
  await waitFor(() => { const snapshot = sessions.attach(scope, first.id, cursor, () => {}); snapshot.detach(); return snapshot.replay.some(item => item.data.includes("__DETACH_READY__")); });
  // Inspect snapshots without accumulating live listeners.
  const attached = sessions.attach(scope, first.id, cursor, () => {});
  attached.detach();
  assert.ok(attached.replay.every(item => item.sequence > cursor));
  const all = sessions.attach(scope, first.id, 0, () => {});
  all.detach();
  assert.equal(all.gap, false);
  sessions.input(scope, first.id, "exit 7\n");
  await waitFor(() => sessions.list(scope)[0]!.state === "exited");
  const ended = sessions.attach(scope, first.id, 0, () => {});
  assert.equal(ended.session.exitCode, 7);
  assert.throws(() => sessions.input(scope, first.id, "x"), /ended/);
  assert.throws(() => sessions.resize(scope, first.id, 80, 24), /ended/);
  assert.equal(sessions.stop(scope, first.id).state, "exited");
});

test("explicit stop and host shutdown kill a separate job group that ignores TERM and HUP", async t => {
  for (const shutdown of [false, true]) {
    const sessions = new TerminalSessions();
    t.after(() => sessions.close());
    const root = await mkdtemp(join(tmpdir(), "terminal-child-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const pidFile = join(root, "pid");
    const first = sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
    const command = `node -e 'require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.on("SIGTERM",()=>{}); process.on("SIGHUP",()=>{}); setInterval(()=>{},1000)' &\n`;
    sessions.input(scope, first.id, command);
    let pid = 0;
    for (let attempt = 0; attempt < 100 && !pid; attempt++) {
      try { pid = Number(await readFile(pidFile, "utf8")); } catch {}
      if (!pid) await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.ok(pid, "background job started");
    t.after(() => { try { process.kill(pid, "SIGKILL"); } catch {} });
    if (shutdown) await sessions.close();
    else { sessions.stop(scope, first.id); await sessions.close(); }
    await waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    assert.throws(() => sessions.create(scope, process.cwd(), { cols: 80, rows: 24 }), /shutting down/);
  }
});


test("shell exit retains cleanup ownership of a normal surviving background job", async t => {
  // An unrelated process group must survive both cleanup paths.
  const unrelated = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
  await new Promise<void>((resolve, reject) => { unrelated.once("spawn", resolve); unrelated.once("error", reject); });
  t.after(() => { try { process.kill(-unrelated.pid!, "SIGKILL"); } catch {} });
  for (const action of ["stop", "shutdown"] as const) {
    const sessions = new TerminalSessions();
    t.after(() => sessions.close());
    const root = await mkdtemp(join(tmpdir(), "terminal-exit-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const readyFile = join(root, "ready");
    const first = sessions.create(scope, process.cwd(), { cols: 80, rows: 24 });
    // No daemonization/disown: this is an ordinary shell background job. Its
    // HUP handler makes survival of the shell's normal exit deterministic.
    const app = `process.on("SIGHUP",()=>{});process.on("SIGTERM",()=>{});const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>require("fs").writeFileSync(${JSON.stringify(readyFile)},JSON.stringify({pid:process.pid,port:s.address().port})))`;
    sessions.input(scope, first.id, `node -e '${app}' &\n`);
    let ready: { pid: number; port: number } | undefined;
    for (let attempt = 0; attempt < 200 && !ready; attempt++) {
      try { ready = JSON.parse(await readFile(readyFile, "utf8")); } catch {}
      if (!ready) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(ready, "background app started");
    const { pid, port } = ready;
    t.after(() => { try { process.kill(pid, "SIGKILL"); } catch {} });
    sessions.input(scope, first.id, "exit\nexit\n");
    await waitFor(() => sessions.list(scope)[0]!.state === "exited").catch(() => { throw new Error("Shell did not reach exited state"); });
    // This proves the app actually survived shell exit before escalation.
    process.kill(pid, 0);
    if (action === "shutdown") await sessions.close();
    else sessions.stop(scope, first.id);
    await waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } }).catch(() => { throw new Error("Owned job survived cleanup"); });
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once("error", reject); probe.listen(port, "127.0.0.1", resolve); });
    await new Promise<void>(resolve => probe.close(() => resolve()));
    process.kill(unrelated.pid!, 0);
  }
});


test("deletion fences parent and child terminals, waits for Stop cleanup and purges only their replay", async t => {
  const sessions = new TerminalSessions();
  t.after(() => sessions.close());
  const child = { ...scope, identityId: "other-human", conversationId: "child" };
  const outside = { ...scope, conversationId: "outside" };
  const terminal = sessions.create(child, process.cwd(), { cols: 80, rows: 24 });
  sessions.create(outside, process.cwd(), { cols: 80, rows: 24 });
  assert.throws(() => sessions.fenceConversationDeletion([scope.conversationId, "child"]), /Stop this Conversation/);
  assert.throws(() => sessions.purgeConversations(["child"]), /Stop this Conversation/);
  sessions.stop(child, terminal.id);
  const beforeDeletion = sessions.creationVersion();
  let release: (() => void) | undefined;
  await waitFor(() => {
    try { release = sessions.fenceConversationDeletion([scope.conversationId, "child"]); return true; }
    catch { return false; }
  });
  try {
    assert.throws(() => sessions.create(scope, process.cwd(), { cols: 80, rows: 24 }), /deletion is in progress/);
    assert.throws(() => sessions.create(child, process.cwd(), { cols: 80, rows: 24 }), /deletion is in progress/);
    sessions.purgeConversations([scope.conversationId, "child"]);
    assert.deepEqual(sessions.list(child), []);
    assert.throws(() => sessions.attach(child, terminal.id, 0, () => {}), /not found/);
    assert.equal(sessions.list(outside)[0]!.state, "running");
  } finally { release?.(); }
  assert.throws(() => sessions.create(child, process.cwd(), { cols: 80, rows: 24 }, beforeDeletion), /scope changed/);
});
