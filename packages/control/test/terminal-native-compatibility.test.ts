import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";

const execute = promisify(execFile);
const require = createRequire(import.meta.url);

async function packageRoot(name: string): Promise<string> {
  const resolver = name === "@libsql/client" || name === "drizzle-orm"
    ? createRequire(resolve("packages/storage-drizzle/package.json")) : require;
  const specifier = name === "@modelcontextprotocol/sdk" ? `${name}/server/mcp.js` : name;
  let directory = dirname(resolver.resolve(specifier));
  for (;;) {
    try { if (JSON.parse(await readFile(join(directory, "package.json"), "utf8")).name === name) return directory; } catch {}
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`Package not found: ${name}`);
    directory = parent;
  }
}

test("script-disabled installed layout keeps CLI and control usable without native terminals", { skip: process.platform === "win32", timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "terminal-native-layout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = join(root, "package");
  const bin = join(fixture, "dist", "bin");
  await mkdir(bin, { recursive: true });
  const native = await packageRoot("node-pty");
  const nodePty = join(fixture, "node_modules", "node-pty");
  await mkdir(nodePty, { recursive: true });
  // Actual 1.1.0 JS loader, deliberately without build/prebuild native artifacts,
  // modeling the Linux layout under --ignore-scripts on this macOS test host.
  await cp(join(native, "lib"), join(nodePty, "lib"), { recursive: true });
  const nativeManifest = JSON.parse(await readFile(join(native, "package.json"), "utf8"));
  // node-addon-api is build-time headers only; omit it to keep this fixture offline.
  await writeFile(join(nodePty, "package.json"), JSON.stringify({ ...nativeManifest, dependencies: {} }));
  await writeFile(join(fixture, "package.json"), JSON.stringify({
    name: "@minu/channels", version: "1.2.3", type: "module",
    bin: { "minu-channels": "dist/bin/minu-channels.js" },
    dependencies: { "node-pty": nativeManifest.version }, bundledDependencies: ["node-pty"],
    scripts: { install: "node -e \"require('fs').writeFileSync('install-script-ran','unexpected')\"" },
  }));
  // Same external dependency boundary as the release CLI; this does not build
  // Runtime adapters or produce/install a real release artifact.
  const external = ["@libsql/client", "@libsql/client/*", "drizzle-orm", "drizzle-orm/*", "@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*", "node-pty", "node-pty/*", "ws", "playwright-core", "playwright-core/*", "zod", "zod/*"];
  const common = { bundle: true, platform: "node" as const, format: "esm" as const, target: "node22", external, logLevel: "silent" as const };
  await build({ ...common, entryPoints: [resolve("packages/control/dist/src/local-cli.js")], outfile: join(bin, "minu-channels.js") });
  await build({ ...common, stdin: { contents: `export { BrowserSessions } from "./browser-sessions.js"; export { TerminalSessions } from "./terminal-sessions.js"; export { createLocalControlHttpServer, LocalControlService, LocalControlBrowserSessions } from "./server.js";`, resolveDir: resolve("packages/control/dist/src") }, outfile: join(fixture, "dist", "terminal-host.js") });
  const artifact = join(root, "layout-fixture.tgz");
  await execute("tar", ["-czf", artifact, "-C", root, "package"]);
  const prefix = join(root, "prefix");
  // Exact updater install arguments, scoped to a disposable prefix and offline.
  await execute("npm", ["install", "-g", "--ignore-scripts", artifact], { env: { ...process.env, npm_config_prefix: prefix, npm_config_offline: "true", npm_config_audit: "false", npm_config_fund: "false" }, timeout: 15_000 });
  const installed = join(prefix, "lib", "node_modules", "@minu", "channels");
  await assert.rejects(readFile(join(installed, "install-script-ran")), { code: "ENOENT" });
  // Reuse only this checkout's already-installed unrelated external dependencies.
  // node-pty itself must resolve from the newly installed incomplete fixture.
  for (const name of ["@libsql/client", "drizzle-orm", "@modelcontextprotocol/sdk", "ws", "zod"]) {
    const target = join(installed, "node_modules", name);
    await mkdir(dirname(target), { recursive: true });
    await symlink(await packageRoot(name), target, "dir");
  }
  const probe = join(installed, "probe.mjs");
  await writeFile(probe, `
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { BrowserSessions, TerminalSessions, createLocalControlHttpServer, LocalControlService, LocalControlBrowserSessions } from "./dist/terminal-host.js";
const require = createRequire(import.meta.url);
assert.throws(() => require("node-pty"));
const terminals = new TerminalSessions();
assert.equal(new BrowserSessions("/nonexistent/browser-fixture").support().state, "unavailable");
assert.deepEqual(terminals.list({identityId:"human",workspaceId:"workspace",conversationId:"conversation"}), []);
assert.equal(terminals.support().state, "unavailable");
assert.throws(() => terminals.create({identityId:"human",workspaceId:"workspace",conversationId:"conversation"},process.cwd(),{cols:80,rows:24}), {status:409});
const browserSessions = new LocalControlBrowserSessions({browserUrl:"http://127.0.0.1:5174/",currentHumanIdentityId:"human"});
const service = new LocalControlService({conversations:{async getConversation(id){return {id,workspaceId:"workspace",participants:[]}}},bindings:{async listConversationBindings(){return[]}},runtimes:{}});
const server = await createLocalControlHttpServer({service,port:0,browserSessions,terminalSessions:terminals,async resolveTerminalScope(id){return {workspaceId:"workspace",conversationId:id,cwd:process.cwd()}}});
try {
 const launch=await fetch(browserSessions.issueLaunchUrl(server.endpoint),{redirect:"manual"});
 const headers={cookie:launch.headers.get("set-cookie").split(";",1)[0]};
 assert.equal((await fetch(server.endpoint+"/local/health",{headers})).status,200);
 const list=await fetch(server.endpoint+"/local/conversations/conversation/terminals",{headers});
 assert.equal(list.status,200);
 const result=await list.json();
 assert.equal(result.support.state,"unavailable");
 assert.match(result.support.message,/Script-disabled updates/);
 assert.deepEqual(result.sessions,[]);
 const create=await fetch(server.endpoint+"/local/conversations/conversation/terminals",{method:"POST",headers:{...headers,"content-type":"application/json"},body:"{}"});
 assert.equal(create.status,409);
 assert.match((await create.json()).error,/Native terminal adapter unavailable/);
} finally { await terminals.close(); await server.close(); }
console.log("control remains usable; native terminals explicitly unavailable");
`);
  for (const layout of ["missing-binary", "missing-package"]) {
    if (layout === "missing-package") await rm(join(installed, "node_modules", "node-pty"), { recursive: true });
    const version = await execute(process.execPath, [join(installed, "dist", "bin", "minu-channels.js"), "--version"]);
    assert.equal(version.stdout.trim(), "1.2.3");
    const help = await execute(process.execPath, [join(installed, "dist", "bin", "minu-channels.js"), "--help"]);
    assert.match(help.stdout, /Usage:/);
    const result = await execute(process.execPath, [probe], { cwd: installed, timeout: 5_000 });
    assert.match(result.stdout, /control remains usable; native terminals explicitly unavailable/);
  }
});
