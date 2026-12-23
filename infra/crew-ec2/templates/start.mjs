import { readFileSync, realpathSync, lstatSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { assertRootControlled, readInstallConfig, inside } from "./install-config.mjs";
import { assertNoFence, assertHostContract } from "./host-contract.mjs";

const sourceCli = "crew/packages/control/dist/src/hosted-cli.js";
const sourceAdapters = ["pi", "codex", "claude-code"].map(name => `runtime/packages/${name}/dist/src/index.js`);
export const requiredAssets = [
  sourceCli, "crew/packages/web/dist/hosted.html",
  "crew/packages/storage-drizzle/drizzle/meta/_journal.json", "crew/packages/relay-storage-drizzle/drizzle/meta/_journal.json",
  ...sourceAdapters,
];
export const packageRoot = "crew/packages/hosted-app/package";
const packageCli = `${packageRoot}/dist/bin/minu-crew-hosted.js`;
const packageAdapters = ["runtime-pi.js", "codex/runtime-codex.js", "claude-code/runtime-claude-code.js"]
  .map(name => `${packageRoot}/dist/bin/${name}`);
const packageAssets = [
  packageCli, ...packageAdapters,
  ...["package.json", "dist/release.json", "dist/assets/web/hosted.html",
    "dist/assets/migrations/channels/meta/_journal.json", "dist/assets/migrations/agent-host/meta/_journal.json",
    "dist/bin/owned-worker.js", "dist/bin/host-tools-extension.js", "dist/bin/codex/owned-worker.js",
    "dist/bin/claude-code/worker-entry.js", "dist/bin/diagnostics-worker.js",
  ].map(name => `${packageRoot}/${name}`),
];

// Startup, maintenance and pre-publication probes must use the same release.
// Older source receipts have no package digest. Never guess from files on disk.
export function releaseLayout(receipt) {
  if (!Object.hasOwn(receipt, "packageSha256")) {
    return { cli: sourceCli, adapters: sourceAdapters, assets: requiredAssets, cwd: "crew", packaged: false };
  }
  if (typeof receipt.packageSha256 !== "string" || !/^[a-f0-9]{64}$/.test(receipt.packageSha256)) throw new Error("Invalid package digest");
  return { cli: packageCli, adapters: packageAdapters, assets: packageAssets, cwd: packageRoot, packaged: true };
}
export function prepareLaunch({ configPath = "/etc/minucrew/app.json", installRoot = "/opt/minucrew", dataRoot = "/srv/minucrew", contractLayout, checkControl = assertRootControlled, execPath = process.execPath, nodeVersion = process.version, checkData = () => { if (spawnSync("/usr/local/lib/minucrew/check-data.sh", [], { stdio: "pipe" }).status !== 0) throw new Error("Persistent data readiness failed"); } } = {}) {
  assertNoFence(dirname(configPath));
  checkData();
  checkControl(configPath);
  const config = readInstallConfig(configPath);
  checkControl(config.nodePath, { allowLeafSymlink: true }); checkControl(realpathSync(config.nodePath));
  if (realpathSync(config.nodePath) !== realpathSync(execPath)) throw new Error("Use the reviewed Node executable");
  const current = resolve(installRoot, "current");
  checkControl(current, { allowLeafSymlink: true });
  if (!lstatSync(current).isSymbolicLink()) throw new Error("Release selector must be a root-controlled symlink");
  const release = realpathSync(current), releases = realpathSync(resolve(installRoot, "releases"));
  if (!inside(releases, release)) throw new Error("Release selector escapes immutable releases");
  checkControl(release);
  const receiptPath = resolve(release, "release.json"); checkControl(receiptPath);
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
  if(receipt.maintenanceContract===1 && receipt.hostFingerprint!==assertHostContract(config,contractLayout??{install:installRoot,config:dirname(configPath),helpers:"/usr/local/lib/minucrew",units:"/etc/systemd/system",logrotate:"/etc/logrotate.d/minucrew"},checkControl))throw new Error("Selected release differs from the host contract");
  const pinPath = resolve(release, "crew/runtime-source.json"); checkControl(pinPath);
  const pin = JSON.parse(readFileSync(pinPath, "utf8"));
  if (receipt.crewCommit !== config.crewCommit || receipt.runtimeCommit !== config.runtimeCommit || pin.commit !== config.runtimeCommit || receipt.nodeVersion !== nodeVersion) throw new Error("Crew/Runtime/Node installation receipt differs from the approved configuration");
  const layout = releaseLayout(receipt);
  for (const path of layout.assets) { const asset = resolve(release, path); checkControl(asset); if (!statSync(asset).isFile()) throw new Error("Required installation asset is missing"); }
  const projects = realpathSync(resolve(dataRoot, "projects"));
  const project = realpathSync(resolve(projects, config.project));
  if (!inside(projects, project) || !statSync(project).isDirectory()) throw new Error("Project escapes persistent projects");
  const state=resolve(dataRoot,config.state??"state");
  if(config.state!==undefined){const info=lstatSync(state),owner=statSync(resolve(dataRoot,"home"));if(!info.isDirectory()||info.isSymbolicLink()||realpathSync(state)!==state||!inside(realpathSync(dataRoot),state)||info.uid!==owner.uid||info.gid!==owner.gid||(info.mode&0o777)!==0o700)throw new Error("Restored state must be a private real service-owned directory");}
  let listen = ["--host", "127.0.0.1", "--port", "47415"];
  if (config.ingress === "native") {
    const cert = resolve(dirname(configPath), "tls/fullchain.pem");
    const key = resolve(dirname(configPath), "tls/privkey.pem");
    for (const path of [cert, key]) {
      checkControl(path);
      const info = lstatSync(path);
      if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > 65536) throw new Error("Invalid TLS input");
      if (path === key && ((info.mode & 0o777) !== 0o640 || info.gid !== lstatSync(configPath).gid)) throw new Error("Check TLS private key permissions");
    }
    // Keep the service and its child processes unprivileged.
    listen = ["--host", "0.0.0.0", "--port", new URL(config.origin).port, "--tls-cert", cert, "--tls-key", key];
  }
  const env = {
    HOME: resolve(dataRoot, "home"),
    PATH: `${dirname(config.nodePath)}:${resolve(dataRoot, "home/.local/bin")}:/usr/local/bin:/usr/bin:/bin`,
    NODE_ENV: "production",
  };
  if (!layout.packaged) env.MINU_RUNTIME_ROOT = resolve(release, "runtime");
  return {
    command: execPath,
    args: [resolve(release, layout.cli), "--data-dir", state, "--origin", config.origin, "--cwd", project, ...listen, ...config.agents.flatMap(agent => ["--agent", agent])],
    options: { cwd: resolve(release, layout.cwd), env, stdio: "inherit" },
  };
}
export function startCrew(launch, { spawnChild = spawn, signals = process, exit = code => process.exit(code) } = {}) {
  const child = spawnChild(launch.command, launch.args, launch.options);
  for (const signal of ["SIGTERM", "SIGINT"]) signals.once(signal, () => child.kill(signal));
  child.once("error", () => exit(1));
  child.once("exit", (code, signal) => exit(code ?? (signal ? 1 : 0)));
  return child;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { startCrew(prepareLaunch()); } catch { console.error("Crew installation validation failed; inspect the private operator configuration and receipt."); process.exitCode = 1; }
}
