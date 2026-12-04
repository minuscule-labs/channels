import { constants } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DrizzleLibSqlConversationStorage, localLibSqlUrl } from "@minu/channels-storage-drizzle";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { acquireConversationsDataDirectoryLock } from "./local-paths.ts";
import { TeamAuth } from "./team-auth.ts";
import { TeamAccountAccess } from "./team-account.ts";

async function owned(path: string, directory = false) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
    || (process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077)) throw new Error("Recovery requires existing private state owned by the service user");
}
/** Offline only: opens existing marked state under the application's lifetime lock, never agents. */
export async function recoverHostedAccount(dataDirectory: string, accountName: string) {
  if (!dataDirectory?.trim()) throw new Error("Existing hosted data directory required");
  const directory = resolve(dataDirectory);
  await owned(directory, true); await owned(join(directory, "run"), true);
  for (const marker of ["local-profile.json", "preview.json"]) {
    try { await lstat(join(directory, marker)); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    throw new Error("Local or preview state cannot be recovered as hosted state");
  }
  for (const name of ["hosted-profile.json", "hosted-auth.key", "channels.db", "relay.db"]) await owned(join(directory, name));
  const lock = await acquireConversationsDataDirectoryLock(directory);
  let publicStore: DrizzleLibSqlConversationStorage | undefined, privateStore: DrizzleLibSqlRelayStorage | undefined;
  try {
    const profile = JSON.parse(await readFile(join(directory, "hosted-profile.json"), "utf8"));
    if (profile.kind !== "minucrew-hosted" || profile.version !== 1 || typeof profile.origin !== "string" || typeof profile.serviceId !== "string" || !profile.workspaceId) throw new Error("Existing completed hosted profile required");
    const keyFile = await open(join(directory, "hosted-auth.key"), constants.O_RDONLY | constants.O_NOFOLLOW);
    let key: Buffer;
    try { const info = await keyFile.stat(); if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) throw new Error("Private authentication key required"); key = await keyFile.readFile(); }
    finally { await keyFile.close(); }
    if (key.length !== 32) throw new Error("Existing authentication key is invalid");
    publicStore = await DrizzleLibSqlConversationStorage.open({ url: localLibSqlUrl(join(directory, "channels.db")), existingOnly: true });
    privateStore = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "relay.db")), existingOnly: true });
    const authority = await privateStore.accountPrincipals.existingServiceIdentity(), bootstrap = await privateStore.teamAuth.bootstrap();
    if (!authority || authority.serviceId !== profile.serviceId || !bootstrap?.complete || bootstrap.workspaceId !== profile.workspaceId
      || !(await publicStore.getWorkspace(profile.workspaceId))) throw new Error("Hosted authority/profile mapping does not match existing state");
    const auth = new TeamAuth({ storage: privateStore.teamAuth, publicStorage: publicStore, origin: profile.origin, secret: key.toString("base64url") });
    return await new TeamAccountAccess(auth).issueReset(accountName);
  } finally {
    try { await privateStore?.close(); } finally { try { await publicStore?.close(); } finally { await lock.release(); } }
  }
}
