import assert from "node:assert/strict";
import test from "node:test";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { probeServerHarness } from "../src/hosted-harnesses.ts";
import {promisify} from "node:util";
import {fileURLToPath} from "node:url";
const execute=promisify(execFile);
test("hosted CLI help is explicit foreground/dedicated mode and does not load installed Runtime modules",async()=>{
  const result=await execute(process.execPath,[fileURLToPath(new URL("../src/hosted-cli.js",import.meta.url)),"--help"],{env:{...process.env,MINU_RUNTIME_ROOT:"/not-an-installed-runtime"}});
  assert.match(result.stdout,/minu-crew-hosted/);assert.match(result.stdout,/--data-dir/);assert.match(result.stdout,/--origin/);assert.match(result.stdout,/--agent/);
  assert.match(result.stdout,/--host/);assert.match(result.stdout,/127\.0\.0\.1/);
  assert.doesNotMatch(result.stdout,/--service-mode|--restart|--install/);
});
test("hosted CLI rejects unapproved bind addresses before Runtime or data startup",async()=>{
  await assert.rejects(execute(process.execPath,[fileURLToPath(new URL("../src/hosted-cli.js",import.meta.url)),"--data-dir","/not-used","--origin","http://127.0.0.1:47415","--cwd","/not-used","--host","localhost"],{env:{...process.env,MINU_RUNTIME_ROOT:"/not-an-installed-runtime"}}),error=>{
    assert.match((error as Error&{stderr:string}).stderr,/must be 127\.0\.0\.1/);return true;
  });
});

test("hosted CLI without agent flags initializes an empty hosted profile", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-empty-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const runtime = join(directory, "runtime.mjs"), state = join(directory, "state");
  await writeFile(join(directory, "team.html"), "<!doctype html>");
  await writeFile(runtime, `
    class Runtime {
      start() {} send() {} messages() {} status() {} startManaged() {}
      listManagedSessions() { return []; } resume() {} suspend() {} destroy() {}
    }
    export { Runtime as PiAgentRuntime, Runtime as ClaudeCodeAgentRuntime, Runtime as CodexAgentRuntime };`);
  const listener = createServer();
  await new Promise<void>(done => listener.listen(0, "127.0.0.1", done));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>(done => listener.close(() => done()));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/hosted-cli.js", import.meta.url)),
    "--origin", "http://127.0.0.1:" + port, "--port", String(port), "--cwd", directory, "--data-dir", state, "--web-dir", directory,
    "--runtime-module", runtime, "--codex-runtime-module", runtime, "--claude-code-runtime-module", runtime],
    { stdio: ["ignore", "pipe", "ignore"], timeout: 15000 });
  const closed = once(child, "close");
  try {
    const lines = createInterface({ input: child.stdout });
    const first = await lines[Symbol.asyncIterator]().next();
    assert.equal(first.done, false);
    assert.equal(JSON.parse(first.value).event, "listening");
    assert.deepEqual(JSON.parse(await readFile(join(state, "hosted-profile.json"), "utf8")).slots, []);
  } finally {
    child.kill("SIGTERM");
    await closed;
  }
});

test("harness discovery checks login without running a turn or assuming provider access", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-harnesses-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tool = (command: string, script: string) => writeFile(join(directory, command), "#!/bin/sh\n" + script + "\n", { mode: 0o700 });
  assert.equal(await probeServerHarness("codex", directory), "missing");
  await tool("codex", '[ "$*" = "login status" ] || exit 2\necho "Logged in" >&2');
  assert.equal(await probeServerHarness("codex", directory), "signed-in");
  await tool("codex", 'echo "Not logged in" >&2\nexit 1');
  assert.equal(await probeServerHarness("codex", directory), "signed-out");
  await tool("claude", `[ "$*" = "auth status --json" ] || exit 2
echo '{"loggedIn":true,"email":"private@example.test"}'`);
  assert.equal(await probeServerHarness("claude-code", directory), "signed-in");
  await tool("claude", `echo '{"loggedIn":false}'\nexit 1`);
  assert.equal(await probeServerHarness("claude-code", directory), "signed-out");
  await tool("claude", "echo 'unexpected status'");
  assert.equal(await probeServerHarness("claude-code", directory), "unknown");
  await tool("pi", "exit 2");
  assert.equal(await probeServerHarness("pi", directory), "unknown");
});
