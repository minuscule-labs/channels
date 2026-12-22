import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync, linkSync, symlinkSync, unlinkSync, statfsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { renderInstall } from "../scripts/render-install.mjs";
import { assertRootControlled, inside } from "../scripts/install-config.mjs";
const pin = JSON.parse(readFileSync(new URL("../../../runtime-source.json", import.meta.url))).commit;
const root = mkdtempSync(join(realpathSync(tmpdir()), "crew-diagnostics-"));
const config = { origin: "https://sensitive.example.com", crewCommit: "a".repeat(40), runtimeCommit: pin, project: "SECRET_PROJECT", agents: ["PRIVATE_AGENT=pi"], nodePath: process.execPath, pnpmPath: process.execPath };
const bundle = join(root, "bundle"); renderInstall(config, bundle);
const { diagnostics, boundedCommand, readStatus, privateLogPermissions, diskInventory, assertExecutable } = await import(pathToFileURL(join(bundle, "diagnostics.mjs")));
const { requiredAssets } = await import(pathToFileURL(join(bundle, "start.mjs")));
test.after(() => rmSync(root, { recursive: true, force: true }));
const secret = "NEVER-EMIT-OWNER-PROOF-PASSWORD-BODY-LOG";
function put(path, content = "fixture", mode = 0o644) { mkdirSync(dirname(path), { recursive: true, mode: 0o755 }); writeFileSync(path, content, { mode }); chmodSync(path, mode); }
function installation() {
  const directory = mkdtempSync(join(root, "host-")), installRoot = join(directory, "install"), release = join(installRoot, "releases", config.crewCommit), dataRoot = join(directory, "data"), logRoot = join(directory, "logs"), configPath = join(directory, "app.json");
  for (const asset of requiredAssets) put(join(release, asset));
  put(join(release, "crew/runtime-source.json"), JSON.stringify({ commit: pin }));
  put(join(release, "release.json"), JSON.stringify({ crewCommit: config.crewCommit, runtimeCommit: pin, nodeVersion: process.version, pnpmVersion: "8.15.5" }));
  symlinkSync(release, join(installRoot, "current"));
  mkdirSync(join(dataRoot, "projects", config.project), { recursive: true, mode: 0o755 });
  put(join(dataRoot, "untouched-state"), secret, 0o600);
  const pnpmPath = join(directory, "bin/pnpm"); put(pnpmPath, "#!/bin/sh\nexit 99\n", 0o755);
  put(configPath, JSON.stringify({ ...config, pnpmPath }), 0o640); mkdirSync(logRoot, { mode: 0o700 }); put(join(logRoot, "private.log"), secret, 0o600);
  const executables = { "/usr/local/lib/minucrew/check-data.sh": join(directory, "bin/check-data.sh"), "/usr/bin/systemctl": join(directory, "bin/systemctl") };
  for (const path of Object.values(executables)) put(path, "#!/bin/sh\nexit 0\n", 0o755);
  const controlFailures = [], executableChecks = [], commands = [], options = { configPath, installRoot, dataRoot, logRoot, logUid: process.getuid(), checkControl(path, settings = {}) {
    if (path === process.execPath || path === realpathSync(process.execPath)) return; // Only the actual Node system binary is an explicit fixture trust boundary.
    try {
      assert.ok(path === directory || inside(directory, path), "Fixture metadata must remain inside its explicit authority boundary");
      assertRootControlled(path, { ...settings, uid: process.getuid(), boundary: directory });
    } catch (error) { controlFailures.push(path); throw error; }
  }, checkExecutable(binary) {
    executableChecks.push(binary); assert.ok(Object.hasOwn(executables, binary));
    assertExecutable(executables[binary], (path, settings = {}) => assertRootControlled(path, { ...settings, uid: process.getuid(), boundary: directory }));
  }, command: async (binary, args, settings) => { commands.push({ binary, args, settings }); return { ok: true, exit: 0, value: secret }; }, http: async () => "ok", filesystem: () => ({ bsize: 4096n, blocks: 26214400n, bavail: 13107200n }) };
  return { directory, release, options, commands, executables, executableChecks, pnpmPath, controlFailures };
}
async function server(handler, operation) {
  const sockets = new Set(), service = createServer(handler);
  service.on("connection", socket => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); });
  await new Promise(resolve => service.listen(0, "127.0.0.1", resolve));
  try { await operation(service.address().port); } finally { for (const socket of sockets) socket.destroy(); await new Promise(resolve => service.close(resolve)); }
}
function safe(result) {
  const serialized = JSON.stringify(result);
  for (const value of [secret, config.origin, config.project, config.agents[0], "PASSWORD", "sessionId", "accountName"]) assert.equal(serialized.includes(value), false);
  assert.deepEqual(Object.keys(result).sort(), ["checks", "disks", "inventory", "schema", "status"]);
  for (const info of Object.values(result.disks)) for (const value of Object.values(info)) assert.ok(Number.isFinite(value) && value >= 0);
  return serialized;
}
test("real loopback HTTP fixes Host and accepts only unauthenticated bounded status without echoing bodies", async () => {
  await server((request, response) => { assert.equal(request.headers.host, "sensitive.example.com"); assert.equal(request.headers.cookie, undefined); assert.equal(request.url, "/team/api/status"); response.end(JSON.stringify({ setupRequired: false, session: null })); }, async port => assert.equal(await readStatus(config.origin, { port }), "ok"));
  for (const body of [JSON.stringify({ setupRequired: false, session: { accountName: secret } }), JSON.stringify({ setupRequired: true, session: null, secret }), secret]) {
    await server((request, response) => response.end(body), async port => assert.equal(await readStatus(config.origin, { port }), "http-invalid"));
  }
  await server((request, response) => { response.writeHead(302, { location: `https://invalid.example/${secret}` }); response.end(secret); }, async port => assert.equal(await readStatus(config.origin, { port }), "http-status"));
  await server((request, response) => response.end(secret.repeat(1000)), async port => assert.equal(await readStatus(config.origin, { port }), "http-response-too-large"));
});
test("native loopback probe verifies the public TLS name and trust chain", async t => {
  const cert = join(root, "cert.pem"), key = join(root, "key.pem"), conf = join(root, "cert.cnf");
  put(conf, "[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN=crew.test\n[ext]\nsubjectAltName=DNS:crew.test\n");
  execFileSync("openssl", ["req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-config", conf,
    "-keyout", key, "-out", cert], {stdio:"pipe"});
  const service = createHttpsServer({cert:readFileSync(cert),key:readFileSync(key)}, (req,res) => {
    assert.equal(req.headers.host, "crew.test:8443");
    assert.equal(req.socket.servername, "crew.test");
    res.end(JSON.stringify({setupRequired:false,session:null}));
  });
  await new Promise(resolve => service.listen(0, "127.0.0.1", resolve));
  t.after(() => service.close());
  const port = service.address().port;
  assert.equal(await readStatus("https://crew.test:8443", {port,tls:true}), "http-unreachable");
  // Scope the test trust root to one throwaway process.
  const script = `
    import { readStatus } from ${JSON.stringify(pathToFileURL(join(bundle, "diagnostics.mjs")).href)};
    for (const name of ["crew.test", "wrong.test"]) {
      console.log(await readStatus("https://" + name + ":8443", {port:${port},tls:true}));
    }`;
  const probe = await boundedCommand(process.execPath, ["--input-type=module", "-e", script], {env:{NODE_EXTRA_CA_CERTS:cert}});
  assert.equal(probe.value, "ok\nhttp-unreachable");
});
test("HTTP deadline is absolute even while response bytes keep arriving", async () => {
  await server((request, response) => { response.writeHead(200); const interval = setInterval(() => response.write(" "), 10); response.once("close", () => clearInterval(interval)); }, async port => {
    const started = Date.now(); assert.equal(await readStatus(config.origin, { port, deadlineMs: 100 }), "http-timeout"); assert.ok(Date.now() - started < 1500);
  });
});
test("actual bounded subprocess has fixed cwd, no inherited HOME/credentials, and suppresses timeout/oversized output", async () => {
  const prior = process.env.CREW_DIAGNOSTIC_TEST_SECRET; process.env.CREW_DIAGNOSTIC_TEST_SECRET = secret;
  try {
    const clean = await boundedCommand(process.execPath, ["-e", "console.log(JSON.stringify({cwd:process.cwd(),home:process.env.HOME??null,secret:process.env.CREW_DIAGNOSTIC_TEST_SECRET??null,path:process.env.PATH}))"]);
    assert.equal(clean.ok, true); assert.deepEqual(JSON.parse(clean.value), { cwd: "/", home: null, secret: null, path: "/usr/local/bin:/usr/bin:/bin" });
    const timeout = await boundedCommand(process.execPath, ["-e", "setInterval(()=>{},10)"], { timeout: 100 }); assert.equal(timeout.ok, false); assert.equal(timeout.value, "");
    const large = await boundedCommand(process.execPath, ["-e", `console.log(${JSON.stringify(secret)}.repeat(1000))`], { maxBuffer: 100 }); assert.equal(large.ok, false); assert.equal(large.value, "");
  } finally { if (prior === undefined) delete process.env.CREW_DIAGNOSTIC_TEST_SECRET; else process.env.CREW_DIAGNOSTIC_TEST_SECRET = prior; }
});
test("real receipt and private permission boundaries yield only validated inventory and no state/log mutation", async () => {
  const { options, commands, release, pnpmPath, controlFailures } = installation();
  const before = readFileSync(join(options.dataRoot, "untouched-state")), log = readFileSync(join(options.logRoot, "private.log"));
  const result = await diagnostics(options); safe(result); assert.equal(result.status, "healthy", JSON.stringify({ checks: result.checks, fixtureControlFailures: controlFailures }));
  assert.deepEqual(result.inventory, { privateLogFiles: 1, crewCommit: config.crewCommit, runtimeCommit: pin, nodeVersion: process.version, buildPnpmVersion: "8.15.5" });
  assert.deepEqual(commands.map(item => [item.binary, item.args]), [["/usr/local/lib/minucrew/check-data.sh", []], ["/usr/bin/systemctl", ["is-active", "--quiet", "minucrew.service"]], ["/usr/bin/systemctl", ["is-active", "--quiet", "caddy.service"]]]);
  for (const { settings } of commands) { assert.equal(settings.timeout, 3000); assert.equal(settings.maxBuffer, 8192); assert.equal(settings.env.HOME, undefined); }
  assert.equal(commands.some(item => item.binary === pnpmPath), false, "Build pnpm metadata must not execute the fixture tool");
  assert.deepEqual(readFileSync(join(options.dataRoot, "untouched-state")), before); assert.deepEqual(readFileSync(join(options.logRoot, "private.log")), log);
  assert.ok(diskInventory(statfsSync(options.dataRoot, { bigint: true })).totalBytes > 0);
  for (const number of [1, 2, 3]) put(join(options.logRoot, `private.log.${number}`), secret, 0o600);
  assert.equal(privateLogPermissions(options.logRoot, process.getuid()), 4);
  for (const number of [1, 2, 3]) unlinkSync(join(options.logRoot, `private.log.${number}`));
  chmodSync(join(options.logRoot, "private.log"), 0o644); assert.equal((await diagnostics(options)).checks.privateLogs, "private-log-permissions"); chmodSync(join(options.logRoot, "private.log"), 0o600);
  linkSync(join(options.logRoot, "private.log"), join(options.logRoot, "private.log.1")); assert.throws(() => privateLogPermissions(options.logRoot, process.getuid())); unlinkSync(join(options.logRoot, "private.log.1"));
  symlinkSync(join(options.logRoot, "private.log"), join(options.logRoot, "private.log.1")); assert.throws(() => privateLogPermissions(options.logRoot, process.getuid())); unlinkSync(join(options.logRoot, "private.log.1"));
  const maintenanceFence=join(dirname(options.configPath),"maintenance-incomplete.json");put(maintenanceFence,secret,0o600);
  const fenced=await diagnostics(options);safe(fenced);assert.equal(fenced.checks.installation,"installation-invalid");assert.equal(fenced.inventory.crewCommit,undefined);unlinkSync(maintenanceFence);
  put(join(release, "release.json"), JSON.stringify({ crewCommit: config.crewCommit, runtimeCommit: "f".repeat(40), nodeVersion: process.version, pnpmVersion: "8.15.5", secret }));
  const mismatch = await diagnostics(options); safe(mismatch); assert.equal(mismatch.checks.installation, "installation-invalid"); assert.equal(mismatch.inventory.crewCommit, undefined);
});
test("fixture pnpm metadata is local and symlink target validation exposes an untrusted system-tool boundary", async () => {
  const { directory, options, pnpmPath, controlFailures, commands } = installation();
  const original = readFileSync(options.configPath, "utf8"), external = join(root, "outside-host-tool/pnpm");
  put(external, "#!/bin/sh\nexit 99\n", 0o755);
  const alias = join(directory, "bin/pnpm-alias"); symlinkSync(external, alias);
  // Models the old env-only exemption: an accepted literal tool path can
  // resolve to a different platform-specific binary outside fixture authority.
  writeFileSync(options.configPath, JSON.stringify({ ...JSON.parse(original), pnpmPath: alias }));
  const rejected = await diagnostics(options); assert.equal(rejected.checks.installation, "installation-invalid");
  assert.ok(controlFailures.includes(realpathSync(external)), JSON.stringify(controlFailures));
  writeFileSync(options.configPath, original); controlFailures.length = 0;
  const accepted = await diagnostics(options); assert.equal(accepted.status, "healthy", JSON.stringify({ checks: accepted.checks, fixtureControlFailures: controlFailures }));
  assert.equal(commands.some(item => [pnpmPath, alias, external].includes(item.binary)), false);
});
test("health checks select local HTTP or verified HTTPS without probing an unconfigured proxy", async () => {
  for (const ingress of ["external", "native", "caddy"]) {
    const {options,commands} = installation();
    const native = ingress === "native";
    const origin = config.origin + (native ? ":8443" : "");
    writeFileSync(options.configPath, JSON.stringify({...JSON.parse(readFileSync(options.configPath)), ingress, origin}));
    if (native) {
      put(join(dirname(options.configPath), "tls/fullchain.pem"));
      put(join(dirname(options.configPath), "tls/privkey.pem"), secret, 0o640);
    }
    const calls = [];
    const result = await diagnostics({...options, http: async (...args) => { calls.push(args); return "ok"; }});
    safe(result);
    assert.equal(result.status, "healthy");
    assert.deepEqual(calls, [[origin, {tls:native}]]);
    assert.equal(commands.some(({args}) => args.includes("caddy.service")), ingress === "caddy");
    assert.equal(Object.hasOwn(result.checks, "proxy"), ingress === "caddy");
  }
});
test("root/data low space degrade safely; guard/config/command/transport failures still report fixed useful codes", async () => {
  const { options } = installation();
  const low = await diagnostics({ ...options, filesystem: () => ({ bsize: 4096n, blocks: 26214400n, bavail: 1n }) }); safe(low); assert.equal(low.status, "degraded", JSON.stringify(low.checks)); assert.equal(low.checks.rootDisk, "root_disk_low"); assert.equal(low.checks.dataDisk, "data_disk_low");
  const failed = await diagnostics({ ...options, command: async () => { throw new Error(secret); }, http: async () => secret, filesystem: () => { throw new Error(secret); } }); safe(failed); assert.equal(failed.status, "unhealthy"); assert.equal(failed.checks.dataDisk, "data-disk-not-checked"); assert.equal(failed.checks.http, "http-invalid"); assert.equal(failed.checks.rootDisk, "root-disk-unavailable");
  writeFileSync(options.configPath, secret); const invalid = await diagnostics({ ...options, http: async () => { assert.fail("No HTTP request without validated origin"); } }); safe(invalid); assert.equal(invalid.checks.configuration, "configuration-invalid"); assert.equal(invalid.checks.http, "http-not-checked"); assert.equal(invalid.checks.service, "ok");
  assert.throws(() => diskInventory({ bsize: 4096n, blocks: 1n, bavail: 2n }));
});
test("root probe refuses an actually writable helper or unsafe executable target before command invocation", async () => {
  const { options, commands, executables, executableChecks } = installation();
  const helper = executables["/usr/local/lib/minucrew/check-data.sh"];
  chmodSync(helper, 0o775);
  const writable = await diagnostics(options); safe(writable);
  assert.equal(writable.checks.data, "data-not-ready"); assert.equal(writable.checks.dataDisk, "data-disk-not-checked");
  assert.equal(commands.some(item => item.binary === "/usr/local/lib/minucrew/check-data.sh"), false);
  assert.equal(executableChecks.filter(path => path === "/usr/bin/systemctl").length, 1);
  chmodSync(helper, 0o644); commands.length = 0;
  assert.equal((await diagnostics(options)).checks.data, "data-not-ready"); assert.equal(commands.some(item => item.binary === "/usr/local/lib/minucrew/check-data.sh"), false);
  chmodSync(helper, 0o755);
  const target = executables["/usr/bin/systemctl"], alias = join(dirname(target), "systemctl-link");
  symlinkSync(target, alias);
  const control = (path, settings = {}) => assertRootControlled(path, { ...settings, uid: process.getuid(), boundary: dirname(dirname(target)) });
  assertExecutable(alias, control); chmodSync(target, 0o777); assert.throws(() => assertExecutable(alias, control));
});
