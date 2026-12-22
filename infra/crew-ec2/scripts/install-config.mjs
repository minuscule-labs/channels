import { lstatSync, realpathSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";

const fields = ["origin", "crewCommit", "runtimeCommit", "project", "agents", "nodePath", "pnpmPath", "state", "ingress"];
export function validateInstallConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key))) throw new Error("Unexpected installation configuration");
  for (const field of fields.filter(field => field !== "agents" && field !== "state" && field !== "ingress")) if (typeof value[field] !== "string") throw new Error(`Missing ${field}`);
  if(value.state!==undefined && (typeof value.state!=="string" || !/^state(?:-restored-[a-f0-9]{32})?$/.test(value.state)))throw new Error("Use the default or a bounded fresh restored state");
  if (value.ingress !== undefined && !["external", "native", "caddy"].includes(value.ingress)) throw new Error("Choose external, native or caddy ingress");
  const url = new URL(value.origin);
  const expectedPort = value.ingress === "native" ? "8443" : "";
  if (url.protocol !== "https:" || url.origin !== value.origin || url.port !== expectedPort || url.username || url.password || url.hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)) throw new Error("Use a lowercase HTTPS DNS origin without path or credentials. Only native HTTPS uses port 8443.");
  for (const field of ["crewCommit", "runtimeCommit"]) if (!/^[a-f0-9]{40}$/.test(value[field])) throw new Error(`Use an exact ${field}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(value.project) || value.project.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Use a relative persistent project path without traversal");
  if (!Array.isArray(value.agents) || value.agents.length < 1 || value.agents.length > 12) throw new Error("Configure 1–12 server agent slots");
  const seen = new Set();
  for (const agent of value.agents) {
    const match = typeof agent === "string" && /^([A-Za-z0-9_-]{1,48})=(codex|claude-code|pi)$/.exec(agent);
    if (!match || seen.has(match[1])) throw new Error("Use unique supported key=adapter slots");
    seen.add(match[1]);
  }
  for (const field of ["nodePath", "pnpmPath"]) if (!isAbsolute(value[field]) || !/^\/[A-Za-z0-9_./-]+$/.test(value[field]) || value[field].split("/").includes("..")) throw new Error(`Use an explicit safe absolute ${field}`);
  return Object.freeze({ ...value, agents: [...value.agents] });
}
export function readInstallConfig(path) { return validateInstallConfig(JSON.parse(readFileSync(path, "utf8"))); }
export function inside(root, candidate) {
  const path = relative(root, candidate);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}
export function assertRootControlled(path, { allowLeafSymlink = false, uid = 0, boundary = "/" } = {}) {
  let current = path, leaf = true;
  for (;;) {
    const info = lstatSync(current);
    if (info.uid !== uid || (!info.isSymbolicLink() && (info.mode & 0o022) !== 0) || (info.isSymbolicLink() && !(leaf && allowLeafSymlink))) throw new Error("Installation path must be root-controlled and not writable by agents");
    if (current === boundary || dirname(current) === current) break;
    current = dirname(current); leaf = false;
  }
}
export function resolveContained(root, candidate) {
  const realRoot = realpathSync(root), real = realpathSync(candidate);
  if (!inside(realRoot, real)) throw new Error("Path escapes its installation boundary");
  return real;
}

// Receipts issued before the ingress option always included Caddy. New renderings
// record their choice explicitly, so legacy metadata keeps its original meaning.
export function usesCaddy(config) {
  return (config.ingress ?? "caddy") === "caddy";
}

// One manifest for rendering, publication, startup and upgrade verification.
export function hostFiles(config) {
  return {
    "install-config.mjs": ["helpers", "install-config.mjs"],
    "start.mjs": ["helpers", "start.mjs"],
    "diagnostics.mjs": ["helpers", "diagnostics.mjs"],
    "release-builder.mjs": ["helpers", "release-builder.mjs"],
    "host-contract.mjs": ["helpers", "host-contract.mjs"],
    "maintenance.mjs": ["helpers", "maintenance.mjs"],
    "maintenance.sh": ["helpers", "maintenance.sh"],
    "check-data.sh": ["helpers", "check-data.sh"],
    "minucrew-data.service": ["units", "minucrew-data.service"],
    "minucrew.service": ["units", "minucrew.service"],
    "minucrew-health.service": ["units", "minucrew-health.service"],
    "minucrew-health.timer": ["units", "minucrew-health.timer"],
    ...(usesCaddy(config) ? {
      "Caddyfile": ["config", "Caddyfile"],
      "caddy-minucrew.conf": ["units", "caddy.service.d/minucrew.conf"],
    } : {}),
    "minucrew-logrotate": ["logrotate", ""],
  };
}
