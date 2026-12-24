import { mkdirSync, readFileSync, writeFileSync, lstatSync, chmodSync, symlinkSync, unlinkSync, realpathSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostFiles, readInstallConfig } from "./install-config.mjs";
import { builderIO, prepareRelease, entryExists } from "./release-builder.mjs";
import { writeHostContract, bundleHostFingerprint } from "./host-contract.mjs";

export function installCrew({ bundleDirectory, ...releaseInputs }, supplied = {}) {
  const io = builderIO(supplied); io.requireRoot();
  const bundle = realpathSync(bundleDirectory); io.checkControl(bundle);
  const configPath = join(bundle, "app.json"); io.checkControl(configPath);
  const config = readInstallConfig(configPath), layout = io.layout;
  for (const path of [join(layout.install, "current"), join(layout.config, "app.json"), join(layout.config, "install-incomplete"), join(layout.config, "maintenance-incomplete.json")]) if (entryExists(path)) throw new Error("First-install destination exists; preserve it for explicit maintenance review");
  if (!io.serviceInactive()) throw new Error("Crew must be inactive before installing");
  io.run("bash", [join(bundle, "check-data.sh")]);
  const { release } = prepareRelease(config, releaseInputs, {...io,hostFingerprint:bundleHostFingerprint(config,bundle,io.checkControl)});
  const directory = path => { if (!entryExists(path)) { mkdirSync(path, { recursive:true, mode:0o755 }); chmodSync(path,0o755); } io.checkControl(path); const info=lstatSync(path); if(!info.isDirectory() || (info.mode&0o555)!==0o555)throw new Error("Installation directories must be traversable"); };
  for(const path of [layout.config,layout.helpers,layout.units])directory(path);
  // Fence a partial first publication; never overwrite it with a blind retry.
  writeFileSync(join(layout.config, "install-incomplete"), "Inspect the first-install files before retrying.\n", { flag: "wx", mode: 0o600 });
  for (const [name, [area, relative]] of Object.entries(hostFiles(config))) {
    const path = relative ? join(layout[area], relative) : layout[area];
    const mode = name.endsWith(".sh") ? 0o755 : 0o644;
    directory(dirname(path));
    writeFileSync(path, readFileSync(join(bundle, name)), { flag: "wx", mode });
    chmodSync(path, mode);
  }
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
    const names = { "--bundle": "bundleDirectory", "--crew-source": "crewSource", "--runtime-source": "runtimeSource", "--package": "packagePath", "--package-sha256": "packageSha256" };
    const input = {};
    for (let index = 2; index < process.argv.length; index += 2) {
      const key = names[process.argv[index]], value = process.argv[index + 1];
      if (typeof key !== "string" || !value || input[key] !== undefined) throw new Error("Invalid installer arguments");
      input[key] = value;
    }
    console.log(JSON.stringify(installCrew(input)));
  } catch { console.error("Crew installation failed. Preserve the release/staging and inspect the private operator terminal; no service was activated."); process.exitCode = 1; }
}
