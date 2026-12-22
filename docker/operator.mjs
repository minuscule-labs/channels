import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { validateData, validateSelectedState, containerConfig, runtimeEnvironment, DATA_ROOT } from "./data.mjs";
import { status } from "./healthcheck.mjs";

export function operatorArguments(args, config, root = DATA_ROOT) {
  const [command, ...values] = args;
  if (command === "setup" || command === "info") { if (values.length) throw new Error("No extra operator arguments accepted"); return { command }; }
  const options = new Map();
  for (let index = 0; index < values.length; index += 2) { const key = values[index], value = values[index + 1]; if (!value || !["--account", "--name", "--target"].includes(key) || options.has(key)) throw new Error("Invalid operator arguments"); options.set(key, value); }
  const cli = ["/opt/crew/app/packages/control/dist/src/hosted-cli.js"];
  const name = options.get("--name"), target = options.get("--target"), account = options.get("--account");
  const bounded = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,48}$/.test(value);
  if (command === "recover-account" && options.size === 1 && account && account.length <= 80 && !/[\u0000-\u001f\u007f]/.test(account)) return { command, cli: [...cli, "recover-account", "--data-dir", config.stateDirectory, "--account", account] };
  if (command === "backup" && options.size === 1 && bounded(name)) return { command, cli: [...cli, "backup", "--data-dir", config.stateDirectory, "--destination", resolve(root, "backups", name)] };
  if (command === "restore" && options.size === 2 && bounded(name) && bounded(target)) return { command, restoredState: `state-restored-${target}`, cli: [...cli, "restore", "--backup", resolve(root, "backups", name), "--data-dir", resolve(root, `state-restored-${target}`), "--cwd", config.cwd, "--origin", config.origin] };
  throw new Error("Use setup, info, recover-account --account, backup --name, or restore --name --target");
}
export function currentSetupLink(text, origin) {
  const links = [...text.matchAll(/First owner setup \(one-time operator link\): (\S+)/g)];
  const value = links.at(-1)?.[1]; if (!value) throw new Error("Setup proof is unavailable; inspect the private log or restart an ownerless preview");
  const url = new URL(value); if (url.origin !== origin || url.pathname !== "/team/setup" || !url.hash) throw new Error("Setup link does not match the configured service");
  return value;
}
export function setupLinkForStatus(currentStatus, readPrivateText, origin) {
  if (!currentStatus.setupRequired) throw new Error("An owner already exists; use normal sign-in or explicit offline account recovery");
  return currentSetupLink(readPrivateText(), origin);
}
export async function operate(args) {
  validateData(); const config = containerConfig(); validateSelectedState(config);
  const operation = operatorArguments(args, config);
  if (operation.command === "info") { console.log(JSON.stringify({ ...JSON.parse(readFileSync("/opt/crew/app/docker/image.json", "utf8")), origin: config.origin, state: config.stateName, agents: config.agents })); return; }
  if (operation.command === "setup") {
    const currentStatus = await status(config);
    console.log(setupLinkForStatus(currentStatus, () => [".2", ".1", ""].map(suffix => resolve(DATA_ROOT, `logs/application.log${suffix}`)).filter(existsSync).map(path => readFileSync(path, "utf8")).join("\n"), config.origin)); return;
  }
  // The existing offline CLI enforces the stopped-service data lock and preserves
  // source/failed destinations. Never stop, overwrite or restart it here.
  const result = spawnSync(process.execPath, operation.cli, { env: runtimeEnvironment(), stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error("Offline operation refused; stop the service and preserve all source/destination state");
  if (operation.restoredState) console.log(JSON.stringify({ restoredState: operation.restoredState, next: "Explicitly select CREW_STATE, recover accounts and Enable then Start fresh agents; preserve/isolate the original state." }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) operate(process.argv.slice(2)).catch(() => { console.error("Operator command refused; verify its explicit arguments and service state."); process.exitCode = 1; });
