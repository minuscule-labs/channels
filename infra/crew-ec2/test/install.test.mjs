import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, realpathSync, existsSync, lstatSync, readdirSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import test from "node:test";
import { renderInstall } from "../scripts/render-install.mjs";
import { validateInstallConfig, assertRootControlled } from "../scripts/install-config.mjs";

const runtimePin = JSON.parse(readFileSync(new URL("../../../runtime-source.json", import.meta.url), "utf8")).commit;
const configuration = { origin: "https://crew.example.com", crewCommit: "a".repeat(40), runtimeCommit: runtimePin, project: "demo", agents: ["builder=codex", "reviewer=claude-code"], nodePath: process.execPath, pnpmPath: "/usr/bin/env" };
function fixture() { return mkdtempSync(join(realpathSync(tmpdir()), "crew-install-")); }
function put(path, content = "fixture") { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); }
function clean(root) { const writable = path => { const stat = lstatSync(path); if (stat.isDirectory()) { chmodSync(path, 0o700); for (const name of readdirSync(path)) writable(join(path, name)); } else if (!stat.isSymbolicLink()) chmodSync(path, 0o600); }; writable(root); rmSync(root, { recursive: true, force: true }); }
function freeze(root) { const walk = path => { const info = lstatSync(path); if (info.isDirectory()) { for (const name of readdirSync(path)) walk(join(path, name)); chmodSync(path, 0o555); } else if (!info.isSymbolicLink()) chmodSync(path, 0o444); }; walk(root); chmodSync(root, 0o755); /* Non-root macOS fixture can rename its simulated root-owned top directory. */ }
function git(root, ...args) { return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
function repository(path, files) { mkdirSync(path); git(path, "init"); for (const [name, content] of Object.entries(files)) put(join(path, name), content); git(path, "add", "."); git(path, "commit", "-m", "fixture"); return git(path, "rev-parse", "HEAD"); }

test("rendered install validates authority inputs and refuses existing output", () => {
  const root = fixture();
  try {
    for (const delta of [{ origin: "http://crew.example.com" }, { origin: "https://crew.example.com/path" }, { origin: "https://crew.example.com:8443" }, { project: "../escape" }, { agents: ["same=codex", "same=pi"] }, { nodePath: "/bin/node;echo" }, { providerKey: "never serialize" }]) assert.throws(() => validateInstallConfig({ ...configuration, ...delta }));
    assert.throws(() => renderInstall({ ...configuration, runtimeCommit: "f".repeat(40) }, join(root, "bad")));
    renderInstall({ ...configuration, agents: [] }, join(root, "empty"));
    assert.deepEqual(JSON.parse(readFileSync(join(root, "empty/app.json"))).agents, []);
    renderInstall(configuration, join(root, "bundle"));
    assert.equal(JSON.parse(readFileSync(join(root, "bundle/app.json"))).ingress, "external");
    assert.equal(existsSync(join(root, "bundle/Caddyfile")), false);
    assert.equal(existsSync(join(root, "bundle/caddy-minucrew.conf")), false);
    assert.throws(() => renderInstall({ ...configuration, ingress: "unknown" }, join(root,"unknown")));
    assert.throws(() => renderInstall({ ...configuration, ingress: "native" }, join(root,"missing-port")));
    assert.throws(() => renderInstall({ ...configuration, ingress: "native", origin: configuration.origin + ":47415" }, join(root,"http-port")));
    assert.throws(() => renderInstall(configuration, join(root, "bundle")));
    assert.equal(lstatSync(join(root, "bundle/app.json")).mode & 0o777, 0o600);
    assert.ok(readFileSync(join(root, "bundle/minucrew.service"), "utf8").includes(process.execPath));
    const rotation = readFileSync(join(root, "bundle/minucrew-logrotate"), "utf8");
    // The permission probe's bounded numbered filenames must not inherit a
    // machine-wide compressed/date-based naming policy.
    assert.match(rotation, /^\s*nocompress\s*$/m); assert.match(rotation, /^\s*nodateext\s*$/m);
    // strict would remount the data disk ro in this unit's namespace and make
    // the unchanged EBS rw-readiness guard report a false failure.
    assert.match(readFileSync(join(root, "bundle/minucrew-health.service"), "utf8"), /^ProtectSystem=full$/m);
  } finally { clean(root); }
});
test("root-control checking permits an owned selector symlink but rejects writable files and symlink parents", () => {
  const root = fixture(), uid = process.getuid();
  try {
    mkdirSync(join(root, "release")); put(join(root, "release/file")); symlinkSync(join(root, "release"), join(root, "current"));
    assertRootControlled(join(root, "current"), { uid, boundary: root, allowLeafSymlink: true });
    assert.throws(() => assertRootControlled(join(root, "current"), { uid, boundary: root }));
    assert.throws(() => assertRootControlled(join(root, "current/file"), { uid, boundary: root }));
    chmodSync(join(root, "release/file"), 0o666);
    assert.throws(() => assertRootControlled(join(root, "release/file"), { uid, boundary: root }));
  } finally { clean(root); }
});
test("launcher validates receipt/data/assets and preserves exact argv, environment and signal forwarding", async () => {
  const root = fixture();
  try {
    const bundle = join(root, "bundle"); renderInstall(configuration, bundle);
    const { prepareLaunch, startCrew, requiredAssets } = await import(pathToFileURL(join(bundle, "start.mjs")));
    const release = join(root, "installation/releases", configuration.crewCommit), data = join(root, "data");
    for (const asset of requiredAssets) put(join(release, asset));
    put(join(release, "crew/runtime-source.json"), JSON.stringify({ commit: runtimePin }));
    put(join(release, "release.json"), JSON.stringify({ ...configuration, nodeVersion: process.version }));
    mkdirSync(join(data, "projects/demo"), { recursive: true });
    symlinkSync(release, join(root, "installation/current"));
    const options = { configPath: join(bundle, "app.json"), installRoot: join(root, "installation"), dataRoot: data, checkControl: () => {}, checkData: () => {} };
    const launch = prepareLaunch(options);
    assert.deepEqual(launch.args.slice(-4), ["--agent", "builder=codex", "--agent", "reviewer=claude-code"]);
    assert.equal(launch.args[launch.args.indexOf("--port") + 1], "47415");
    assert.equal(launch.args[launch.args.indexOf("--host") + 1], "127.0.0.1");
    assert.ok(!launch.args.includes("--tls-key"));
    const native = join(root, "native");
    renderInstall({ ...configuration, ingress: "native", origin: configuration.origin + ":8443" }, native);
    assert.equal(existsSync(join(native, "Caddyfile")), false);
    const nativeOptions = { ...options, configPath: join(native, "app.json") };
    assert.throws(() => prepareLaunch(nativeOptions), /ENOENT/);
    const cert = join(native, "tls/fullchain.pem"), key = join(native, "tls/privkey.pem");
    put(cert); put(key, "PRIVATE_PEM"); chmodSync(key, 0o644);
    assert.throws(() => prepareLaunch(nativeOptions), /permissions/);
    chmodSync(key, 0o640);
    const https = prepareLaunch(nativeOptions);
    const offset = https.args.indexOf("--host");
    assert.deepEqual(https.args.slice(offset, offset+8), ["--host", "0.0.0.0", "--port", "8443", "--tls-cert", cert, "--tls-key", key]);
    assert.ok(!JSON.stringify(https).includes("PRIVATE_PEM"));
    assert.equal(launch.options.env.HOME, join(data, "home"));
    assert.equal(launch.options.env.PATH.split(":")[0], dirname(process.execPath));
    assert.deepEqual(Object.keys(launch.options.env).sort(), ["HOME", "MINU_RUNTIME_ROOT", "NODE_ENV", "PATH"]);
    assert.throws(() => prepareLaunch({ ...options, checkData: () => { throw new Error("not mounted"); } }));
    writeFileSync(join(release, "release.json"), JSON.stringify({ ...configuration, runtimeCommit: "f".repeat(40), nodeVersion: process.version }));
    assert.throws(() => prepareLaunch(options));
    writeFileSync(join(release, "release.json"), JSON.stringify({ ...configuration, nodeVersion: process.version }));
    rmSync(join(release, "runtime/packages/claude-code/dist/src/index.js")); assert.throws(() => prepareLaunch(options));
    const signals = new EventEmitter(), child = new EventEmitter(), kills = [], exits = [];
    child.kill = signal => kills.push(signal);
    startCrew(launch, { signals, spawnChild: (...args) => { assert.deepEqual(args, [launch.command, launch.args, launch.options]); return child; }, exit: code => exits.push(code) });
    signals.emit("SIGTERM"); child.emit("exit", 0, null);
    assert.deepEqual(kills, ["SIGTERM"]); assert.deepEqual(exits, [0]);
  } finally { clean(root); }
});

async function installation(scenario, ingress = "external") {
  const root = fixture();
  try {
    const runtimeSource = join(root, "source-runtime"), crewSource = join(root, "source-crew");
    const runtimeCommit = repository(runtimeSource, { "package.json": '{"name":"runtime-fixture"}' });
    const crewFiles={ "runtime-source.json": JSON.stringify({ commit: runtimeCommit }), "package.json": '{"name":"crew-fixture"}',"infra/crew-ec2/scripts/install-config.mjs":readFileSync(new URL("../scripts/install-config.mjs",import.meta.url),"utf8") };
    crewFiles["pnpm-workspace.yaml"] = 'packages: ["packages/*"]';
    crewFiles["pnpm-lock.yaml"] = "lockfileVersion: '6.0'";
    crewFiles["packages/hosted-app/package.json"] = JSON.stringify({ dependencies: { ws: "8.23.0" } });
    for(const name of readdirSync(new URL("../templates/",import.meta.url)))crewFiles[`infra/crew-ec2/templates/${name}`]=readFileSync(new URL(`../templates/${name}`,import.meta.url),"utf8");
    const crewCommit = repository(crewSource, crewFiles);
    const bundle = join(root, "bundle"); renderInstall({ ...configuration, crewCommit, ingress }, bundle);
    writeFileSync(join(bundle, "app.json"), JSON.stringify({ ...configuration, crewCommit, runtimeCommit, ingress }));
    const { installCrew } = await import(pathToFileURL(join(bundle, "installer.mjs")));
    const { requiredAssets } = await import(pathToFileURL(join(bundle, "start.mjs")));
    const layout = { install: join(root, "host/opt"), config: join(root, "host/etc"), helpers: join(root, "host/helpers"), units: join(root, "host/units"), logs: join(root, "host/logs"), logrotate: join(root, "host/logrotate/minucrew") };
    mkdirSync(layout.config, { recursive: true });
    const commands = [], checks = [], effects = { failBuild: false, missAsset: false };
    const io = {
      layout, requireRoot: () => {}, checkControl: path => { checks.push(path); commands.push({ command: "check", args: [path] }); }, serviceInactive: () => true,
      buildIdentity: () => ({ uid: process.getuid(), gid: process.getgid() }), own: () => {}, immutable: freeze,
      run(command, args, options = {}) {
        commands.push({ command, args, options });
        if (command === configuration.nodePath && args[0] === "--version") return process.version;
        if (command === configuration.pnpmPath) return "8.15.5";
        if (command === "id") return String(process.getgid());
        if (command === "bash") return ""; // Hardware readiness boundary is exercised separately.
        if (command === "runuser") {
          if (effects.failBuild) throw new Error("controlled build failure");
          if (args[4] === "/usr/bin/tar") return execFileSync(args[4], args.slice(5), { cwd: options.cwd });
          if(args.at(-1)==="operator-contract")return JSON.stringify({kind:"minucrew-hosted-maintenance",version:1,commands:["backup","verify-backup","restore","maintenance-lock"]});
          if (args.at(-1) === "web:build") {
            const candidate = dirname(options.cwd);
            for (const asset of requiredAssets) if (!effects.missAsset || !asset.includes("claude-code")) put(join(candidate, asset));
          }
          return "";
        }
        return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      },
    };
    await scenario({ root, bundle, layout, crewSource, runtimeSource, crewCommit, runtimeCommit, installCrew, io, commands, checks, effects });
  } finally { clean(root); }
}
function packagedRelease({ root, crewCommit, runtimeCommit }, { metadata, manifest, missing, link } = {}) {
  const work = mkdtempSync(join(root, "pack-")), pkg = join(work, "package");
  const pins = { channelsCommit: crewCommit, runtimeCommit };
  put(join(pkg, "package.json"), JSON.stringify({
    name: "@minu/channels", type: "module", bin: { "minu-crew-hosted": "./dist/bin/minu-crew-hosted.js" },
    dependencies: { ws: "8.23.0" }, minuRelease: pins, ...manifest,
  }));
  put(join(pkg, "dist/release.json"), JSON.stringify({ ...pins, ...metadata }));
  for (const file of ["bin/minu-crew-hosted.js", "bin/runtime-pi.js", "bin/owned-worker.js", "bin/host-tools-extension.js",
    "bin/codex/runtime-codex.js", "bin/codex/owned-worker.js", "bin/claude-code/runtime-claude-code.js",
    "bin/claude-code/worker-entry.js", "bin/diagnostics-worker.js", "assets/web/hosted.html",
    "assets/migrations/channels/meta/_journal.json", "assets/migrations/agent-host/meta/_journal.json"]) {
    if (file !== missing) put(join(pkg, "dist", file));
  }
  if (link) symlinkSync("package.json", join(pkg, "unexpected"));
  const packagePath = join(work, "release.tgz");
  execFileSync("tar", ["-czf", packagePath, "-C", work, "package"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return { packagePath, packageSha256: createHash("sha256").update(readFileSync(packagePath)).digest("hex") };
}

test("package install uses the approved archive and frozen production dependencies without a Runtime clone or compilation", async () => {
  await installation(async fixture => {
    const { root, bundle, crewSource, runtimeSource, commands, checks, io, layout, installCrew } = fixture;
    const artifact = packagedRelease(fixture);
    const result = installCrew({ bundleDirectory: bundle, crewSource, ...artifact }, io);
    assert.equal(result.activation, "not-started");
    assert.equal(JSON.parse(readFileSync(join(result.release, "release.json"))).packageSha256, artifact.packageSha256);
    assert.ok(checks.includes(artifact.packagePath));
    assert.ok(!checks.includes(runtimeSource));
    assert.equal(existsSync(join(result.release, "runtime")), false);
    const calls = commands.filter(item => item.command === "runuser").map(item => item.args);
    for (const args of calls) assert.deepEqual(args.slice(0, 4), ["--preserve-environment", "-u", "crew-build", "--"]);
    assert.equal(calls[0][4], "/usr/bin/tar");
    assert.notEqual(calls[0][6], artifact.packagePath);
    for (const flag of ["--prod", "--frozen-lockfile", "--ignore-scripts", "./packages/hosted-app"]) assert.ok(calls[1].includes(flag));
    assert.ok(!calls.flat().some(arg => ["tsc", "web:build"].includes(arg)));
    assert.ok(calls.some(args => args.at(-1) === "operator-contract" && args.at(-2).endsWith("/dist/bin/minu-crew-hosted.js")));
    const { prepareLaunch } = await import(pathToFileURL(join(bundle, "start.mjs")));
    const dataRoot = join(root, "data");
    mkdirSync(join(dataRoot, "projects/demo"), { recursive: true });
    const launch = prepareLaunch({ configPath: join(layout.config, "app.json"), installRoot: layout.install,
      dataRoot, contractLayout: layout, checkControl: io.checkControl, checkData: () => {} });
    assert.equal(launch.args[0], join(result.release, "crew/packages/hosted-app/package/dist/bin/minu-crew-hosted.js"));
    assert.ok(!Object.hasOwn(launch.options.env, "MINU_RUNTIME_ROOT"));
  });
});
test("incomplete, mixed, untrusted and mismatched packages fail closed without publishing or falling back to source", async () => {
  await installation(fixture => {
    const { bundle, crewSource, runtimeSource, layout, commands, io, installCrew } = fixture;
    const install = options => installCrew({ bundleDirectory: bundle, crewSource, ...options }, io);
    const artifact = packagedRelease(fixture);
    assert.throws(() => install({ packagePath: artifact.packagePath }), /--package-sha256/);
    assert.throws(() => install({ packageSha256: artifact.packageSha256 }), /--package/);
    assert.throws(() => install({ ...artifact, runtimeSource }), /either/);
    assert.throws(() => install({ ...artifact, packageSha256: "invalid" }), /digest/);
    assert.throws(() => install({ ...artifact, packageSha256: "0".repeat(64) }), /checksum/);
    assert.equal(commands.some(item => item.command === "runuser"), false);
    assert.throws(() => install(packagedRelease(fixture, { metadata: { channelsCommit: "0".repeat(40) } })), /commit mismatch/);
    assert.throws(() => install(packagedRelease(fixture, { manifest: { minuRelease: { channelsCommit: fixture.crewCommit, runtimeCommit: "0".repeat(40) } } })), /commit mismatch/);
    assert.throws(() => install(packagedRelease(fixture, { manifest: { dependencies: {} } })), /manifest/);
    assert.throws(() => install(packagedRelease(fixture, { link: true })), /link/);
    assert.throws(() => install(packagedRelease(fixture, { missing: "bin/claude-code/worker-entry.js" })), /worker-entry/);
    assert.equal(commands.some(item => item.command === "runuser" && item.args[4] === process.execPath), false);
    assert.equal(existsSync(join(layout.install, "current")), false);
    assert.deepEqual(readdirSync(join(layout.install, "releases")), []);
  });
});
test("a source installation can prepare a verified package successor without selecting it", async () => {
  await installation(async fixture => {
    const { bundle, crewSource, runtimeSource, crewCommit, runtimeCommit, layout, io, installCrew } = fixture;
    const old = installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io);
    const { maintenance, validateRelease } = await import(pathToFileURL(join(bundle, "maintenance.mjs")));
    put(join(crewSource, "app-change"));
    git(crewSource, "add", ".");
    git(crewSource, "commit", "-m", "next release");
    const next = git(crewSource, "rev-parse", "HEAD");
    const input = { expectedCurrent: crewCommit, crewCommit: next, runtimeCommit, crewSource };
    await assert.rejects(maintenance("prepare", { ...input, ...packagedRelease(fixture) }, io), /commit mismatch/);
    const artifact = packagedRelease({ ...fixture, crewCommit: next });
    const result = await maintenance("prepare", { ...input, ...artifact }, io);
    assert.equal(result.activation, "not-selected");
    const current = JSON.parse(readFileSync(join(layout.config, "app.json")));
    assert.equal(current.crewCommit, crewCommit);
    assert.equal(realpathSync(join(layout.install, "current")), old.release);
    const { receipt } = validateRelease({ ...current, crewCommit: next }, io);
    assert.equal(receipt.upgradeFrom, crewCommit);
    assert.equal(receipt.packageSha256, artifact.packageSha256);
  });
});
test("installer refuses dirty/pin-mismatched source and dangling selectors before publication", async () => {
  await installation(({ crewSource, runtimeSource, installCrew, bundle, layout, commands, io }) => {
    put(join(crewSource, "untracked"));
    assert.throws(() => installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io), /clean/);
    assert.equal(commands.filter(item => item.command === "runuser").length, 0); assert.equal(existsSync(join(layout.install, "current")), false);
  });
  await installation(({ crewSource, runtimeSource, installCrew, bundle, layout, io }) => {
    mkdirSync(layout.install, { recursive: true }); symlinkSync(join(layout.install, "missing"), join(layout.install, "current"));
    assert.throws(() => installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io), /destination exists/);
  });
  await installation(({ crewSource, runtimeSource, installCrew, bundle, io }) => {
    put(join(crewSource, "runtime-source.json"), JSON.stringify({ commit: "f".repeat(40) })); git(crewSource, "add", "."); git(crewSource, "commit", "-m", "wrong pin");
    const config = JSON.parse(readFileSync(join(bundle, "app.json"))); config.crewCommit = git(crewSource, "rev-parse", "HEAD"); writeFileSync(join(bundle, "app.json"), JSON.stringify(config));
    assert.throws(() => installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io), /Crew's pin/);
  });
});
test("build or missing-asset failures never select or publish an application", async () => {
  for (const effect of ["failBuild", "missAsset"]) await installation(({ crewSource, runtimeSource, installCrew, bundle, layout, effects, io }) => {
    effects[effect] = true; assert.throws(() => installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io));
    assert.equal(existsSync(join(layout.install, "current")), false); assert.equal(existsSync(join(layout.config, "app.json")), false);
    assert.deepEqual(readdirSync(join(layout.install, "releases")), []);
  });
});
test("successful first publication uses isolated builds, checked source pins and immutable code without service activation", async () => {
  await installation(({ crewSource, runtimeSource, installCrew, bundle, layout, commands, checks, crewCommit, runtimeCommit, io }) => {
    const priorUmask = process.umask(0o077);
    let result;
    try { result = installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io); } finally { process.umask(priorUmask); }
    assert.equal(result.activation, "not-started"); assert.equal(realpathSync(join(layout.install, "current")), result.release);
    for (const path of [layout.install, join(layout.install, "releases"), layout.config, layout.helpers, layout.units]) assert.equal(lstatSync(path).mode & 0o777, 0o755, path);
    assert.equal(lstatSync(join(layout.config, "app.json")).mode & 0o777, 0o640);
    assert.equal(existsSync(join(layout.config, "Caddyfile")), false);
    assert.equal(existsSync(join(layout.units, "caddy.service.d")), false);
    assert.equal(lstatSync(join(layout.helpers, "check-data.sh")).mode & 0o777, 0o755);
    assert.equal(lstatSync(join(layout.helpers, "start.mjs")).mode & 0o777, 0o644);
    assert.equal(lstatSync(join(layout.helpers, "diagnostics.mjs")).mode & 0o777, 0o644);
    for (const name of ["minucrew-health.service", "minucrew-health.timer"]) assert.equal(lstatSync(join(layout.units, name)).mode & 0o777, 0o644);
    assert.equal(existsSync(join(layout.units, "timers.target.wants/minucrew-health.timer")), false);
    assert.equal(lstatSync(layout.logs).mode & 0o777, 0o700);
    assert.equal(lstatSync(join(layout.logs, "private.log")).mode & 0o777, 0o600);
    assert.equal(lstatSync(join(result.release, "crew/runtime-source.json")).mode & 0o222, 0);
    const hostContract=JSON.parse(readFileSync(join(layout.config,"host-contract.json")));
    assert.equal(hostContract.configuration.ingress, "external");
    assert.equal(Object.hasOwn(hostContract.files, "Caddyfile"), false);
    assert.equal(lstatSync(join(layout.config,"host-contract.json")).mode&0o777,0o640);
    assert.deepEqual(JSON.parse(readFileSync(join(result.release, "release.json"))), { crewCommit, runtimeCommit, nodeVersion: process.version, pnpmVersion: "8.15.5",maintenanceContract:1,hostFingerprint:hostContract.fingerprint,upgradeFrom:null });
    const build = commands.filter(item => item.command === "runuser");
    assert.equal(build.length, 8);
    for (const item of build) {
      assert.deepEqual(item.args.slice(0, 4), ["--preserve-environment", "-u", "crew-build", "--"]);
      assert.ok(item.options.env.HOME.includes("/.build-")); assert.ok(item.options.env.HOME.endsWith("/home"));
      assert.deepEqual(Object.keys(item.options.env).sort(), ["CI", "HOME", "LOGNAME", "NODE_ENV", "NPM_CONFIG_USERCONFIG", "PATH", "USER"]);
      assert.equal(item.options.stdio, item.args.at(-1)==="operator-contract"?"pipe":"inherit");
    }
    assert.ok(build.some(item => item.args.includes("packages/pi") && item.args.includes("packages/codex") && item.args.includes("packages/claude-code")));
    assert.ok(build.some(item => item.args.at(-1) === "--help")); assert.ok(build.some(item => item.args.includes("--eval")));
    assert.ok(checks.indexOf(crewSource) >= 0 && checks.indexOf(runtimeSource) >= 0);
    const metadataCheck = commands.findIndex(item => item.command === "check" && item.args[0] === join(crewSource, ".git/config"));
    const sourceGit = commands.findIndex(item => item.command === "git" && item.args.includes(crewSource));
    assert.ok(metadataCheck >= 0 && metadataCheck < sourceGit);
    assert.equal(commands.some(item => item.command === "systemctl"), false);
    assert.equal(existsSync(join(result.release, "crew/.git")), false);
    assert.throws(() => installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io), /destination exists/);
  });
});
test("opt-in Caddy publishes both files and verifies them on subsequent starts", async () => {
  await installation(async ({ crewSource, runtimeSource, installCrew, bundle, layout, io }) => {
    installCrew({ bundleDirectory: bundle, crewSource, runtimeSource }, io);
    const config = JSON.parse(readFileSync(join(layout.config, "app.json")));
    const { assertHostContract } = await import(pathToFileURL(join(bundle,"host-contract.mjs")));
    const path = join(layout.config, "Caddyfile");
    assert.equal(lstatSync(path).mode & 0o777, 0o644);
    assert.equal(lstatSync(join(layout.units, "caddy.service.d/minucrew.conf")).mode & 0o777, 0o644);
    assert.match(readFileSync(path, "utf8"), /crew\.example\.com/);
    assertHostContract(config, layout, io.checkControl);
    assert.throws(() => assertHostContract({...config, ingress:"external"}, layout, io.checkControl), /migration/);
    writeFileSync(path, "unreviewed change");
    assert.throws(() => assertHostContract(config, layout, io.checkControl), /migration/);
  }, "caddy");
});
test("prepare proves real Git forward history and unchanged host sources without selecting; changed host bytes refuse before builds",async()=>{
  await installation(async({crewSource,runtimeSource,installCrew,bundle,layout,crewCommit,runtimeCommit,io,commands})=>{
    installCrew({bundleDirectory:bundle,crewSource,runtimeSource},io);
    const {maintenance}=await import(pathToFileURL(join(bundle,"maintenance.mjs")));
    const prior=readFileSync(join(layout.config,"app.json")),selector=realpathSync(join(layout.install,"current"));
    put(join(crewSource,"app-only-change"),"new application behavior");git(crewSource,"add",".");git(crewSource,"commit","-m","app-only successor");const next=git(crewSource,"rev-parse","HEAD");
    const result=await maintenance("prepare",{expectedCurrent:crewCommit,crewCommit:next,runtimeCommit,crewSource,runtimeSource},io);
    assert.equal(result.activation,"not-selected");assert.deepEqual(readFileSync(join(layout.config,"app.json")),prior);assert.equal(realpathSync(join(layout.install,"current")),selector);
    const candidate=join(layout.install,"releases",next),receipt=JSON.parse(readFileSync(join(candidate,"release.json")));
    assert.equal(receipt.upgradeFrom,crewCommit);assert.equal(lstatSync(join(candidate,"crew/app-only-change")).mode&0o222,0);
    assert.ok(commands.some(item=>item.command==="git"&&item.args.includes("--is-ancestor")&&item.args.includes(crewCommit)&&item.args.includes(next)));
    put(join(crewSource,"infra/crew-ec2/templates/minucrew.service"),"changed host service semantics");git(crewSource,"add",".");git(crewSource,"commit","-m","host migration needs separate review");const changed=git(crewSource,"rev-parse","HEAD"),builds=commands.filter(item=>item.command==="runuser").length;
    await assert.rejects(maintenance("prepare",{expectedCurrent:crewCommit,crewCommit:changed,runtimeCommit,crewSource,runtimeSource},io),/migration/);
    assert.equal(commands.filter(item=>item.command==="runuser").length,builds);assert.deepEqual(readFileSync(join(layout.config,"app.json")),prior);assert.equal(realpathSync(join(layout.install,"current")),selector);assert.equal(existsSync(join(layout.install,"releases",changed)),false);
  });
});
