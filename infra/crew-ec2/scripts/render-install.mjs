import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateInstallConfig } from "./install-config.mjs";

const templates = new URL("../templates/", import.meta.url);
export function renderInstall(config, output) {
  const validated = validateInstallConfig(config);
  const pinned = JSON.parse(readFileSync(new URL("../../../runtime-source.json", import.meta.url), "utf8"));
  if (validated.runtimeCommit !== pinned.commit) throw new Error("Installation Runtime must match this Crew checkout's existing pin");
  mkdirSync(output, { mode: 0o700 }); // Never merge into or overwrite an existing bundle.
  writeFileSync(resolve(output, "app.json"), JSON.stringify(validated, null, 2) + "\n", { mode: 0o600 });
  writeFileSync(resolve(output, "install-config.mjs"), readFileSync(new URL("./install-config.mjs", import.meta.url)), { mode: 0o600 });
  const values = { ORIGIN_HOST: new URL(validated.origin).hostname, NODE_PATH: validated.nodePath, NODE_DIR: dirname(validated.nodePath) };
  for (const name of ["install.sh", "installer.mjs", "release-builder.mjs", "host-contract.mjs", "maintenance.mjs", "maintenance.sh", "start.mjs", "diagnostics.mjs", "check-data.sh", "minucrew-data.service", "minucrew.service", "minucrew-health.service", "minucrew-health.timer", "Caddyfile", "caddy-minucrew.conf", "minucrew-logrotate"]) {
    const text = readFileSync(new URL(name, templates), "utf8").replace(/@@([A-Z_]+)@@/g, (_, key) => {
      if (!(key in values)) throw new Error("Unknown install template placeholder");
      return values[key];
    });
    writeFileSync(resolve(output, name), text, { mode: 0o600 });
  }
  return { output: resolve(output), origin: validated.origin, crewCommit: validated.crewCommit, runtimeCommit: validated.runtimeCommit };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = new Map(), agents = [];
  for (let index = 2; index < process.argv.length; index += 2) {
    const key = process.argv[index], value = process.argv[index + 1];
    if (!value || !["--origin", "--crew-commit", "--runtime-commit", "--project", "--agent", "--node-path", "--pnpm-path", "--output"].includes(key)) throw new Error("Supply explicit installation flags and values");
    if (key === "--agent") agents.push(value); else { if (options.has(key)) throw new Error("Duplicate installation flag"); options.set(key, value); }
  }
  const config = { origin: options.get("--origin"), crewCommit: options.get("--crew-commit"), runtimeCommit: options.get("--runtime-commit"), project: options.get("--project"), agents, nodePath: options.get("--node-path"), pnpmPath: options.get("--pnpm-path") };
  const output = options.get("--output"); if (!output) throw new Error("Supply a new --output directory");
  console.log(JSON.stringify(renderInstall(config, output)));
}
