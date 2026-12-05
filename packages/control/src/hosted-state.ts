import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { acquireConversationsDataDirectoryLock } from "./local-paths.ts";

export interface HostedProfile {
  kind: "minucrew-hosted"; version: 1; origin: string; workspaceRoot: string;
  serviceId: string; workspaceId: string;
  slots: Array<{ key: string; label: string; adapter: string; identityId: string; configId: string }>;
}
export async function exists(path: string) {
  try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
export async function owned(path: string, directory = false) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
    || (process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077)) throw new Error("Recovery requires existing private state owned by the service user");
  return info;
}
export async function privateBytes(path: string) {
  await owned(path);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) throw new Error("Private state is redirected");
    return await file.readFile();
  } finally { await file.close(); }
}
export function approvedOrigin(origin: string) {
  const url = new URL(origin);
  if (url.origin !== origin || url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) throw new Error("Approved HTTPS or loopback origin required");
  return origin;
}
export async function hostedProfile(directory: string): Promise<HostedProfile> {
  const profile = JSON.parse((await privateBytes(join(directory, "hosted-profile.json"))).toString("utf8")) as HostedProfile;
  if (profile.kind !== "minucrew-hosted" || profile.version !== 1 || typeof profile.origin !== "string" || typeof profile.workspaceRoot !== "string"
    || !profile.serviceId || !profile.workspaceId || !Array.isArray(profile.slots)) throw new Error("Existing completed hosted profile required");
  approvedOrigin(profile.origin);
  const keys = new Set(), configs = new Set(), identities = new Set();
  for (const slot of profile.slots) {
    if (!slot || !/^[A-Za-z0-9_-]{1,48}$/.test(slot.key) || typeof slot.label !== "string" || !slot.label.trim() || slot.label.length > 80
      || !/^[A-Za-z0-9_-]{1,80}$/.test(slot.adapter) || typeof slot.identityId !== "string" || !slot.identityId || typeof slot.configId !== "string" || !slot.configId
      || keys.has(slot.key) || configs.has(slot.configId) || identities.has(slot.identityId)) throw new Error("Hosted agent mapping is invalid");
    keys.add(slot.key); configs.add(slot.configId); identities.add(slot.identityId);
  }
  return profile;
}
export async function assertHostedRestoreComplete(directory: string) {
  if (basename(directory) === "data" && await exists(join(dirname(directory), "backup-incomplete.json"))) throw new Error("Backup capture is incomplete; its payload cannot run as hosted state");
  if (await exists(join(directory, "backup-payload.json"))) throw new Error("A backup payload cannot run as hosted state; restore it into a new destination first");
  if (await exists(join(directory, "restore-incomplete.json"))) throw new Error("Hosted restore is incomplete; preserve this directory and restore into a new destination");
  if (await exists(join(directory, "restore-complete.json"))) {
    const marker = JSON.parse((await privateBytes(join(directory, "restore-complete.json"))).toString("utf8"));
    const profile = await hostedProfile(directory);
    if (marker.kind !== "minucrew-restored" || marker.version !== 1 || marker.serviceId !== profile.serviceId || marker.workspaceRoot !== profile.workspaceRoot) throw new Error("Hosted restore completion does not match this profile");
  }
}
export async function withExistingHostedState<T>(dataDirectory: string, operation: (state: { directory: string; profile: HostedProfile; key: Buffer }) => Promise<T>) {
  if (!dataDirectory?.trim()) throw new Error("Existing hosted data directory required");
  const directory = resolve(dataDirectory);
  await owned(directory, true); await owned(join(directory, "run"), true);
  await assertHostedRestoreComplete(directory);
  for (const name of ["local-profile.json", "preview.json"]) if (await exists(join(directory, name))) throw new Error("Local or preview state cannot be recovered as hosted state");
  for (const name of ["hosted-profile.json", "hosted-auth.key", "channels.db", "relay.db"]) await owned(join(directory, name));
  for (const name of ["channels.db", "relay.db"]) for (const suffix of ["-wal", "-shm"]) if (await exists(join(directory, name + suffix))) await owned(join(directory, name + suffix));
  const lock = await acquireConversationsDataDirectoryLock(directory);
  try {
    await assertHostedRestoreComplete(directory);
    const profile = await hostedProfile(directory), key = await privateBytes(join(directory, "hosted-auth.key"));
    if (key.length !== 32) throw new Error("Existing authentication key is invalid");
    return await operation({ directory, profile, key });
  } finally { await lock.release(); }
}
