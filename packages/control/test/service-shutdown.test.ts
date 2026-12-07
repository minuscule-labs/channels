import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { Socket, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { acquireConversationsDataDirectoryLock } from "../src/local-paths.ts";
import { requestServiceRestart } from "../src/service-restart.ts";

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function until(check: () => Promise<boolean>, message: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!await check()) {
    assert.ok(Date.now() < deadline, message);
    await delay(10);
  }
}

for (const { action, concurrentSignal } of [
  { action: "stop_for_update", concurrentSignal: false },
  { action: "restart", concurrentSignal: false },
  { action: "stop_for_update", concurrentSignal: true },
] as const) {
  test(concurrentSignal ? "SIGTERM during update shutdown waits for the original cleanup"
    : `service ${action} exits and releases data despite an unfinished control request`, { timeout: 30_000 }, async t => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "channels-service-shutdown-")));
    const data = join(root, "data"), web = join(root, "web"), runtime = join(root, "offline.mjs"), temporary = join(root, "tmp");
    await Promise.all([mkdir(web), mkdir(join(root, "home")), mkdir(temporary)]);
    await writeFile(join(web, "index.html"), "<!doctype html><title>Shutdown fixture</title>");
    // No native CLI, model, network provider or personal configuration is used.
    await writeFile(runtime, `class Offline {
      async listManagedSessions() { return []; }
      async status() { return "offline"; }
      async start() { throw new Error("Unexpected model admission"); }
      async startManaged() { throw new Error("Unexpected model admission"); }
      async send() { throw new Error("Unexpected model admission"); }
      async messages() { return []; }
      async resume() { throw new Error("Unexpected native resume"); }
      async suspend() {} async destroy() {}
    }
    export { Offline as PiAgentRuntime, Offline as CodexAgentRuntime, Offline as ClaudeCodeAgentRuntime };`);
    const ports = new Set<number>();
    while (ports.size < 3) ports.add(await freePort());
    const [conversationsPort, controlPort, webPort] = [...ports];
    const child = spawn(process.execPath, [
      ...(concurrentSignal ? ["--import", fileURLToPath(new URL("./fixtures/service-close-gate.js", import.meta.url))] : []),
      fileURLToPath(new URL("../src/local-cli.js", import.meta.url)), "run",
      "--service-mode", "--no-open", "--data-dir", data, "--web-dir", web,
      "--conversations-port", String(conversationsPort), "--control-port", String(controlPort), "--web-port", String(webPort),
      "--runtime-module", runtime, "--codex-runtime-module", runtime, "--claude-code-runtime-module", runtime], {
      env: { PATH: process.env.PATH, HOME: join(root, "home"), TMPDIR: temporary,
        ...(concurrentSignal ? { MINU_TEST_SERVICE_ROOT: root } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = once(child, "exit");
    let diagnostics = "";
    for (const stream of [child.stdout, child.stderr]) stream!.on("data", chunk => { diagnostics = (diagnostics + chunk).slice(-8_192); });
    const socket = new Socket();
    t.after(async () => {
      socket.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
      await rm(root, { recursive: true, force: true });
    });
    await until(async () => {
      assert.equal(child.exitCode, null, `Service exited during startup: ${diagnostics}`);
      return readFile(join(data, "run/open/ready.json"), "utf8").then(() => true, () => false);
    }, "Service did not become ready");
    // An accepted TCP connection with incomplete HTTP headers is not an idle
    // keep-alive connection. closeIdleConnections alone cannot retire it.
    socket.connect({ port: controlPort!, host: "127.0.0.1" });
    socket.on("error", () => {});
    await once(socket, "connect");
    socket.write("GET /local/health HTTP/1.1\r\nHost: localhost\r\n");
    const result = await requestServiceRestart(data, {
      action, waitForIdle: true, timeoutMs: 10_000, intervalMs: 5,
      ...(action === "stop_for_update" ? { onUpdateStopClaimed() {} } : {}),
    });
    assert.equal(result.status, "ready");
    if (concurrentSignal) {
      const exists = (name: string) => readFile(join(root, name)).then(() => true, () => false);
      await until(() => exists("cleanup-entered"), "Cleanup did not reach the data lock");
      await assert.rejects(acquireConversationsDataDirectoryLock(data), /already using data directory/);
      child.kill("SIGTERM");
      await until(() => exists("signal-observed"), "Child did not receive SIGTERM");
      assert.equal(await Promise.race([exited.then(() => "exited"), delay(150, "waiting")]), "waiting",
        "A concurrent shutdown must not exit before the first cleanup finishes");
      await writeFile(join(root, "release-cleanup"), "continue");
    }
    await until(async () => child.exitCode !== null, "Quiesced service must physically exit", 5_000);
    assert.deepEqual(await exited, [action === "restart" ? 75 : 0, null]);
    await until(async () => socket.destroyed, "Owned control connections must close");
    assert.throws(() => process.kill(child.pid!, 0), { code: "ESRCH" });
    await assert.rejects(readFile(join(data, "run/instance.lock/owner.json")), { code: "ENOENT" });
    await assert.rejects(readFile(join(data, "run/open/ready.json")), { code: "ENOENT" });
    const registrations = (await readdir(temporary)).filter(name => name.startsWith("minu-channels-install-"));
    assert.equal(registrations.length, 1, "Child must use its isolated installation registration");
    assert.equal((await readdir(join(temporary, registrations[0]!))).some(name => name.startsWith(`instance-${child.pid}-`)), false,
      "The installation must no longer report this service as live");
    const lock = await acquireConversationsDataDirectoryLock(data);
    await lock.release();
  });
}
