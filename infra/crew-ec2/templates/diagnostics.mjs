import { execFile } from "node:child_process";
import { lstatSync, readFileSync, readdirSync, realpathSync, statfsSync } from "node:fs";
import { request } from "node:http";
import { request as httpsRequest } from "node:https";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { assertRootControlled, readInstallConfig, usesCaddy } from "./install-config.mjs";
import { prepareLaunch } from "./start.mjs";

// Captured output stays internal; the report consumes only fixed-command exit
// status, never stdout/errors. No shell, caller cwd or inherited environment.
export function boundedCommand(command, args, { timeout = 3000, maxBuffer = 8192, env = { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C", SYSTEMD_PAGER: "cat", SYSTEMD_COLORS: "0" } } = {}) {
  return new Promise(resolveResult => execFile(command, args, { encoding: "utf8", timeout, maxBuffer, killSignal: "SIGKILL", env, cwd: "/", windowsHide: true }, (error, stdout) => {
    resolveResult({ ok: !error, exit: error && Number.isInteger(error.code) ? error.code : error ? null : 0, value: !error ? stdout.trim() : "" });
  }));
}
export function readStatus(origin, { tls = false, port = tls ? 8443 : 47415, deadlineMs = 2000, maxBytes = 8192 } = {}) {
  return new Promise(resolveResult => {
    let finished = false, bytes = 0, text = "";
    const finish = code => { if (!finished) { finished = true; resolveResult(code); } };
    const signal = AbortSignal.timeout(deadlineMs);
    const url = new URL(origin);
    const send = tls ? httpsRequest : request;
    const call = send({ hostname: "127.0.0.1", port, path: "/team/api/status", method: "GET", headers: { Host: url.host }, signal,
      ...(tls ? { servername: url.hostname, rejectUnauthorized: true } : {}) }, response => {
      if (response.statusCode !== 200) { finish("http-status"); response.destroy(); return; }
      response.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > maxBytes) { finish("http-response-too-large"); response.destroy(); call.destroy(); return; }
        text += chunk.toString("utf8");
      });
      response.once("end", () => {
        try {
          const value = JSON.parse(text);
          if (!value || Object.keys(value).sort().join(",") !== "session,setupRequired" || typeof value.setupRequired !== "boolean" || value.session !== null) throw new Error();
          finish("ok");
        } catch { finish("http-invalid"); }
      });
      response.once("error", () => finish(signal.aborted ? "http-timeout" : "http-unreachable"));
      response.once("close", () => { if (!response.complete) finish(signal.aborted ? "http-timeout" : "http-unreachable"); });
    });
    call.once("error", () => finish(signal.aborted ? "http-timeout" : "http-unreachable"));
    call.end();
  });
}
export function privateLogPermissions(logRoot, uid = 0) {
  const directory = lstatSync(logRoot);
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== uid || (directory.mode & 0o777) !== 0o700) throw new Error();
  const names = readdirSync(logRoot);
  if (!names.includes("private.log") || names.some(name => !/^private\.log(?:\.[1-3])?$/.test(name))) throw new Error();
  for (const name of names) {
    const info = lstatSync(resolve(logRoot, name));
    if (!info.isFile() || info.isSymbolicLink() || info.uid !== uid || info.nlink !== 1 || (info.mode & 0o777) !== 0o600) throw new Error();
  }
  return names.length;
}
function smallFile(path) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 65536) throw new Error();
}
export function diskInventory(info) {
  const total = BigInt(info.bsize) * BigInt(info.blocks), available = BigInt(info.bsize) * BigInt(info.bavail);
  if (total <= 0n || available < 0n || available > total || total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error();
  return { totalBytes: Number(total), availableBytes: Number(available), availablePercent: Number(available * 10000n / total) / 100 };
}
export function assertExecutable(path, checkControl = assertRootControlled) {
  checkControl(path, { allowLeafSymlink: true });
  const target = realpathSync(path); checkControl(target);
  const info = lstatSync(target);
  if (!info.isFile() || (info.mode & 0o111) === 0) throw new Error();
}
export async function diagnostics({ configPath = "/etc/minucrew/app.json", installRoot = "/opt/minucrew", dataRoot = "/srv/minucrew", logRoot = "/var/log/minucrew", checkControl = assertRootControlled, checkExecutable = path => assertExecutable(path, checkControl), logUid = 0, command = boundedCommand, http = readStatus, filesystem = statfsSync, execPath = process.execPath, nodeVersion = process.version } = {}) {
  const checks = {}, inventory = {}, output = { schema: 1, status: "healthy", checks, inventory };
  let config;
  try { checkControl(configPath); smallFile(configPath); config = readInstallConfig(configPath); checks.configuration = "ok"; } catch { checks.configuration = "configuration-invalid"; }
  const fixed = { timeout: 3000, maxBuffer: 8192, env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C", SYSTEMD_PAGER: "cat", SYSTEMD_COLORS: "0" } };
  const executableChecks = new Map();
  const safeCommand = async (binary, args, options = fixed) => {
    try {
      if (!executableChecks.has(binary)) {
        try { checkExecutable(binary); executableChecks.set(binary, true); } catch { executableChecks.set(binary, false); }
      }
      if (!executableChecks.get(binary)) throw new Error();
      return await command(binary, args, options);
    } catch { return { ok: false, exit: null, value: "" }; }
  };
  const [data, service, proxy] = await Promise.all([
    safeCommand("/usr/local/lib/minucrew/check-data.sh", []),
    safeCommand("/usr/bin/systemctl", ["is-active", "--quiet", "minucrew.service"]),
    config && usesCaddy(config) ? safeCommand("/usr/bin/systemctl", ["is-active", "--quiet", "caddy.service"]) : undefined,
  ]);
  checks.data = data.ok ? "ok" : "data-not-ready";
  checks.service = service.ok ? "ok" : service.exit === 3 ? "service-inactive" : "service-unavailable";
  if (proxy) checks.proxy = proxy.ok ? "ok" : proxy.exit === 3 ? "proxy-inactive" : "proxy-unavailable";
  try { checkControl(logRoot); inventory.privateLogFiles = privateLogPermissions(logRoot, logUid); checks.privateLogs = "ok"; } catch { checks.privateLogs = "private-log-permissions"; }
  output.disks = {};
  try { output.disks.root = diskInventory(filesystem("/", { bigint: true })); checks.rootDisk = output.disks.root.availableBytes < 1024 ** 3 || output.disks.root.availablePercent < 5 ? "root_disk_low" : "ok"; } catch { checks.rootDisk = "root-disk-unavailable"; }
  if (data.ok) {
    try { output.disks.data = diskInventory(filesystem(dataRoot, { bigint: true })); checks.dataDisk = output.disks.data.availableBytes < 1024 ** 3 || output.disks.data.availablePercent < 5 ? "data_disk_low" : "ok"; } catch { checks.dataDisk = "data-disk-unavailable"; }
  } else checks.dataDisk = "data-disk-not-checked";
  if (config) {
    try {
      const release = realpathSync(resolve(installRoot, "current"));
      for (const path of [resolve(release, "release.json"), resolve(release, "crew/runtime-source.json")]) { checkControl(path); smallFile(path); }
      prepareLaunch({ configPath, installRoot, dataRoot, checkControl, execPath, nodeVersion, checkData: () => {} }); // Validation only: never startCrew.
      const receipt = JSON.parse(readFileSync(resolve(release, "release.json"), "utf8"));
      const node = /^v22\.(\d+)\.(\d+)$/.exec(nodeVersion);
      if (!node || Number(node[1]) < 17 || (Number(node[1]) === 17 && Number(node[2]) < 1) || receipt.pnpmVersion !== "8.15.5") throw new Error();
      checkControl(config.pnpmPath, { allowLeafSymlink: true }); checkControl(realpathSync(config.pnpmPath));
      // Build-tool inventory comes from the validated immutable receipt. Never
      // invoke a package-manager shim during monitoring: it could bootstrap/cache.
      Object.assign(inventory, { crewCommit: config.crewCommit, runtimeCommit: config.runtimeCommit, nodeVersion, buildPnpmVersion: "8.15.5" });
      checks.installation = "ok";
    } catch { checks.installation = "installation-invalid"; }
    try { checks.http = await http(config.origin, { tls: config.ingress === "native" }); } catch { checks.http = "http-unreachable"; }
    // A custom/test transport must not smuggle output into the structured report.
    if (!["ok", "http-status", "http-invalid", "http-timeout", "http-unreachable", "http-response-too-large"].includes(checks.http)) checks.http = "http-invalid";
  } else { checks.installation = "installation-not-checked"; checks.http = "http-not-checked"; }
  const failures = Object.values(checks).filter(code => code !== "ok");
  output.status = failures.some(code => !["root_disk_low", "data_disk_low"].includes(code)) ? "unhealthy" : failures.length ? "degraded" : "healthy";
  return output;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { if (process.argv.length !== 2 || process.getuid?.() !== 0) throw new Error(); const result = await diagnostics(); console.log(JSON.stringify(result)); process.exitCode = result.status === "healthy" ? 0 : 1; }
  catch { console.log(JSON.stringify({ schema: 1, status: "unhealthy", checks: { probe: "probe-failed" }, inventory: {} })); process.exitCode = 1; }
}
