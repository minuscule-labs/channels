import { openSync, closeSync, writeSync, lstatSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { validateData, validateSelectedState, containerConfig, runtimeEnvironment, DATA_ROOT } from "./data.mjs";

export function privateOutput(root = DATA_ROOT) {
  const path = resolve(root, "logs/application.log"), limit = 5 * 1024 * 1024;
  for (const candidate of [path, path + ".1", path + ".2"]) { let info; try { info = lstatSync(candidate); } catch(error) { if(error.code !== "ENOENT") throw error; } if(info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600)) throw new Error("Unsafe private log entry"); }
  let fd = openSync(path, "a", 0o600), size = lstatSync(path).size;
  return { write(chunk) {
    const bytes = Buffer.from(chunk);
    for(let offset=0;offset<bytes.length;) {
      if (size >= limit) { closeSync(fd); fd = undefined; if (existsSync(path + ".2")) unlinkSync(path + ".2"); if (existsSync(path + ".1")) renameSync(path + ".1", path + ".2"); renameSync(path, path + ".1"); fd = openSync(path, "a", 0o600); size = 0; }
      const length = Math.min(limit-size,bytes.length-offset), written=writeSync(fd,bytes,offset,length);offset+=written;size+=written;
    }
  }, close() { if(fd !== undefined){closeSync(fd);fd=undefined;} } };
}
export function supervise(child, output, { signals = process, diagnostic = () => console.error("Crew failed to launch or record private output; inspect container diagnostics."), setExit = code => { process.exitCode = code; } } = {}) {
  let timer, failed = false;
  const stop = signal => { child.kill(signal); timer ??= setTimeout(() => child.kill("SIGKILL"), 90_000); timer.unref(); };
  const record = chunk => { if(failed)return;try{output.write(chunk);}catch{failed=true;diagnostic();stop("SIGTERM");} };
  child.stdout.on("data", record); child.stderr.on("data", record);
  signals.once("SIGTERM", () => stop("SIGTERM")); signals.once("SIGINT", () => stop("SIGINT"));
  child.once("error", () => { failed=true;diagnostic(); });
  child.once("close", (code, signal) => { if(timer)clearTimeout(timer);output.close();setExit(failed?1:code??(signal?1:0)); });
}
export async function runContainer(args = process.argv.slice(2)) {
  process.umask(0o077); validateData();
  if (args.length) { if (args[0] !== "operator") throw new Error("Use explicit operator commands"); const { operate } = await import("./operator.mjs"); await operate(args.slice(1)); return; }
  const config = containerConfig(); validateSelectedState(config); const output = privateOutput();
  const child = spawn(process.execPath, ["/opt/crew/app/packages/control/dist/src/hosted-cli.js", "--data-dir", config.stateDirectory, "--origin", config.origin, "--cwd", config.cwd, "--host", "0.0.0.0", "--port", "47415", ...config.agents.flatMap(agent => ["--agent", agent])], { env: runtimeEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
  supervise(child,output);
  console.log(JSON.stringify({ event: "crew-starting", origin: config.origin, privateOutput: true }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) runContainer().catch(() => { console.error("Crew container configuration/storage validation failed; no state was adopted."); process.exitCode = 1; });
