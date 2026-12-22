import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

export const DATA_ROOT = "/var/lib/crew", UID = 10001, GID = 10001;
export function validateData({ root = DATA_ROOT, uid = UID, gid = GID, mountInfo = readFileSync("/proc/self/mountinfo", "utf8"), processUid = process.getuid?.(), processGid = process.getgid?.() } = {}) {
  if (processUid !== uid || processGid !== gid || uid === 0) throw new Error("Run Crew as the fixed non-root container account");
  const mounts = mountInfo.split("\n").filter(Boolean).map(line => line.split(" "));
  const mounted = mounts.find(parts => parts[4]?.replace(/\\040/g, " ") === root);
  if (!mounted || !mounted[5].split(",").includes("rw")) throw new Error("The explicit writable Crew data mount is required");
  for (const path of [root, ...["state", "home", "projects", "logs", "backups"].map(name => resolve(root, name))]) {
    const info = lstatSync(path);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path || info.uid !== uid || info.gid !== gid || (info.mode & 0o777) !== 0o700) throw new Error("Crew volume directories must be private, real and owned by the container account");
  }
  const markerPath = resolve(root, ".crew-volume.json"), markerInfo = lstatSync(markerPath);
  if (!markerInfo.isFile() || markerInfo.isSymbolicLink() || markerInfo.uid !== uid || markerInfo.gid !== gid || (markerInfo.mode & 0o777) !== 0o600) throw new Error("Crew volume marker is missing or incompatible");
  const marker = JSON.parse(readFileSync(markerPath, "utf8"));
  if (marker.kind !== "minucrew-docker-preview" || marker.version !== 1 || marker.uid !== uid || marker.gid !== gid) throw new Error("Unknown data volume; automatic adoption is refused");
  return root;
}
export function containerConfig(env = process.env, root = DATA_ROOT) {
  const origin = env.CREW_ORIGIN ?? "http://localhost:47415", url = new URL(origin);
  if (url.origin !== origin || url.username || url.password || url.protocol !== "http:" || url.port === "0" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Local Docker preview requires an explicit HTTP loopback origin");
  const project = env.CREW_PROJECT ?? "workspace";
  const stateName = env.CREW_STATE ?? "state";
  if (!/^state(?:-restored-[A-Za-z0-9][A-Za-z0-9_-]{0,48})?$/.test(stateName)) throw new Error("Use default state or an explicitly staged restored state");
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(project) || project.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Use a relative persistent project path");
  const agents = JSON.parse(env.CREW_AGENTS ?? '["builder=codex"]'), seen = new Set();
  if (!Array.isArray(agents) || agents.length < 1 || agents.length > 12) throw new Error("Configure 1–12 supported agent slots");
  for (const value of agents) { const match = typeof value === "string" && /^([A-Za-z0-9_-]{1,48})=(codex|claude-code|pi)$/.exec(value); if (!match || seen.has(match[1])) throw new Error("Use unique supported agent slots"); seen.add(match[1]); }
  const projects = realpathSync(resolve(root, "projects")), cwd = realpathSync(resolve(projects, project)), suffix = relative(projects, cwd), info = lstatSync(cwd);
  if (!suffix || suffix === ".." || suffix.startsWith("../") || isAbsolute(suffix) || !info.isDirectory() || info.isSymbolicLink()) throw new Error("Project escapes persistent project storage");
  const stateDirectory = resolve(root, stateName);
  return { origin, agents, cwd, stateName, stateDirectory };
}
export function validateSelectedState(config, uid = UID, gid = GID) {
  const info = lstatSync(config.stateDirectory);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(config.stateDirectory) !== config.stateDirectory || info.uid !== uid || info.gid !== gid || (info.mode & 0o777) !== 0o700) throw new Error("Selected state must already exist privately under the container volume");
}
export function runtimeEnvironment(root = DATA_ROOT) {
  return { HOME: resolve(root, "home"), PATH: "/opt/crew/harnesses/node_modules/.bin:/opt/crew/runtime/node_modules/.bin:/usr/local/bin:/usr/bin:/bin", NODE_ENV: "production", LANG: "C.UTF-8", MINU_RUNTIME_ROOT: "/opt/crew/runtime", MINU_RUNTIME_DIR: resolve(root, "home/.minu/runtime"), PI_CODING_AGENT_DIR: resolve(root, "home/.pi/agent"), PI_SKIP_VERSION_CHECK: "1", PI_TELEMETRY: "0" };
}
