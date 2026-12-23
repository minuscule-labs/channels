import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, lstatSync, readdirSync, realpathSync, lchownSync, chmodSync, renameSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { spawnSync } from "node:child_process";
import { assertRootControlled, inside } from "./install-config.mjs";
import { packageRoot, releaseLayout } from "./start.mjs";
import { digest, syncPath, sourceHostFingerprint } from "./host-contract.mjs";

export function run(command, args, options = {}) {
  const commands={git:"/usr/bin/git",tar:"/usr/bin/tar",bash:"/usr/bin/bash",runuser:"/usr/sbin/runuser",id:"/usr/bin/id",useradd:"/usr/sbin/useradd",systemctl:"/usr/bin/systemctl"};
  const binary=commands[command]??command;
  if(!binary.startsWith("/"))throw new Error("Unsupported root command");
  assertRootControlled(binary,{allowLeafSymlink:true});const target=realpathSync(binary);assertRootControlled(target);
  if(!lstatSync(target).isFile() || (lstatSync(target).mode&0o111)===0)throw new Error("Root command is not executable");
  const result = spawnSync(binary, args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout:15000, killSignal:"SIGKILL",cwd:"/",env:{PATH:"/usr/local/bin:/usr/bin:/bin",LANG:"C",HOME:"/root",NPM_CONFIG_USERCONFIG:"/dev/null"}, ...options });
  if (result.error || result.status !== 0) throw new Error("An installation command failed; inspect the private operator terminal");
  return (result.stdout ?? "").trim();
}
export function entryExists(path) { try { lstatSync(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } }
export function walk(root, action) {
  const info = lstatSync(root); action(root, info);
  if (info.isDirectory()) for (const child of readdirSync(root)) walk(join(root, child), action);
}
function assertContainedTree(root) {
  const realRoot = realpathSync(root);
  walk(root, path => { const real = realpathSync(path); if (real !== realRoot && !inside(realRoot, real)) throw new Error("Release contains an external or dangling symlink"); });
}
export function immutable(root) { walk(root, (path, info) => { lchownSync(path, 0, 0); if (!info.isSymbolicLink()) chmodSync(path, info.isDirectory() || (info.mode & 0o111) ? 0o555 : 0o444); }); }
export function defaultIdentity() {
  let uid;
  try { run("id", ["-u", "crew-build"]); } catch { run("useradd", ["--system", "--user-group", "--home-dir", "/var/lib/minucrew-build", "--shell", "/usr/sbin/nologin", "crew-build"]); }
  uid = Number(run("id", ["-u", "crew-build"])); const gid = Number(run("id", ["-g", "crew-build"]));
  if (!Number.isSafeInteger(uid) || uid < 1 || !Number.isSafeInteger(gid) || gid < 1 || uid === Number(run("id", ["-u", "crew"]))) throw new Error("Build identity must be separate from crew and root");
  return { uid, gid };
}
export function builderIO(supplied = {}) {
  return { requireRoot: () => { if (process.getuid?.() !== 0) throw new Error("Installer requires root"); }, checkControl: assertRootControlled, run, buildIdentity: defaultIdentity, own: (path, uid, gid) => walk(path, name => lchownSync(name, uid, gid)), immutable, serviceInactive: () => {try{return["inactive","failed"].includes(run("systemctl",["show","minucrew.service","--property=ActiveState","--value"]));}catch{return false;}}, layout: { install: "/opt/minucrew", config: "/etc/minucrew", helpers: "/usr/local/lib/minucrew", units: "/etc/systemd/system", logs: "/var/log/minucrew", logrotate: "/etc/logrotate.d/minucrew" }, ...supplied };
}
function stagePackage(path, sha256, staging, io) {
  if (!isAbsolute(path)) throw new Error("Supply an absolute package path");
  io.checkControl(path);
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > 128 * 1024 * 1024) throw new Error("Invalid release archive");
  // Hash the exact bytes that will be extracted. The builder cannot swap this
  // file, and needs no access to the operator's private input directory.
  const staged = join(staging, "package.tgz");
  copyFileSync(path, staged);
  if (digest(readFileSync(staged)) !== sha256) throw new Error("Release package checksum mismatch");
  chmodSync(staged, 0o444);
  return staged;
}
function checkPackage(root, config) {
  walk(root, (path, info) => {
    if (!info.isDirectory() && !(info.isFile() && info.nlink === 1)) throw new Error("Unexpected link or special file in release package");
  });
  const json = path => {
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 65536) throw new Error("Invalid package metadata");
    return JSON.parse(readFileSync(path, "utf8"));
  };
  const manifest = json(join(root, "package.json"));
  const metadata = json(join(root, "dist/release.json"));
  const approved = json(join(dirname(root), "package.json"));
  if (manifest.name !== "@minu/channels" || manifest.type !== "module" ||
      manifest.bin?.["minu-crew-hosted"] !== "./dist/bin/minu-crew-hosted.js" ||
      !isDeepStrictEqual(manifest.dependencies, approved.dependencies)) throw new Error("Unexpected hosted package manifest");
  for (const record of [manifest.minuRelease, metadata]) {
    if (record?.channelsCommit !== config.crewCommit || record.runtimeCommit !== config.runtimeCommit) throw new Error("Packaged Crew/Runtime commit mismatch");
  }
}
export function prepareRelease(config, { crewSource, runtimeSource, packagePath, packageSha256 }, supplied = {}) {
  const io = builderIO(supplied); io.requireRoot();
  const packaged = packagePath !== undefined || packageSha256 !== undefined;
  if (!crewSource || (packaged ? (!packagePath || !packageSha256 || runtimeSource !== undefined) : !runtimeSource)) {
    throw new Error("Supply --crew-source with either --runtime-source or both --package and --package-sha256");
  }
  const provenance = packaged ? { packageSha256 } : {};
  const app = releaseLayout(provenance);
  for (const binary of [config.nodePath, config.pnpmPath]) { io.checkControl(binary, { allowLeafSymlink: true }); io.checkControl(realpathSync(binary)); }
  const nodeVersion = io.run(config.nodePath, ["--version"]);
  const version = /^v22\.(\d+)\.(\d+)$/.exec(nodeVersion);
  if (!version || Number(version[1]) < 17 || (Number(version[1]) === 17 && Number(version[2]) < 1)) throw new Error("Use an approved Node 22.17.1+ installation");
  if (io.run(config.pnpmPath, ["--version"], { env: { PATH: `${dirname(config.nodePath)}:/usr/local/bin:/usr/bin:/bin` } }) !== "8.15.5") throw new Error("Use pnpm 8.15.5");
  const layout = io.layout, release = join(layout.install, "releases", config.crewCommit);
  if (entryExists(release)) throw new Error("Candidate release already exists; preserve it for explicit review");
  const sources = { crew: realpathSync(crewSource) };
  if (!packaged) sources.runtime = realpathSync(runtimeSource);
  for (const [name, path] of Object.entries(sources)) {
    io.checkControl(path);
    if (!lstatSync(join(path, ".git")).isDirectory()) throw new Error("Use a root-owned standalone source clone, not worktree metadata indirection");
    io.checkControl(join(path, ".git/config"));
    if (io.run("git", ["-C", path, "rev-parse", "HEAD"]) !== (name === "crew" ? config.crewCommit : config.runtimeCommit)) throw new Error("Source commit mismatch");
    if (io.run("git", ["-C", path, "status", "--porcelain", "--untracked-files=all"])) throw new Error("Source checkout is not clean");
  }
  if(io.upgradeFrom){
    if(!/^[a-f0-9]{40}$/.test(io.upgradeFrom)||io.upgradeFrom===config.crewCommit||io.run("git",["-C",sources.crew,"rev-parse","--is-shallow-repository"])!=="false")throw new Error("Forward preparation needs complete source history and a distinct target");
    io.run("git",["-C",sources.crew,"merge-base","--is-ancestor",io.upgradeFrom,config.crewCommit]);
  }
  const sourcePin = JSON.parse(readFileSync(join(sources.crew, "runtime-source.json"), "utf8"));
  if (sourcePin.commit !== config.runtimeCommit) throw new Error("Runtime source does not match Crew's pin");
  const directory = path => {
    if (!entryExists(path)) { mkdirSync(path, { recursive: true, mode: 0o755 }); chmodSync(path, 0o755); }
    io.checkControl(path);
    const info = lstatSync(path);
    if (!info.isDirectory() || (info.mode & 0o555) !== 0o555) throw new Error("Installation directories must already be traversable; inspect existing permissions rather than changing unrelated paths");
  };
  for (const path of [layout.install, join(layout.install, "releases")]) directory(path);
  const staging = mkdtempSync(join(layout.install, ".build-")), candidate = join(staging, "release"), buildHome = join(staging, "home"), store = join(staging, "store");
  chmodSync(staging, 0o711); // Root keeps the parent; the builder owns only its work areas.
  const archivePath = packaged ? stagePackage(packagePath, packageSha256, staging, io) : undefined;
  mkdirSync(candidate); mkdirSync(buildHome); mkdirSync(store);
  for (const [name, path] of Object.entries(sources)) {
    const destination = join(candidate, name); mkdirSync(destination);
    const archive = join(staging, `${name}.tar`);
    const paths = packaged ? ["--", "runtime-source.json", "infra/crew-ec2/templates", "infra/crew-ec2/scripts/install-config.mjs",
      "package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml", "packages/hosted-app/package.json"] : [];
    io.run("git", ["-C", path, "archive", "--format=tar", `--output=${archive}`, name === "crew" ? config.crewCommit : config.runtimeCommit, ...paths]);
    io.run("tar", ["-xf", archive, "-C", destination]);
    assertContainedTree(destination);
  }
  const hostFingerprint=sourceHostFingerprint(config,join(candidate,"crew"));
  if(hostFingerprint!==io.hostFingerprint)throw new Error("Candidate host helpers/units require an explicit migration");
  const identity = io.buildIdentity();
  if (packaged) mkdirSync(join(candidate, packageRoot));
  for (const path of [candidate, buildHome, store]) io.own(path, identity.uid, identity.gid);
  const environment = { HOME: buildHome, USER: "crew-build", LOGNAME: "crew-build", PATH: `${dirname(config.nodePath)}:${dirname(config.pnpmPath)}:/usr/local/bin:/usr/bin:/bin`, CI: "true", NODE_ENV: "development", NPM_CONFIG_USERCONFIG: "/dev/null" };
  const asBuilder = (cwd, executable, args, capture = false) => io.run("runuser", ["--preserve-environment", "-u", "crew-build", "--", executable, ...args], { cwd, env: environment, timeout:1800000, stdio: capture ? "pipe" : "inherit" });
  const build = (cwd, args) => asBuilder(cwd, config.pnpmPath, args);
  if (packaged) {
    const root = join(candidate, packageRoot);
    asBuilder(root, "/usr/bin/tar", ["-xzf", archivePath, "--strip-components=1", "--no-same-owner", "--no-same-permissions"]);
    checkPackage(root, config);
    build(join(candidate, "crew"), ["--filter", "./packages/hosted-app", "--fail-if-no-match", "install",
      "--prod", "--ignore-scripts", "--frozen-lockfile", "--store-dir", store]);
  } else {
    for (const name of ["runtime", "crew"]) build(join(candidate, name), ["install", "--frozen-lockfile", "--store-dir", store]);
    build(join(candidate, "runtime"), ["exec", "tsc", "-b", "packages/pi", "packages/codex", "packages/claude-code"]);
    build(join(candidate, "crew"), ["exec", "tsc", "-b", "packages/control"]);
    build(join(candidate, "crew"), ["web:build"]);
  }
  for (const asset of app.assets) if (!lstatSync(join(candidate, asset)).isFile()) throw new Error("Required built asset is missing");
  if (JSON.parse(readFileSync(join(candidate, "crew/runtime-source.json"), "utf8")).commit !== config.runtimeCommit) throw new Error("Built Runtime pin changed");
  const cli = join(candidate, app.cli);
  asBuilder(candidate, config.nodePath, [cli, "--help"]);
  asBuilder(candidate, config.nodePath, ["--input-type=module", "--eval", `await Promise.all(${JSON.stringify(app.adapters)}.map(path => import('./' + path)))`]);
  const contract = JSON.parse(asBuilder(candidate, config.nodePath, [cli, "operator-contract"], true));
  if (JSON.stringify(contract) !== JSON.stringify({kind:"minucrew-hosted-maintenance",version:1,commands:["backup","verify-backup","restore","maintenance-lock"]})) throw new Error("Release lacks the required maintenance CLI contract");
  assertContainedTree(candidate);
  // Copy rather than move the builder-owned tree: published files must not stay
  // hard-linked to a writable pnpm store or builder-controlled staging tree.
  const published = mkdtempSync(join(layout.install, ".publish-"));
  cpSync(candidate, published, { recursive: true, dereference: false, verbatimSymlinks: true });
  writeFileSync(join(published, "release.json"), JSON.stringify({ crewCommit: config.crewCommit, runtimeCommit: config.runtimeCommit, ...provenance, nodeVersion, pnpmVersion: "8.15.5", maintenanceContract: 1, hostFingerprint, upgradeFrom:io.upgradeFrom??null }, null, 2) + "\n");
  assertContainedTree(published); io.immutable(published);
  const syncTree=path=>{const info=lstatSync(path);if(info.isSymbolicLink())return;if(info.isDirectory())for(const name of readdirSync(path))syncTree(join(path,name));syncPath(path);};syncTree(published);
  renameSync(published, release);
  syncPath(dirname(release));
  return { release, nodeVersion };
}
