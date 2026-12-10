import { mkdirSync, readFileSync, writeFileSync, lstatSync, chmodSync, symlinkSync, unlinkSync, realpathSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readInstallConfig } from "./install-config.mjs";
import { builderIO, prepareRelease, entryExists } from "./release-builder.mjs";
import { writeHostContract, bundleHostFingerprint } from "./host-contract.mjs";

export function installCrew({ bundleDirectory, crewSource, runtimeSource }, supplied = {}) {
  const io = builderIO(supplied); io.requireRoot();
  const bundle = realpathSync(bundleDirectory); io.checkControl(bundle);
  const configPath = join(bundle, "app.json"); io.checkControl(configPath);
  const config = readInstallConfig(configPath), layout = io.layout;
  for (const path of [join(layout.install, "current"), join(layout.config, "app.json"), join(layout.config, "install-incomplete"), join(layout.config, "maintenance-incomplete.json")]) if (entryExists(path)) throw new Error("First-install destination exists; preserve it for explicit maintenance review");
  if (!io.serviceInactive()) throw new Error("Crew must be inactive before installing");
  io.run("bash", [join(bundle, "check-data.sh")]);
  const { release } = prepareRelease(config, { crewSource, runtimeSource }, {...io,hostFingerprint:bundleHostFingerprint(config,bundle,io.checkControl)});
  const directory = path => { if (!entryExists(path)) { mkdirSync(path, { recursive:true, mode:0o755 }); chmodSync(path,0o755); } io.checkControl(path); const info=lstatSync(path); if(!info.isDirectory() || (info.mode&0o555)!==0o555)throw new Error("Installation directories must be traversable"); };
  for(const path of [layout.config,layout.helpers,layout.units])directory(path);
  // Fence a partial first publication; never overwrite it with a blind retry.
  writeFileSync(join(layout.config, "install-incomplete"), "Inspect the first-install files before retrying.\n", { flag: "wx", mode: 0o600 });
  const copies = [["install-config.mjs", join(layout.helpers, "install-config.mjs"), 0o644], ["start.mjs", join(layout.helpers, "start.mjs"), 0o644], ["diagnostics.mjs", join(layout.helpers, "diagnostics.mjs"), 0o644], ...["release-builder.mjs","host-contract.mjs","maintenance.mjs"].map(name=>[name,join(layout.helpers,name),0o644]),["maintenance.sh",join(layout.helpers,"maintenance.sh"),0o755], ["check-data.sh", join(layout.helpers, "check-data.sh"), 0o755], ["minucrew-data.service", join(layout.units, "minucrew-data.service"), 0o644], ["minucrew.service", join(layout.units, "minucrew.service"), 0o644], ["minucrew-health.service", join(layout.units, "minucrew-health.service"), 0o644], ["minucrew-health.timer", join(layout.units, "minucrew-health.timer"), 0o644], ["Caddyfile", join(layout.config, "Caddyfile"), 0o644], ["minucrew-logrotate", layout.logrotate, 0o644], ["caddy-minucrew.conf", join(layout.units, "caddy.service.d/minucrew.conf"), 0o644]];
  for (const [name, path, mode] of copies) { directory(dirname(path)); writeFileSync(path, readFileSync(join(bundle, name)), { flag: "wx", mode }); chmodSync(path, mode); }
  const gid = Number(io.run("id", ["-g", "crew"]));
  writeFileSync(join(layout.config, "app.json"), JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o640 }); io.own(join(layout.config, "app.json"), 0, gid); chmodSync(join(layout.config, "app.json"), 0o640);
  mkdirSync(layout.logs, { mode: 0o700 }); writeFileSync(join(layout.logs, "private.log"), "", { flag: "wx", mode: 0o600 });
  symlinkSync(release, join(layout.install, "current"));
  writeHostContract(config,layout,io);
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
