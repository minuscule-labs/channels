import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, lstatSync, readdirSync, realpathSync, lchownSync, chmodSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { assertRootControlled, readInstallConfig, inside } from "./install-config.mjs";
import { requiredAssets } from "./start.mjs";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, ...options });
  if (result.error || result.status !== 0) throw new Error("An installation command failed; inspect the private operator terminal");
  return (result.stdout ?? "").trim();
}
function entryExists(path) { try { lstatSync(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } }
function walk(root, action) {
  const info = lstatSync(root); action(root, info);
  if (info.isDirectory()) for (const child of readdirSync(root)) walk(join(root, child), action);
}
function assertContainedTree(root) {
  const realRoot = realpathSync(root);
  walk(root, path => { const real = realpathSync(path); if (real !== realRoot && !inside(realRoot, real)) throw new Error("Release contains an external or dangling symlink"); });
}
function immutable(root) { walk(root, (path, info) => { lchownSync(path, 0, 0); if (!info.isSymbolicLink()) chmodSync(path, info.isDirectory() || (info.mode & 0o111) ? 0o555 : 0o444); }); }
function defaultIdentity() {
  let uid;
  const found = spawnSync("id", ["-u", "crew-build"], { encoding: "utf8" });
  if (found.status !== 0) run("useradd", ["--system", "--user-group", "--home-dir", "/var/lib/minucrew-build", "--shell", "/usr/sbin/nologin", "crew-build"]);
  uid = Number(run("id", ["-u", "crew-build"])); const gid = Number(run("id", ["-g", "crew-build"]));
  if (!Number.isSafeInteger(uid) || uid < 1 || !Number.isSafeInteger(gid) || gid < 1 || uid === Number(run("id", ["-u", "crew"]))) throw new Error("Build identity must be separate from crew and root");
  return { uid, gid };
}
export function installCrew({ bundleDirectory, crewSource, runtimeSource }, supplied = {}) {
  const io = { requireRoot: () => { if (process.getuid?.() !== 0) throw new Error("Installer requires root"); }, checkControl: assertRootControlled, run, buildIdentity: defaultIdentity, own: (path, uid, gid) => walk(path, name => lchownSync(name, uid, gid)), immutable, serviceInactive: () => [3, 4].includes(spawnSync("systemctl", ["is-active", "minucrew.service"], { encoding: "utf8" }).status), layout: { install: "/opt/minucrew", config: "/etc/minucrew", helpers: "/usr/local/lib/minucrew", units: "/etc/systemd/system", logs: "/var/log/minucrew", logrotate: "/etc/logrotate.d/minucrew" }, ...supplied };
  io.requireRoot();
  const bundle = realpathSync(bundleDirectory); io.checkControl(bundle);
  const configPath = join(bundle, "app.json"); io.checkControl(configPath);
  const config = readInstallConfig(configPath);
  for (const binary of [config.nodePath, config.pnpmPath]) { io.checkControl(binary, { allowLeafSymlink: true }); io.checkControl(realpathSync(binary)); }
  const nodeVersion = io.run(config.nodePath, ["--version"]);
  const version = /^v22\.(\d+)\.(\d+)$/.exec(nodeVersion);
  if (!version || Number(version[1]) < 17 || (Number(version[1]) === 17 && Number(version[2]) < 1)) throw new Error("Use an approved Node 22.17.1+ installation");
  if (io.run(config.pnpmPath, ["--version"], { env: { PATH: `${dirname(config.nodePath)}:/usr/local/bin:/usr/bin:/bin` } }) !== "8.15.5") throw new Error("Use pnpm 8.15.5");
  const layout = io.layout, release = join(layout.install, "releases", config.crewCommit);
  for (const path of [join(layout.install, "current"), join(layout.config, "app.json"), join(layout.config, "install-incomplete"), release]) if (entryExists(path)) throw new Error("First-install destination exists; preserve it for explicit maintenance review");
  if (!io.serviceInactive()) throw new Error("Crew must be inactive before installing");
  const sources = { crew: realpathSync(crewSource), runtime: realpathSync(runtimeSource) };
  for (const [name, path] of Object.entries(sources)) {
    io.checkControl(path);
    if (!lstatSync(join(path, ".git")).isDirectory()) throw new Error("Use a root-owned standalone source clone, not worktree metadata indirection");
    io.checkControl(join(path, ".git/config"));
    if (io.run("git", ["-C", path, "rev-parse", "HEAD"]) !== (name === "crew" ? config.crewCommit : config.runtimeCommit)) throw new Error("Source commit mismatch");
    if (io.run("git", ["-C", path, "status", "--porcelain", "--untracked-files=all"])) throw new Error("Source checkout is not clean");
  }
  const sourcePin = JSON.parse(readFileSync(join(sources.crew, "runtime-source.json"), "utf8"));
  if (sourcePin.commit !== config.runtimeCommit) throw new Error("Runtime source does not match Crew's pin");
  io.run("bash", [join(bundle, "check-data.sh")]);
  const directory = path => {
    if (!entryExists(path)) { mkdirSync(path, { recursive: true, mode: 0o755 }); chmodSync(path, 0o755); }
    io.checkControl(path);
    const info = lstatSync(path);
    if (!info.isDirectory() || (info.mode & 0o555) !== 0o555) throw new Error("Installation directories must already be traversable; inspect existing permissions rather than changing unrelated paths");
  };
  for (const path of [layout.install, join(layout.install, "releases"), layout.config, layout.helpers, layout.units]) directory(path);
  const staging = mkdtempSync(join(layout.install, ".build-")), candidate = join(staging, "release"), buildHome = join(staging, "home"), store = join(staging, "store");
  chmodSync(staging, 0o711); // Root keeps the parent; the builder owns only its work areas.
  mkdirSync(candidate); mkdirSync(buildHome); mkdirSync(store);
  for (const [name, path] of Object.entries(sources)) {
    const destination = join(candidate, name); mkdirSync(destination);
    const archive = join(staging, `${name}.tar`);
    io.run("git", ["-C", path, "archive", "--format=tar", `--output=${archive}`, name === "crew" ? config.crewCommit : config.runtimeCommit]);
    io.run("tar", ["-xf", archive, "-C", destination]);
    assertContainedTree(destination);
  }
  const identity = io.buildIdentity();
  for (const path of [candidate, buildHome, store]) io.own(path, identity.uid, identity.gid);
  const environment = { HOME: buildHome, USER: "crew-build", LOGNAME: "crew-build", PATH: `${dirname(config.nodePath)}:${dirname(config.pnpmPath)}:/usr/local/bin:/usr/bin:/bin`, CI: "true", NODE_ENV: "development", NPM_CONFIG_USERCONFIG: "/dev/null" };
  const asBuilder = (cwd, executable, args) => io.run("runuser", ["--preserve-environment", "-u", "crew-build", "--", executable, ...args], { cwd, env: environment, stdio: "inherit" });
  const build = (cwd, args) => asBuilder(cwd, config.pnpmPath, args);
  for (const name of ["runtime", "crew"]) build(join(candidate, name), ["install", "--frozen-lockfile", "--store-dir", store]);
  build(join(candidate, "runtime"), ["exec", "tsc", "-b", "packages/pi", "packages/codex", "packages/claude-code"]);
  build(join(candidate, "crew"), ["exec", "tsc", "-b", "packages/control"]);
  build(join(candidate, "crew"), ["web:build"]);
  for (const asset of requiredAssets) if (!lstatSync(join(candidate, asset)).isFile()) throw new Error("Required built asset is missing");
  if (JSON.parse(readFileSync(join(candidate, "crew/runtime-source.json"), "utf8")).commit !== config.runtimeCommit) throw new Error("Built Runtime pin changed");
  asBuilder(join(candidate, "crew"), config.nodePath, ["packages/control/dist/src/hosted-cli.js", "--help"]);
  asBuilder(join(candidate, "runtime"), config.nodePath, ["--input-type=module", "--eval", "await Promise.all(['pi','codex','claude-code'].map(adapter => import('./packages/'+adapter+'/dist/src/index.js')))"]);
  assertContainedTree(candidate);
  // Copy rather than move the builder-owned tree: published files must not stay
  // hard-linked to a writable pnpm store or builder-controlled staging tree.
  const published = mkdtempSync(join(layout.install, ".publish-"));
  cpSync(candidate, published, { recursive: true, dereference: false, verbatimSymlinks: true });
  writeFileSync(join(published, "release.json"), JSON.stringify({ crewCommit: config.crewCommit, runtimeCommit: config.runtimeCommit, nodeVersion, pnpmVersion: "8.15.5" }, null, 2) + "\n");
  assertContainedTree(published); io.immutable(published);
  renameSync(published, release);
  // Fence a partial first publication; never overwrite it with a blind retry.
  writeFileSync(join(layout.config, "install-incomplete"), "Inspect the first-install files before retrying.\n", { flag: "wx", mode: 0o600 });
  const copies = [["install-config.mjs", join(layout.helpers, "install-config.mjs"), 0o644], ["start.mjs", join(layout.helpers, "start.mjs"), 0o644], ["diagnostics.mjs", join(layout.helpers, "diagnostics.mjs"), 0o644], ["check-data.sh", join(layout.helpers, "check-data.sh"), 0o755], ["minucrew-data.service", join(layout.units, "minucrew-data.service"), 0o644], ["minucrew.service", join(layout.units, "minucrew.service"), 0o644], ["minucrew-health.service", join(layout.units, "minucrew-health.service"), 0o644], ["minucrew-health.timer", join(layout.units, "minucrew-health.timer"), 0o644], ["Caddyfile", join(layout.config, "Caddyfile"), 0o644], ["minucrew-logrotate", layout.logrotate, 0o644], ["caddy-minucrew.conf", join(layout.units, "caddy.service.d/minucrew.conf"), 0o644]];
  for (const [name, path, mode] of copies) { directory(dirname(path)); writeFileSync(path, readFileSync(join(bundle, name)), { flag: "wx", mode }); chmodSync(path, mode); }
  const gid = Number(io.run("id", ["-g", "crew"]));
  writeFileSync(join(layout.config, "app.json"), JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o640 }); io.own(join(layout.config, "app.json"), 0, gid); chmodSync(join(layout.config, "app.json"), 0o640);
  mkdirSync(layout.logs, { mode: 0o700 }); writeFileSync(join(layout.logs, "private.log"), "", { flag: "wx", mode: 0o600 });
  symlinkSync(release, join(layout.install, "current"));
  // Config/helpers are now complete; remove only this task's publication fence.
  unlinkSync(join(layout.config, "install-incomplete"));
  return { release, origin: config.origin, crewCommit: config.crewCommit, runtimeCommit: config.runtimeCommit, activation: "not-started" };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = new Map();
    for (let index = 2; index < process.argv.length; index += 2) { const key = process.argv[index], value = process.argv[index + 1]; if (!["--bundle", "--crew-source", "--runtime-source"].includes(key) || !value || args.has(key)) throw new Error("Invalid installer arguments"); args.set(key, value); }
    console.log(JSON.stringify(installCrew({ bundleDirectory: args.get("--bundle"), crewSource: args.get("--crew-source"), runtimeSource: args.get("--runtime-source") })));
  } catch { console.error("Crew installation failed. Preserve the release/staging and inspect the private operator terminal; no service was activated."); process.exitCode = 1; }
}
